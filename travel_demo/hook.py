"""Pre-tool hook: the bridge between the UI tools the LLM can call and the data/planning code it can't.

The LLM only ever sees four UI tools (ui_tools.TOOLS). When it calls one, this hook runs first:
  1. calls the data tools (search_travel ...) with the parameters the LLM passed,
  2. runs the planner (planner.py) over that data,
  3. hands the results to the page renderers, which emit A2UI v0.9 messages, one page at a time.
The model gets back a one-line summary, never the data. So the LLM spends tokens on intent and parameters only,
and a Live LLM run and the Linear Fallback produce identical UI for identical tool calls.
"""

from __future__ import annotations

import json

import kyoto_data as K
import planner
import ui_tools as U

EXPOSED = {"ui_trip_form", "ui_trip_options", "ui_trip_plan", "ui_adjust"}


def run(name: str, a: dict, st) -> U.Outcome:
    return {"ui_trip_form": _form, "ui_trip_options": _options, "ui_trip_plan": _plan, "ui_adjust": _adjust}[name](a, st)


def _merge(st, steps, hooks, result) -> U.Outcome:
    out = U.Outcome(result, [m for _, msgs in steps for m in msgs])
    out.steps, out.hooks = steps, hooks
    return out


def _call_data(hooks, name, args, summary):
    hooks.append({"tool": name, "args": args, "result": summary})


# ------------------------------------------------------------------ ui_trip_form: nothing to fetch
def _form(a, st):
    out = U._HANDLERS["ui_trip_form"]({"ask": a.get("ask") or [], "known": a.get("known") or {}}, st)
    return _merge(st, [("details", out.a2ui)], [], out.result)


# ------------------------------------------------------------------ ui_trip_options: search + plan + render 6-7 pages
def _search_args(a: dict) -> dict:
    keys = ("origin", "destination", "start_date", "end_date", "nights", "travelers", "budget", "purpose", "notes",
            "relatives", "relatives_area")
    args = {k: a[k] for k in keys if a.get(k) not in (None, "", [])}
    for k in ("budget", "purpose", "relatives", "relatives_area"):
        if isinstance(args.get(k), list):
            args[k] = args[k][0]
    args.setdefault("destination", "Kyoto")
    return args


def _options(a, st):
    hooks, steps = [], []
    args = _search_args(a)
    res = U._HANDLERS["search_travel"](args, st)                           # data tool, called by the hook
    s = st.search
    _call_data(hooks, "search_travel", args, f"{len(s['flights'])} flights, {len(s['hotels'])} stays, {len(s['spots'])} sights, "
               f"{len(s['relax'])} relax, {len(s['food'])} restaurants, {len(s['transfers'])} transfers ({len(res.result):,} chars, not sent to the LLM)")
    t = s["trip"]
    r = planner.reason_plan(t)
    st.reason = r
    opts = planner.place_options(t, r)
    _call_data(hooks, "planner.reason_plan", {"purpose": t["purpose"], "budget": t["budget"], "nights": t["nights"],
                                              "relatives": t["relatives"]},
               f"flight {r['flight']}, transfer {r['transfer']}, {len(r['plans'])} stay plans, recommended '{r['plans'][r['rec']]['label']}'")
    label = planner.LABEL[t["purpose"]]
    pages = [
        ("overview", "ui_trip_overview", {"title": f"{t['nights']} nights in Kyoto · {label}",
                                          "summary": f"From {t['origin']}, {t['travelers']} travelers, {U.BUDGET_LABEL[t['budget']].lower()}."
                                                     + (f" Notes: {t['notes']}." if t["notes"] else ""), "reasoning": r["why"]}),
        ("flights", "ui_flights", {"recommended_id": r["flight"], "reason": {
            "f1": "Lands mid-afternoon: a relaxed first evening", "f2": "Fastest and most comfortable",
            "f3": "Cheapest 1-stop; the late landing is handled by a shuttle", "f4": "Lowest fare"}[r["flight"]]}),
        ("stays", "ui_stays", {"plans": r["plans"], "recommended": r["rec"]}),
    ]
    reasons = {"see": "Grouped by area near your base", "relax": "Spas, shows and calm evenings",
               "eat": "Vegetarian-friendly first" if r["veg"] else "Close to where you'll be"}
    for kind in ("see", "relax", "eat"):
        if kind in opts:
            ids, sug = opts[kind]
            pages.append((kind, "ui_places", {"kind": kind, "ids": ids, "suggested": sug, "reason": reasons[kind]}))
    pages.append(("estimate", "ui_estimate", {"transfer_id": r["transfer"]}))
    for page, handler, args_ in pages:
        steps.append((page, U._HANDLERS[handler](args_, st).a2ui))
    rec_stay = st.plans[st.recommended["stay"]]["label"]
    return _merge(st, steps, hooks, f"Options card rendered ({', '.join(p for p, _ in steps)}). Recommended: flight "
                  f"{st.recommended['flight']}, stay '{rec_stay}'. The user is picking in the UI; wait for plan_trip.")


