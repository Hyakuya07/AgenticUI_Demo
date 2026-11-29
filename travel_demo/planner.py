"""Planning logic used by the pre-tool hook (hook.py): stays, flights, transfers, places and the itinerary.

The LLM never reads inventory or runs this logic itself. It calls a UI tool with the trip details; the hook calls
the data tools, runs this planner and hands the result to the UI renderers.
"""

from __future__ import annotations

import math

import kyoto_data as K

AREA_WORDS = {"fushimi": "fushimi", "arashiyama": "arashiyama", "gion": "higashiyama", "higashiyama": "higashiyama",
              "kawaramachi": "downtown", "downtown": "downtown", "station": "station", "uji": "uji", "kurama": "north"}
WEST = {"arashiyama", "north"}
TOURISM_ORDER = ["higashiyama", "arashiyama", "fushimi", "north", "downtown", "nara", "uji"]
LABEL = {"resort": "Resort & chill", "tourism": "Sightseeing", "other": "Easy-paced"}


# ------------------------------------------------------------------ reasoning
def _hotels(tier, purpose):
    rank = K.TIER_RANK[tier]
    pool = [h for h in K.HOTELS if purpose in h["good_for"]]
    return sorted(pool, key=lambda h: (abs(K.TIER_RANK[h["tier"]] - rank), -h["rating"]))


def _transit(bases, day_areas):
    return sum(2 * K.hop(bases[min(i, len(bases) - 1)], a) for i, a in enumerate(day_areas))


def _plan(label, why, segs):
    return {"label": label, "why": why, "segments": [{"hotel_id": h, "nights": n} for h, n in segs]}


