"""Token usage of ONE full trip plan: Agentic UI vs a text-only agent doing the same job (the 'complete ask').

Text-only agent (3 model calls): it has data tools; it reads their results once, right after the user's details
are in (results are then pruned from later calls), and types the answer.
  call 1  user prompt                  -> 5 data tool calls (flights, stays, places x2, essentials)
  call 2  + the raw tool results       -> a long markdown reply with every option
  call 3  + the user's typed choices   -> a long markdown plan (itinerary, budget, essentials)

Agentic UI (2 model calls): it only has UI tools. A pre-tool hook fetches data and renders; the model never reads it.
  call 1  user prompt                  -> ui_trip_options(trip parameters)     result: one line
  call 2  + the plan_trip UI event     -> ui_trip_plan(the ids from the event) result: one line

Every call re-sends the system prompt, the tool definitions and the conversation so far (including earlier tool
calls and tool results), so we count what each call RECEIVES (input) and WRITES (output). Tools are counted in
the compact TypeScript-like form OpenAI renders them in. Tokens come from a GPT-4o (o200k) tokenizer when
available, else ~4 chars/token. Reasoning tokens are excluded: they depend on the model.

Run:  python travel_demo/token_compare.py   (writes token_comparison.json, which the server serves)
"""

from __future__ import annotations

import json
from pathlib import Path

import fallback
import kyoto_data as K
import planner
import ui_tools
from demo_prompts import ICEBREAKERS

HERE = Path(__file__).resolve().parent
OUT = HERE / "token_comparison.json"
TOKENIZER = HERE / "tokenizer" / "gpt-4o-tokenizer.json"
PICKS = ["s2", "s3", "s5", "s6", "s8", "d1", "d5"]   # what the user picks in both runs
PRICE_IN, PRICE_OUT = 2.50, 10.00                    # USD per 1M input / output tokens


# ------------------------------------------------------------------ counting
def _counter():
    try:
        from tokenizers import Tokenizer
        tk = Tokenizer.from_file(str(TOKENIZER))
        return (lambda s: len(tk.encode(s).ids)), "GPT-4o tokenizer (o200k)"
    except Exception:  # noqa: BLE001
        return (lambda s: max(1, round(len(s) / 4))), "~4 chars/token estimate"


def _ts(schema: dict, indent="") -> str:
    """JSON schema -> the TypeScript-like text OpenAI feeds the model for tool parameters."""
    if "enum" in schema:
        return " | ".join(json.dumps(v) for v in schema["enum"])
    t = schema.get("type")
    if t == "array":
        return f"{_ts(schema.get('items', {}), indent)}[]"
    if t == "object" and schema.get("properties"):
        req = set(schema.get("required", []))
        lines = []
        for k, v in schema["properties"].items():
            if v.get("description"):
                lines.append(f"{indent}// {v['description']}")
            lines.append(f"{indent}{k}{'' if k in req else '?'}: {_ts(v, indent + '  ')},")
        return "{\n" + "\n".join(lines) + "\n" + indent[:-2] + "}"
    return {"string": "string", "integer": "number", "number": "number", "boolean": "boolean"}.get(t, "any")


def tools_text(tools: list) -> str:
    body = "".join(f"// {t['function']['description']}\ntype {t['function']['name']} = (_: {_ts(t['function']['parameters'], '  ')}) => any;\n\n"
                   for t in tools)
    return f"namespace functions {{\n\n{body}}} // namespace functions"


def msg_text(m: dict) -> str:
    parts = [m.get("content") or ""]
    for tc in m.get("tool_calls") or []:
        parts.append(tc["function"]["name"] + tc["function"]["arguments"])
    return "".join(parts)