# ------------------------------------------------------------------ ui_trip_plan: itinerary + budget + essentials
def _plan(a, st):
    if not st.search:
        return U.Outcome("error: call ui_trip_options first")
    hooks, steps = [], []
    t = st.search["trip"]
    r = dict(getattr(st, "reason", None) or planner.reason_plan(t))
    fid = a.get("flight_id") or st.selection.get("flight") or st.recommended["flight"]
    sid = a.get("stay_id") or st.selection.get("stay") or st.recommended["stay"]
    if sid not in st.plans:
        return U.Outcome(f"error: unknown stay_id {sid!r}; use the ids from the plan_trip event")
    picks = [p for p in (a.get("place_ids") if a.get("place_ids") is not None else st.selection.get("places") or []) if p]
    st.selection = {"flight": fid, "stay": sid, "places": picks}
    r.update(flight=fid, late=fid in ("f3", "f4"), transfer=st.transfer_id or r["transfer"])
    plan = st.plans[sid]
    days = planner.itinerary_for(t, r, plan, picks)
    _call_data(hooks, "planner.itinerary_for", {"stay": sid, "places": picks}, f"{len(days)} days, picks arranged by area near each night's base")
    steps.append(("itinerary", U._HANDLERS["ui_itinerary"]({"days": days}, st).a2ui))
    b = U._HANDLERS["ui_budget"]({"flight_id": fid, "stay_id": sid, "place_ids": picks}, st)
    _call_data(hooks, "budget_lines", {"flight_id": fid, "stay_id": sid, "places": len(picks)}, f"total {K.inr(st.budget['total'])}")
    steps.append(("budget", b.a2ui))
    ess = planner.essentials_args(t, r, plan)
    steps.append(("essentials", U._HANDLERS["ui_essentials"](ess, st).a2ui))
    out = _merge(st, steps, hooks, f"Plan card rendered (itinerary {len(days)} days, budget {K.inr(st.budget['total'])}, essentials).")
    out.text_equivalent = b.text_equivalent
    return out


# ------------------------------------------------------------------ ui_adjust: typed change requests
def _adjust(a, st):
    if not st.search:
        return U.Outcome("error: nothing to adjust yet")
    change = a.get("change", "cheaper")
    t, steps = st.search["trip"], []
    if change == "cheaper":
        f = min((f for f in K.FLIGHTS if f["stops"] == 1), key=lambda x: x["price"])
        steps.append(("flights", U._HANDLERS["ui_select"]({"kind": "flight", "id": f["id"]}, st).a2ui))
        cheapest = min(st.plans, key=st.plan_cost)
        if st.selection.get("stay") == cheapest and st.plan_cost(cheapest) > 0:
            h = min((h for h in K.HOTELS if t["purpose"] in h["good_for"]), key=lambda h: h["price"])
            plans = [{"label": p["label"], "why": p["why"], "segments": p["segments"]} for p in st.plans.values()][:2]
            plans.append(planner._plan(f"Budget saver: {h['name']}", "Lowest cost for this trip", [(h["id"], t["nights"])]))
            steps.append(("stays", U._HANDLERS["ui_stays"]({"plans": plans, "recommended": 0}, st).a2ui))
            cheapest = f"p{len(plans)}"
        steps.append(("stays", U._HANDLERS["ui_select"]({"kind": "stay", "id": cheapest}, st).a2ui))
        return _merge(st, steps, [], f"Picks changed in place: flight {f['id']}, stay {cheapest}.")
    return U.Outcome(f"error: unsupported change {change!r}")


def summarize(out) -> str:
    return json.dumps({"pages": [p for p, _ in getattr(out, "steps", [])]})
