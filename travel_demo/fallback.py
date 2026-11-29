"""Linear Fallback: stands in for the LLM. It makes the decision the system prompt asks the LLM for (extract the
requirements, then pick ONE UI tool and its parameters) with rules instead of a model.

It calls the same four UI tools; the pre-tool hook (hook.py) then fetches data, plans and renders, identically for
both modes. Use it offline, without a key, or for a guaranteed demo run.
"""

from __future__ import annotations

import json
import re

import ui_tools
from planner import AREA_WORDS

NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
STOP = r"(?=\s*(?:,|\.|!|\?| from| to| for| on| in| departing| leaving| with| and| starting|$))"
REL_RX = r"\b(relatives?|family (?:there|in)|cousins?|uncle|aunt|in-laws|grand(?:ma|pa|parents))\b"


def _n(s):
    return int(s) if s.isdigit() else NUM.get(s.lower())


# ------------------------------------------------------------------ understanding the request
def parse(text: str) -> dict:
    out, low = {}, text.lower()
    if "kyoto" in low:
        out["destination"] = "Kyoto"
    elif m := re.search(r"\bto ([A-Z][\w'\-]*(?: [A-Z][\w'\-]*)*)" + STOP, text):
        out["destination"] = m.group(1)
    if re.search(r"\b(blr|bengaluru|bangalore)\b", low):
        out["origin"] = "Bengaluru (BLR)"
    elif m := re.search(r"\bfrom ([A-Z][\w'\-]*(?: [A-Z][\w'\-]*)*)" + STOP, text):
        out["origin"] = m.group(1)
    if m := re.search(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[- ]nights?", low):
        out["nights"] = _n(m.group(1))
    elif m := re.search(r"\b(\d+|two|three|four|five|six|seven|eight|nine|ten)[- ]days?", low):
        out["nights"] = max(1, _n(m.group(1)) - 1)
    elif re.search(r"\ba week\b", low):
        out["nights"] = 7
    if m := re.search(r"\b(\d{4}-\d{2}-\d{2})\b", text):
        out["start_date"] = m.group(1)
    elif m := re.search(r"\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}|\d{1,2}(?:st|nd|rd|th)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)", low):
        out["start_date"] = m.group(1)
    if m := re.search(r"\b(\d+|one|two|three|four|five|six|seven|eight) (?:adults?|people|travell?ers|guests|of us)", low):
        out["travelers"] = _n(m.group(1))
    elif re.search(r"\b(couple|my (?:wife|husband|partner)|two of us)\b", low):
        out["travelers"] = 2
    elif re.search(r"\b(solo|just me|by myself)\b", low):
        out["travelers"] = 1
    if re.search(r"luxur|5-star|five-star|splurge", low):
        out["budget"] = "luxury"
    elif re.search(r"mid[- ]?range|moderate|\bmid\b", low):
        out["budget"] = "mid"
    elif re.search(r"\bbudget\b|cheap|backpack|shoestring", low):
        out["budget"] = "budget"
    if re.search(r"spa|resort|relax|chill|pool|unwind|pamper", low):
        out["purpose"] = "resort"
    elif re.search(r"sightsee|touris|temples|explore|must[- ]see|landmark", low):
        out["purpose"] = "tourism"
    elif re.search(r"easy[- ]paced|nothing strenuous|slow pace|take it easy|leisurely", low):
        out["purpose"] = "other"
    if re.search(REL_RX, low):                       # only when the user brings relatives up
        out["relatives_mentioned"] = True
        if re.search(r"stay(?:ing)? (?:with|at) (?:them|their|our|my)", low):
            out["relatives"] = "stay_with"
        elif re.search(r"hotel near|stay(?:ing)? (?:in|at) a hotel", low):
            out["relatives"] = "hotel"
        for w, a in AREA_WORDS.items():
            if re.search(rf"(?:relatives?|family|they)[^.]*\b{w}\b", low):
                out["relatives_area"] = a
    notes = []
    if re.search(r"\b(vegetarian|veg|vegan|jain)\b", low):
        notes.append("vegetarian")
    if re.search(r"parents|senior|elderly|nothing strenuous|mobility", low):
        notes.append("no strenuous activities")
    if notes:
        out["notes"] = "; ".join(notes)
    return out


def _action(text: str):
    try:
        msg = json.loads(text)
        return msg.get("action") if isinstance(msg, dict) else None
    except (json.JSONDecodeError, TypeError):
        return None


# ------------------------------------------------------------------ the decision: which UI tool, with which parameters
# Exactly what the system prompt asks the LLM to do. The pre-tool hook does the rest, identically for both modes.
LABEL = {"resort": "resort & chill", "tourism": "sightseeing", "other": "an easy pace"}


def _trip_args(k: dict) -> dict:
    args = {"origin": k["origin"], "destination": k.get("destination", "Kyoto"), "start_date": k["start_date"],
            "travelers": int(k["travelers"]), "budget": k["budget"], "purpose": k["purpose"]}
    if k.get("notes"):
        args["notes"] = k["notes"]
    if k.get("relatives") in ("stay_with", "hotel"):
        args["relatives"], args["relatives_area"] = k["relatives"], k.get("relatives_area") or "station"
    if k.get("end_date"):
        args["end_date"] = k["end_date"]
    else:
        args["nights"] = int(k["nights"])
    return args


def plan(st: ui_tools.ThreadState, user: str) -> list:
    """Return rounds; each round is a list of ("text", str) | ("tool", name, args). One UI tool per turn."""
    act = _action(user)
    if act:
        name, ctx = act.get("name"), act.get("context") or {}
        if name == "submit_trip_details":
            for key, v in ctx.items():
                if isinstance(v, list):
                    v = v[0] if v else ""
                if v not in ("", None):
                    st.known[key] = v
        elif name == "plan_trip":
            n_p = len([p for p in ctx.get("place_ids") or [] if p])
            return [[("text", f"Here's your plan, built from {n_p} picked place{'s' if n_p != 1 else ''}: itinerary, budget and essentials." if n_p
                      else "Here's a relaxed plan. Pick places in the options above and press Plan my trip again to fill the free days."),
                     ("tool", "ui_trip_plan", {"flight_id": ctx.get("flight_id"), "stay_id": ctx.get("stay_id"),
                                               "place_ids": ctx.get("place_ids") or []})]]
    else:
        low = user.lower()
        if st.search and re.search(r"cheap|lower|less expensive|save", low):
            return [[("text", "Switched your picks to the cheapest one-stop flight and the lowest-cost stay."),
                     ("tool", "ui_adjust", {"change": "cheaper"})]]
        if st.search and re.search(r"\bbook\b|reserve", low):
            return [[("text", "I plan and estimate. Press 'Plan my trip' on the Estimate page when your picks are ready.")]]
        st.known.update(parse(user))
    k = st.known
    if not k.get("destination"):
        return [[("text", "Where would you like to go? Try: “Plan a trip to Kyoto”.")]]
    ask = [f for f in ("origin", "travelers", "budget", "purpose") if not k.get(f)]
    if not k.get("start_date") or not (k.get("nights") or k.get("end_date")):
        ask.insert(1, "dates")
    if k.get("relatives_mentioned") and not (k.get("relatives") and k.get("relatives_area")):
        ask.append("relatives")
    if ask:
        known = {f: k[f] for f in ("destination", "origin", "travelers", "budget", "purpose", "notes", "start_date", "nights") if k.get(f)}
        only_rel = ask == ["relatives"]
        return [[("text", "Before I plan: where will you stay, and where do your relatives live?" if only_rel
                  else f"Happy to plan {k['destination']}! I need {len(ask)} detail{'s' if len(ask) > 1 else ''}. Pick them below."),
                 ("tool", "ui_trip_form", {"ask": ask, "known": known})]]
    return [[("text", f"Planned around {LABEL[k['purpose']]}. Pick a flight, a stay and the places you like, and watch the estimate update."),
             ("tool", "ui_trip_options", _trip_args(k))]]