def reason_plan(t: dict) -> dict:
    """The first-pass decisions plus human-readable reasoning."""
    n, tier, purpose, notes = t["nights"], t["budget"], t["purpose"], t["notes"].lower()
    rel, rel_area = t["relatives"], t["relatives_area"]
    veg = "veg" in notes
    gentle = purpose == "other" or "strenuous" in notes
    why = []

    fid = "f2" if tier == "luxury" else ("f3" if tier == "budget" and purpose == "tourism" and rel == "none" else "f1")
    f = next(x for x in K.FLIGHTS if x["id"] == fid)
    late = fid in ("f3", "f4")
    tid = "t3" if late or gentle or rel == "stay_with" else "t1"

    full_days = max(0, n - 1)
    plans, day_areas = [], []
    if rel == "stay_with":
        treat = next(h for h in _hotels(tier, "resort" if purpose == "resort" else "tourism"))
        plans.append(_plan("Stay with relatives", f"Free, home-cooked meals, in {K.AREAS[rel_area]}", [("home", n)]))
        if n >= 4:
            plans.append(_plan(f"Relatives, then 2 nights at {treat['name']}", "Family time first, then a short treat",
                               [("home", n - 2), (treat["id"], 2)]))
        why.append(f"You're staying with relatives in {K.AREAS[rel_area]}, so the main plan needs no hotel. I added an optional 2-night treat at the end.")
        day_areas = [rel_area] * full_days
    elif rel == "hotel":
        pool = sorted((h for h in K.HOTELS if K.TIER_RANK[h["tier"]] <= K.TIER_RANK[tier] + 1),
                      key=lambda h: (K.hop(h["area"], rel_area), abs(K.TIER_RANK[h["tier"]] - K.TIER_RANK[tier]), -h["rating"]))
        near, alt = pool[0], next((h for h in pool[1:] if h["area"] != pool[0]["area"]), None)
        gap = K.hop(near["area"], rel_area)
        plans.append(_plan(f"Near relatives: {near['name']}", "Right in their area" if gap == 0 else f"{gap} min from them", [(near["id"], n)]))
        if alt:
            plans.append(_plan(f"Alternative: {alt['name']}", f"{K.hop(alt['area'], rel_area)} min from relatives", [(alt["id"], n)]))
        why.append(f"Your relatives are in {K.AREAS[rel_area]}, so the base is " + ("right there." if gap == 0 else f"{gap} min away."))
        day_areas = [rel_area] * full_days
    elif purpose == "tourism":
        day_areas = TOURISM_ORDER[:full_days] + ["downtown"] * max(0, full_days - len(TOURISM_ORDER))
        west_days = [a for a in day_areas if a in WEST]
        tier_hotels = _hotels(tier, "tourism")
        single = min(tier_hotels[:4], key=lambda h: _transit([h["area"]] * n, day_areas))
        plans.append(_plan(f"One base: {single['name']}", "Simplest: no mid-trip move", [(single["id"], n)]))
        east = next((h for h in tier_hotels if h["area"] == "higashiyama"), None)
        west = next((h for h in tier_hotels if h["area"] == "arashiyama"), None)
        if n >= 4 and west_days and east and west and tier != "budget":
            wn = min(len(west_days), n - 1)
            day_areas = west_days + [a for a in day_areas if a not in WEST]
            saved = _transit([single["area"]] * n, day_areas) - _transit([west["area"]] * wn + [east["area"]] * (n - wn), day_areas)
            if saved >= 30:
                plans.insert(0, _plan("Split stay: Arashiyama → Higashiyama", f"Saves ≈ {saved / 60:.1f} h of travel vs one base",
                                      [(west["id"], wn), (east["id"], n - wn)]))
                why.append(f"Your sights split west (Arashiyama, Kinkaku-ji) and east (temples, Gion), so I move you mid-trip: ≈ {saved / 60:.1f} h less travel.")
        cheap = min((h for h in K.HOTELS if "tourism" in h["good_for"]), key=lambda h: h["price"])
        if all(cheap["id"] != s["hotel_id"] for p in plans for s in p["segments"]):
            plans.append(_plan(f"Budget saver: {cheap['name']}", "Lowest cost; more train time", [(cheap["id"], n)]))
        why.append("Suggested sights are grouped by area, iconic ones early (Fushimi Inari 07:00, bamboo grove 07:30).")
    elif purpose == "resort":
        pool = _hotels(tier, "resort")
        spa = [h for h in pool if {"spa", "private onsen", "onsen bath", "sauna", "indoor pool"} & set(h["amenities"])]
        a1 = spa[0] if spa else pool[0]
        a2 = next((h for h in spa[1:] if h["area"] != a1["area"]), None)
        if n >= 4 and a2:
            k = math.ceil(n / 2)
            plans.append(_plan(f"Two kinds of calm: {a1['name'].split()[0]} → {a2['name'].split()[0]}",
                               "Quiet onsen first, then spa, pool and city dining", [(a1["id"], k), (a2["id"], n - k)]))
            why.append(f"I pair a forest onsen ({a1['name']}) with a city spa resort ({a2['name']}) so the stay doesn't feel samey.")
        plans.append(_plan(f"Stay put: {a1['name']}", "Unpack once and unwind", [(a1["id"], n)]))
        if a2:
            plans.append(_plan(f"Stay put: {a2['name']}", "Spa + pool, closer to restaurants", [(a2["id"], n)]))
        day_areas = [a1["area"]] * full_days
        why.append("Suggestions are spas, shows and gentle outings: at most one a day.")
    else:  # other: easy-paced
        pool = sorted(_hotels(tier, "other"), key=lambda h: (h["area"] not in ("station", "downtown"), abs(K.TIER_RANK[h["tier"]] - K.TIER_RANK[tier])))
        plans.append(_plan(f"Comfort base: {pool[0]['name']}", "Central, roomy, easy transfers", [(pool[0]["id"], n)]))
        if len(pool) > 1:
            plans.append(_plan(f"Alternative: {pool[1]['name']}", "Quieter area", [(pool[1]["id"], n)]))
        day_areas = [pool[0]["area"]] * full_days
        why.append("Easy-paced: only low-effort places, half days and free afternoons.")
    if rel != "none":
        why.append("Every other day is kept free for time with relatives.")
    if late:
        why.append(f"{f['airline']} lands {f['arrive']}, after the last Haruka train, so I suggest a door-to-door shuttle and a light day 1.")
    elif tid == "t3":
        why.append("Door-to-door airport shuttle, so nobody hauls luggage on trains.")
    else:
        why.append(f"{f['airline']} lands {f['arrive']}, so the Haruka gets you in for dinner.")
    if veg:
        why.append("Restaurants are vegetarian-friendly.")
    return {"flight": fid, "transfer": tid, "plans": plans, "rec": 0, "day_areas": day_areas, "veg": veg,
            "gentle": gentle, "late": late, "why": why[:4]}