# ------------------------------------------------------------------ what a text-only agent writes
def options_markdown(st, r, opts) -> str:
    t, s = st.search["trip"], st.search
    L = [f"Here's a {t['nights']}-night sightseeing plan for Kyoto from {t['origin']}, {ui_tools.fdate(t['start_date'])} – "
         f"{ui_tools.fdate(t['end_date'])}, for {t['travelers']} travelers on a {ui_tools.BUDGET_LABEL[t['budget']].lower()} budget.", "",
         "## Flights (return, per person)", "", "| | Airline | Route | Stops | Duration | Arrives KIX | Price |", "|---|---|---|---|---|---|---|"]
    for i, f in enumerate(s["flights"], 1):
        star = " **(recommended)**" if f["id"] == r["flight"] else ""
        L.append(f"| {i} | {f['airline']}{star} | via {f['via']} | {f['stops']} | {f['duration']} | {f['arrive']} | {K.inr(f['price'])} |")
    rf = K.by_id(s, r["flight"])
    L += ["", f"**I recommend {rf['airline']}**: {rf['note'].lower()}.", "", "## Where to stay", ""]
    for i, (pid, p) in enumerate(st.plans.items(), 1):
        segs = "; then ".join(f"{x['nights']} nights at {K.by_id(s, x['hotel_id'])['name']} ({K.AREAS[K.by_id(s, x['hotel_id'])['area']]})"
                              for x in p["segments"])
        rec = " **(recommended)**" if pid == st.recommended["stay"] else ""
        L.append(f"{i}. **{p['label']}**{rec}: {segs}. {p['why']}. Total {K.inr(st.plan_cost(pid))} for {t['rooms']} room(s).")
    L += ["", "## Worth seeing", ""]
    for sid in opts["see"][0]:
        x = K.by_id(s, sid)
        L.append(f"- **{x['name']}** ({K.AREAS[x['area']]}): {', '.join(x['tags'])}; about {x['hours']} h, best {x['best']}; "
                 f"{K.inr(x['fee']) + ' pp' if x['fee'] else 'free'}.")
    L += ["", "## Where to eat", ""]
    for did in opts["eat"][0]:
        x = K.by_id(s, did)
        veg = "fully vegetarian" if x["veg"] is True else (f"vegetarian {x['veg']}" if x["veg"] else "limited vegetarian")
        L.append(f"- **{x['name']}** ({K.AREAS[x['area']]}): {x['cuisine']}, {veg}; about {K.inr(x['price'])} pp.")
    tr = K.by_id(s, st.transfer_id)
    rs = st.recommended["stay"]
    L += ["", "## Rough budget so far", "", "| Item | Estimate |", "|---|---|",
          f"| Flights ({rf['airline']}) | {K.inr(rf['price'] * t['travelers'])} |",
          f"| Stay ({st.plans[rs]['label']}) | {K.inr(st.plan_cost(rs))} |",
          f"| Airport transfers ({tr['name']}) | {K.inr(tr['price'] * t['travelers'] * 2)} |",
          f"| Food and local transport | {K.inr((K.food_rate(t) + K.EST['local_transport_pp_day']) * (t['nights'] + 1) * t['travelers'])} |",
          "", "Reply with the **flight number**, the **stay option** and the **places** you'd like, and I'll build your day-by-day plan with a full budget."]
    return "\n".join(L)


def plan_markdown(st, days, budget, ess) -> str:
    t, s = st.search["trip"], st.search
    L = ["Here's your final plan, built around your choices.", "", "## Day-by-day itinerary", ""]
    for d in days:
        L.append(f"**{d['title']}** · {d['area']} · stay: {d['base']}")
        L += [f"- {i}" for i in d["items"]] + [""]
    L += ["## Budget", "", "| Category | Detail | Amount |", "|---|---|---|"]
    L += [f"| {x['label']} | {x['note']} | {K.inr(x['amount'])} |" for x in budget["lines"]]
    L += [f"| **Total** | | **{K.inr(budget['total'])}** |", "",
          f"That's about **{K.inr(budget['per_person'])} per person**.", "", "## Essentials", ""]
    tr, fx = K.by_id(s, st.transfer_id), K.by_id(s, ess["forex_id"])
    L.append(f"- **Airport transfer:** {tr['name']}, {tr['minutes']} min, {K.inr(tr['price'])} pp, last service {tr['last']}. {tr['note']}.")
    L.append("- **Getting around:** " + "; ".join(f"{K.by_id(s, i)['name']} ({K.by_id(s, i)['note']})" for i in ess["transport_ids"]) + ".")
    L.append(f"- **Money:** {fx['name']}, about ₹{fx['rate']} per ¥, fee {K.inr(fx['fee'])}. {fx['note']}. {s['entry']['cash']}.")
    L.append(f"- **Visa and entry:** {s['entry']['visa']}. {s['entry']['customs']}.")
    L += [f"- **Tip:** {x}" for x in ess.get("tips", [])]
    L += ["", "Want me to change anything, like a cheaper stay or a different day order?"]
    return "\n".join(L)


