"""Validates every A2UI message the demo produces against Google's official v0.9 schemas, with the
Agentic UI travel catalog (basic catalog + custom components) in place of catalog.json.
Run:  python travel_demo/validate_a2ui.py
"""

import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import catalog  # noqa: E402
import fallback  # noqa: E402
import ui_tools  # noqa: E402

SPEC = HERE / "schemas" / "v0_9"   # Google's official A2UI v0.9 JSON schemas (Apache-2.0, see schemas/LICENSE-a2ui)

from demo_prompts import ICEBREAKERS  # noqa: E402


def act(name, **ctx):
    return json.dumps({"version": "v0.9", "action": {"name": name, "context": ctx}})


def registry():
    res = []
    for p in SPEC.glob("*.json"):
        doc = json.loads(p.read_text(encoding="utf-8"))
        res.append((doc["$id"], Resource.from_contents(doc)))
    res.append(("https://a2ui.org/specification/v0_9/catalog.json", Resource.from_contents(catalog.build())))
    return Registry().with_resources(res)


def run(st, text):
    st.new_run()
    out = []
    for rnd in fallback.plan(st, text):
        for d in rnd:
            if d[0] == "tool":
                o = ui_tools.execute(d[1], d[2], st)
                if o.result.startswith("error"):
                    out.append((d[1], {"ERROR": o.result}))
                out += [(d[1], m) for m in o.a2ui]
    return out


def scenarios():
    msgs, notes = [], []
    st = ui_tools.ThreadState()
    msgs += run(st, ICEBREAKERS[0])
    msgs += run(st, act("submit_trip_details", destination="Kyoto", origin="Bengaluru (BLR)", start_date="2027-03-12",
                        end_date="2027-03-17", travelers=2, budget=["mid"], purpose=["tourism"], notes="vegetarian"))
    for i, text in enumerate(ICEBREAKERS[1:], 1):
        st = ui_tools.ThreadState()
        start = len(msgs)
        msgs += run(st, text)
        if i == 2:  # half the details: prefilled form, the user adds dates + budget
            form = next(m["updateDataModel"]["value"] for _, m in msgs[start:] if "updateDataModel" in m and m["updateDataModel"]["path"] == "/form")
            notes.append(("prefilled from message", form["understood"]))
            msgs += run(st, act("submit_trip_details", **{k: form[k] for k in ("destination", "origin", "travelers", "purpose", "notes")},
                                start_date="2027-04-03", end_date="2027-04-08", budget=["luxury"]))
        if i == 3:  # relatives follow-up form, then plan
            notes.append(("relatives follow-up asked", any("details" in p for p in st.pages.values()) and not st.search))
            msgs += run(st, act("submit_trip_details", relatives=["stay_with"], relatives_area=["fushimi"]))
        suggested = [it["id"] for m in msgs[start:] for k in m[1:] if isinstance(k, dict) and "updateDataModel" in k
                     for it in (k["updateDataModel"]["value"].get("items", []) if isinstance(k["updateDataModel"]["value"], dict) else [])
                     if it.get("badge") == "Suggested"]
        st.selection = {"flight": st.recommended["flight"], "stay": st.recommended["stay"], "places": suggested[:6]}
        msgs += run(st, act("plan_trip", **{"flight_id": st.selection["flight"], "stay_id": st.selection["stay"],
                                            "place_ids": st.selection["places"]}))
        notes.append((f"icebreaker {i + 1}: cards", st.pages))
        notes.append((f"icebreaker {i + 1}: budget", st.budget and st.budget["total"]))
        msgs += run(st, "make it cheaper")
    for k, v in notes:
        print(" ", k, "→", v)
    return msgs


if __name__ == "__main__":
    schema = json.loads((SPEC / "server_to_client.json").read_text(encoding="utf-8"))
    v = Draft202012Validator(schema, registry=registry())
    bad = 0
    msgs = scenarios()
    for tool, m in msgs:
        if "ERROR" in m:
            bad += 1
            print(f"TOOL ERROR {tool}: {m['ERROR']}")
            continue
        errs = sorted(v.iter_errors(m), key=lambda e: len(list(e.absolute_path)), reverse=True)
        if errs:
            bad += 1
            kind = next(k for k in m if k != "version")
            print(f"INVALID {tool}/{kind}: {errs[0].message[:300]} at {list(errs[0].absolute_path)}")
    print(f"{len(msgs) - bad}/{len(msgs)} A2UI messages valid against v0.9 server_to_client.json + travel catalog")
    sys.exit(1 if bad else 0)