def place_options(t: dict, r: dict) -> dict:
    """Selectable places per kind, and which of them to badge as 'Suggested'."""
    areas = set(r["day_areas"]) or {"station"}
    near = lambda x: min(K.hop(x["area"], a) for a in areas)  # noqa: E731
    out = {}
    spots = sorted(K.SPOTS, key=lambda s: (near(s), s["id"]))
    if r["gentle"] or t["purpose"] == "resort":
        spots = [s for s in spots if s["intensity"] == "low"]
    k = max(2, min(6, t["nights"] if t["purpose"] == "tourism" else t["nights"] // 2))
    out["see"] = ([s["id"] for s in spots[:10]], [s["id"] for s in spots[:k]])
    if t["purpose"] != "tourism" or t["relatives"] != "none":
        relax = sorted(K.RELAX, key=lambda x: near(x))
        out["relax"] = ([x["id"] for x in relax], [x["id"] for x in relax[:2]])
    food = sorted(K.FOOD, key=lambda d: (r["veg"] and d["veg"] not in (True, "option"), near(d), d["price"]))
    out["eat"] = ([d["id"] for d in food], [d["id"] for d in food[:3]])
    return out


def itinerary_for(t: dict, r: dict, plan: dict, picks: list[str]) -> list[dict]:
    """Arrange the user's picks across days, near each night's base."""
    n, purpose = t["nights"], t["purpose"]
    hotels = []
    for s in plan["segments"]:
        hotels += [K.by_id_static(s["hotel_id"]) if s["hotel_id"] != "home" else K.home_stay(t["relatives_area"])] * s["nights"]
    f = next(x for x in K.FLIGHTS if x["id"] == r["flight"])
    tr = next(x for x in K.TRANSFERS if x["id"] == r["transfer"])
    picked = [K.by_id_static(p) for p in picks]
    S = [p for p in picked if p["id"].startswith("s")]
    R = [p for p in picked if p["id"].startswith("r")]
    D = [p for p in picked if p["id"].startswith("d")]
    free_days = sum(1 for d in range(2, n + 1) if not (t["relatives"] != "none" and d % 2 == 0))
    cap = min(3 if purpose == "tourism" else 2, max(1, math.ceil(len(S) / max(1, free_days))))

    def take(pool, area, k, radius=None):
        """Take up to k items nearest `area`; with a radius, only items that close (no cross-city hops)."""
        pool.sort(key=lambda x: (K.hop(x["area"], area), x["id"]))
        near = [x for x in pool if radius is None or K.hop(x["area"], area) <= radius][:k]
        pool[:] = [x for x in pool if x not in near]
        return near

    # Written the way the LLM is told to write it: ids and short notes; ui_itinerary fills in names.
    arr = f["arrive"].split()[0]
    first = hotels[0]
    day1 = [f"{arr} land at KIX, {tr['name']}"]
    if D and not r["late"]:
        day1.append(f"19:00 {take(D, first['area'], 1)[0]['id']}")
    elif r["late"]:
        day1.append("Late arrival: straight to bed")
    days = [{"label": "Arrive", "area": first["area"], "base": first["id"], "items": day1}]
    for d in range(2, n + 1):
        h = hotels[d - 2]
        items = []
        if d >= 3 and hotels[d - 2]["id"] != hotels[d - 3]["id"]:
            items.append("Move day: bags forwarded")
        family = t["relatives"] != "none" and d % 2 == 0
        title = None
        if family:
            items.append("10:00 Time with relatives")
            area = t["relatives_area"]
            title = "With relatives"
        else:
            if S:   # the picked area nearest tonight's base; the busier area wins ties
                counts = {}
                for s in S:
                    counts[s["area"]] = counts.get(s["area"], 0) + 1
                area = min(counts, key=lambda a: (K.hop(a, h["area"]), -counts[a]))
            else:
                area = h["area"]
            got = take(S, area, cap, radius=15)
            times = ["07:30", "10:30", "14:30"] if purpose == "tourism" else ["11:00", "14:00"]
            items += [f"{times[i]} {s['id']}" for i, s in enumerate(got)]
            if not got:
                title = "Free day"
                items.append("Free day" + (": add places to fill it" if not picks else ""))
        if R:
            items.append(f"16:00 {take(R, area, 1)[0]['id']}")
        if D:
            items.append(f"19:00 {take(D, area, 1)[0]['id']}")
        day = {"area": area, "base": h["id"], "items": items}
        if title:
            day["label"] = title
        days.append(day)
    leftovers = S + R + D
    if leftovers and len(days) > 1:
        days[-1]["items"].append("Also picked (no slot left): " + ", ".join(x["name"] for x in leftovers))
    last = hotels[-1]
    days.append({"label": "Fly home", "area": last["area"], "base": last["id"],
                 "items": ["11:00 " + ("Goodbyes to relatives" if last["id"] == "home" else "Check-out"), f"12:00 {tr['name']} to KIX"]})
    return days


def essentials_args(t: dict, r: dict, plan: dict) -> dict:
    tips = []
    if r["veg"]:
        tips.append("Show a 'Watashi wa bejitarian desu' card when ordering; dashi often has fish.")
    if t["relatives"] != "none":
        tips.append("Bring omiyage (small gifts) for your relatives: a box of Indian sweets travels well.")
    if len(plan["segments"]) > 1 and any(s["hotel_id"] != "home" for s in plan["segments"]):
        tips.append("On the move day, forward bags hotel-to-hotel for ≈ ₹1,400.")
    transport = ["lt1", "lt2"] + (["lt4"] if r["gentle"] else []) + (["lt3"] if t["purpose"] == "tourism" else [])
    return {"transport_ids": transport, "forex_id": "fx1", "tips": tips}