# ------------------------------------------------------------------ the two runs
def _tool_call_msg(calls, text=None):
    return {"role": "assistant", "content": text, "tool_calls": [
        {"id": f"c{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a, separators=(",", ":"), ensure_ascii=False)}}
        for i, (n, a) in enumerate(calls)]}


# The text agent's data tools (it has no hook, so it fetches and reads everything itself)
_S, _I = {"type": "string"}, {"type": "integer"}
TEXT_TOOLS = [
    ui_tools._fn("search_flights", "Search return flights. Returns every option with airline, route, stops, times, duration and price per person.",
                 {"origin": _S, "destination": _S, "depart_date": _S, "return_date": _S, "travelers": _I}),
    ui_tools._fn("search_stays", "Search hotels and other stays. Returns name, area, tier, rating, price per night and amenities.",
                 {"destination": _S, "check_in": _S, "check_out": _S, "travelers": _I, "budget": {"enum": ["budget", "mid", "luxury"]}}),
    ui_tools._fn("search_places", "Search places in the destination. kind 'see' = sights, 'relax' = spas and shows, 'eat' = restaurants.",
                 {"destination": _S, "kind": {"enum": ["see", "relax", "eat"]}, "notes": {"type": "string", "description": "dietary needs, mobility"}},
                 ["destination", "kind"]),
    ui_tools._fn("get_essentials", "Airport transfers, local transport passes, forex options and entry or visa rules for the destination.",
                 {"destination": _S, "origin_country": _S}),
]


def _j(x):
    return json.dumps(x, separators=(",", ":"), ensure_ascii=False)


def simulate() -> dict:
    count, method = _counter()
    prompt = ICEBREAKERS[1]

    # ---- Agentic UI: run it for real through the fallback decision + pre-tool hook
    st = ui_tools.ThreadState(prefix="cmp-")
    st.new_run()
    r1 = fallback.plan(st, prompt)[0]
    ui_text1 = next((d[1] for d in r1 if d[0] == "text"), None)
    ui_call1 = [(d[1], d[2]) for d in r1 if d[0] == "tool"]
    ui_res1 = [ui_tools.execute(n, a, st).result for n, a in ui_call1]
    st.selection = {"flight": st.recommended["flight"], "stay": st.recommended["stay"], "places": PICKS}
    action = json.dumps({"version": "v0.9", "action": {"name": "plan_trip", "surfaceId": st.options_sid, "sourceComponentId": "est-build",
                                                       "timestamp": "2026-11-29T10:00:00Z", "context": {
                                                           "flight_id": st.selection["flight"], "stay_id": st.selection["stay"], "place_ids": PICKS}}})
    st.new_run()
    r2 = fallback.plan(st, action)[0]
    ui_text2 = next((d[1] for d in r2 if d[0] == "text"), None)
    ui_call2 = [(d[1], d[2]) for d in r2 if d[0] == "tool"]
    ui_res2 = [ui_tools.execute(n, a, st).result for n, a in ui_call2]

    # ---- the same trip, as a text agent would have to handle it
    s, t, r = st.search, st.search["trip"], st.reason
    opts = planner.place_options(t, r)
    ess = planner.essentials_args(t, r, st.plans[st.selection["stay"]])
    text_calls = [("search_flights", {"origin": "BLR", "destination": "Kyoto", "depart_date": t["start_date"], "return_date": t["end_date"], "travelers": t["travelers"]}),
                  ("search_stays", {"destination": "Kyoto", "check_in": t["start_date"], "check_out": t["end_date"], "travelers": t["travelers"], "budget": t["budget"]}),
                  ("search_places", {"destination": "Kyoto", "kind": "see", "notes": t["notes"]}),
                  ("search_places", {"destination": "Kyoto", "kind": "eat", "notes": t["notes"]}),
                  ("get_essentials", {"destination": "Kyoto", "origin_country": "India"})]
    text_results = [_j(s["flights"]), _j(s["hotels"]), _j(s["spots"]), _j(s["food"]),
                    _j({"transfers": s["transfers"], "transport": s["transport"], "forex": s["forex"], "entry": s["entry"]})]
    names = lambda ids: ", ".join(K.by_id(s, i)["name"] for i in ids)  # noqa: E731
    typed_choices = (f"Let's go with flight 1 ({K.by_id(s, st.selection['flight'])['airline']}) and stay option 1 "
                     f"({st.plans[st.selection['stay']]['label']}). Please add {names(PICKS)}.")
    text_call_msg = _tool_call_msg(text_calls)

    agents = {
        "text": {"system": ui_tools.TEXT_BASELINE_PROMPT, "tools": tools_text(TEXT_TOOLS),
                 "tool_names": [t["function"]["name"] for t in TEXT_TOOLS], "turns": [
            ([{"role": "user", "content": prompt, "_k": "user messages"}], text_call_msg),
            ([{"role": "tool", "content": x, "_k": "tool results"} for x in text_results],
             {"role": "assistant", "content": options_markdown(st, r, opts)}),
            ([{"role": "user", "content": typed_choices, "_k": "user messages"}],
             {"role": "assistant", "content": plan_markdown(st, st.itinerary, st.budget, ess)}),
        ]},
        "ui": {"system": ui_tools.system_prompt(), "tools": tools_text(ui_tools.TOOLS),
               "tool_names": [t["function"]["name"] for t in ui_tools.TOOLS], "turns": [
            ([{"role": "user", "content": prompt, "_k": "user messages"}], _tool_call_msg(ui_call1, ui_text1)),
            ([*({"role": "tool", "content": x, "_k": "tool results"} for x in ui_res1),
              {"role": "user", "content": action, "_k": "user messages"}], _tool_call_msg(ui_call2, ui_text2)),
        ]},
    }

    result = {}
    for key, a in agents.items():
        sys_t, tools_t = count(a["system"]), count(a["tools"])
        cats = ["system prompt", "tool descriptions", "user messages", "tool results", "earlier replies & tool calls"]
        b = {c: 0 for c in cats}
        out_b = {"tool-call arguments": 0, "text": 0}
        history, per_call = [], []
        for new_msgs, reply in a["turns"]:
            history += new_msgs
            b["system prompt"] += sys_t
            b["tool descriptions"] += tools_t
            for m in history:
                b[m.get("_k", "earlier replies & tool calls")] += count(msg_text(m)) + 4
            args_t = sum(count(tc["function"]["name"] + tc["function"]["arguments"]) for tc in reply.get("tool_calls") or [])
            text_t = count(reply.get("content") or "")
            out_b["tool-call arguments"] += args_t
            out_b["text"] += text_t
            per_call.append({"input": sys_t + tools_t + sum(count(msg_text(m)) + 4 for m in history), "output": args_t + text_t})
            history.append({**reply, "_k": "earlier replies & tool calls"})   # re-sent on the next call
            # Optimised for BOTH agents: raw tool results are read once, by the call that needs them, then pruned
            # from the history (the model's own reply already carries what it took from them).
            history = [m for m in history if m.get("_k") != "tool results"]
        inp, out = sum(b.values()), sum(out_b.values())
        cost = inp * PRICE_IN / 1e6 + out * PRICE_OUT / 1e6
        result[key] = {"system_prompt": sys_t, "tool_descriptions": tools_t, "tool_names": a["tool_names"],
                       "calls": per_call, "breakdown": b,
                       "output_breakdown": out_b, "input": inp, "output": out, "total": inp + out,
                       "cost_in_usd": round(inp * PRICE_IN / 1e6, 6), "cost_out_usd": round(out * PRICE_OUT / 1e6, 6),
                       "cost_usd": round(cost, 6), "cost_per_10k_usd": round(cost * 10_000, 2)}
    result["method"] = method
    result["pricing"] = {"input_per_m": PRICE_IN, "output_per_m": PRICE_OUT}
    result["samples"] = {"text_first_reply": agents["text"]["turns"][1][1]["content"][:1400],
                         "ui_first_reply": msg_text(agents["ui"]["turns"][0][1])[:1400]}
    return result


if __name__ == "__main__":
    res = simulate()
    OUT.write_text(json.dumps(res, indent=1, ensure_ascii=False), encoding="utf-8")
    for k in ("text", "ui"):
        x = res[k]
        print(f"{k:5} sys {x['system_prompt']:5} tools {x['tool_descriptions']:5} (= {x['system_prompt'] + x['tool_descriptions']}/call) | "
              f"calls {len(x['calls'])} | input {x['input']:6} output {x['output']:5} | ${x['cost_usd']:.4f}/plan, ${x['cost_per_10k_usd']}/10k")
        print("      ", x["breakdown"], x["output_breakdown"])
    print("method:", res["method"])
