"""Synthetic, hard-coded inventory for the demo trip: Bengaluru (BLR) -> Kyoto.

Everything here is fictional demo data (names, prices, rates, timings). Prices are in INR,
because the travellers are flying from Bengaluru.
"""

from __future__ import annotations

import re
from datetime import date, timedelta

# ------------------------------------------------------------------ geography
AREAS = {
    "station": "Kyoto Station", "downtown": "Downtown (Kawaramachi)", "higashiyama": "Higashiyama & Gion",
    "arashiyama": "Arashiyama", "north": "Northern Kyoto", "fushimi": "Fushimi", "uji": "Uji", "nara": "Nara",
}
# one-way minutes by train/bus/taxi between areas (synthetic)
_HOP = {
    ("station", "downtown"): 12, ("station", "higashiyama"): 20, ("station", "arashiyama"): 25,
    ("station", "north"): 35, ("station", "fushimi"): 10, ("station", "uji"): 25, ("station", "nara"): 45,
    ("downtown", "higashiyama"): 12, ("downtown", "arashiyama"): 30, ("downtown", "north"): 30,
    ("downtown", "fushimi"): 20, ("downtown", "uji"): 40, ("downtown", "nara"): 60,
    ("higashiyama", "arashiyama"): 45, ("higashiyama", "north"): 30, ("higashiyama", "fushimi"): 20,
    ("higashiyama", "uji"): 40, ("higashiyama", "nara"): 65, ("arashiyama", "north"): 25,
    ("arashiyama", "fushimi"): 40, ("arashiyama", "uji"): 60, ("arashiyama", "nara"): 80,
    ("north", "fushimi"): 45, ("north", "uji"): 65, ("north", "nara"): 85, ("fushimi", "uji"): 15,
    ("fushimi", "nara"): 40, ("uji", "nara"): 35,
}


def hop(a: str, b: str) -> int:
    return 0 if a == b else _HOP.get((a, b)) or _HOP.get((b, a)) or 45


# ------------------------------------------------------------------ inventory
FLIGHTS = [  # round trip, price per person
    {"id": "f1", "airline": "Monsoon Airways", "via": "Singapore", "stops": 1, "depart": "23:55", "arrive": "15:40 (+1)",
     "duration": "11h 15m", "price": 48500, "note": "Arrives mid-afternoon: easy first evening"},
    {"id": "f2", "airline": "Sakura Pacific", "via": "Hong Kong", "stops": 1, "depart": "01:30", "arrive": "14:05",
     "duration": "10h 05m", "price": 56900, "note": "Fastest; lie-flat seats on the long leg"},
    {"id": "f3", "airline": "Spice Route Air", "via": "Bangkok", "stops": 1, "depart": "07:10", "arrive": "23:50",
     "duration": "14h 10m", "price": 39800, "note": "Cheapest, but lands after the last Haruka train"},
    {"id": "f4", "airline": "Lotus Air", "via": "Delhi + Tokyo", "stops": 2, "depart": "04:20", "arrive": "22:30",
     "duration": "19h 40m", "price": 36200, "note": "Lowest fare, long and tiring with 2 stops"},
]

HOTELS = [  # price per room per night
    {"id": "h1", "name": "Kyoto Station Hub Hotel", "area": "station", "tier": "budget", "stars": 3, "rating": 4.2,
     "price": 6800, "amenities": ["gym", "laundry", "airport bus stop"], "good_for": ["tourism", "other"]},
    {"id": "h2", "name": "Gion Machiya Stay", "area": "higashiyama", "tier": "mid", "stars": 4, "rating": 4.7,
     "price": 14500, "amenities": ["walk to temples", "tea room", "quiet lanes"], "good_for": ["tourism"]},
    {"id": "h3", "name": "Arashiyama Riverside Onsen Ryokan", "area": "arashiyama", "tier": "luxury", "stars": 5,
     "rating": 4.9, "price": 38000, "amenities": ["private onsen", "spa", "kaiseki dinner", "river views"],
     "good_for": ["resort", "tourism"]},
    {"id": "h4", "name": "Kamogawa Spa Resort", "area": "downtown", "tier": "luxury", "stars": 5, "rating": 4.8,
     "price": 32000, "amenities": ["spa", "indoor pool", "gym", "rooftop bar"], "good_for": ["resort", "other"]},
    {"id": "h5", "name": "Higashiyama Garden Hotel", "area": "higashiyama", "tier": "mid", "stars": 4, "rating": 4.6,
     "price": 16500, "amenities": ["gym", "garden", "sauna"], "good_for": ["tourism", "resort"]},
    {"id": "h6", "name": "Kawaramachi Capsule & Lounge", "area": "downtown", "tier": "budget", "stars": 2,
     "rating": 4.1, "price": 3200, "amenities": ["lounge", "shared baths"], "good_for": ["tourism"]},
    {"id": "h7", "name": "Fushimi Sake Inn", "area": "fushimi", "tier": "budget", "stars": 3, "rating": 4.4,
     "price": 7600, "amenities": ["family rooms", "quiet", "sake bar"], "good_for": ["other", "tourism"]},
    {"id": "h8", "name": "Kyoto Family Suites", "area": "station", "tier": "mid", "stars": 4, "rating": 4.5,
     "price": 18800, "amenities": ["2-bedroom suites", "kitchen", "laundry"], "good_for": ["other"]},
    {"id": "h9", "name": "Arashiyama Bamboo Lodge", "area": "arashiyama", "tier": "mid", "stars": 4, "rating": 4.5,
     "price": 13800, "amenities": ["onsen bath", "garden", "bike hire"], "good_for": ["tourism", "resort"]},
]

SPOTS = [  # intensity: low | med | high
    {"id": "s1", "fee": 0, "name": "Fushimi Inari Taisha", "area": "fushimi", "hours": 2.5, "intensity": "high",
     "best": "07:00 before crowds", "tags": ["iconic", "torii gates"]},
    {"id": "s2", "fee": 350, "name": "Kiyomizu-dera", "area": "higashiyama", "hours": 1.5, "intensity": "med", "best": "08:00", "tags": ["temple", "views"]},
    {"id": "s3", "fee": 0, "name": "Sannenzaka & Ninenzaka lanes", "area": "higashiyama", "hours": 1, "intensity": "low", "best": "morning", "tags": ["old streets", "shopping"]},
    {"id": "s4", "fee": 0, "name": "Gion & Hanamikoji evening walk", "area": "higashiyama", "hours": 1, "intensity": "low", "best": "18:00", "tags": ["geisha district"]},
    {"id": "s5", "fee": 0, "name": "Arashiyama Bamboo Grove", "area": "arashiyama", "hours": 1, "intensity": "low", "best": "07:30", "tags": ["iconic", "nature"]},
    {"id": "s6", "fee": 450, "name": "Tenryu-ji Zen garden", "area": "arashiyama", "hours": 1, "intensity": "low", "best": "09:00", "tags": ["temple", "garden"]},
    {"id": "s7", "fee": 700, "name": "Sagano Romantic Train", "area": "arashiyama", "hours": 1.5, "intensity": "low", "best": "10:00", "tags": ["scenic"]},
    {"id": "s8", "fee": 450, "name": "Kinkaku-ji (Golden Pavilion)", "area": "north", "hours": 1, "intensity": "low", "best": "09:00", "tags": ["iconic", "temple"]},
    {"id": "s9", "fee": 550, "name": "Ryoan-ji rock garden", "area": "north", "hours": 1, "intensity": "low", "best": "10:30", "tags": ["zen", "garden"]},
    {"id": "s10", "fee": 450, "name": "Philosopher's Path & Ginkaku-ji", "area": "higashiyama", "hours": 2, "intensity": "med", "best": "14:00", "tags": ["walk", "temple"]},
    {"id": "s11", "fee": 0, "name": "Nishiki Market", "area": "downtown", "hours": 1.5, "intensity": "low", "best": "11:00", "tags": ["food", "market"]},
    {"id": "s12", "fee": 800, "name": "Nijo Castle", "area": "station", "hours": 1.5, "intensity": "low", "best": "10:00", "tags": ["history"]},
    {"id": "s13", "fee": 900, "name": "Nara Park & Todai-ji (day trip)", "area": "nara", "hours": 5, "intensity": "med", "best": "full day", "tags": ["deer", "giant Buddha"]},
    {"id": "s14", "fee": 600, "name": "Uji Byodo-in & matcha street", "area": "uji", "hours": 3.5, "intensity": "low", "best": "half day", "tags": ["matcha", "temple"]},
    {"id": "s15", "fee": 500, "name": "Kurama to Kibune hike", "area": "north", "hours": 4, "intensity": "high", "best": "morning", "tags": ["hike", "forest"]},
    {"id": "s16", "fee": 900, "name": "Kyoto Railway Museum", "area": "station", "hours": 2, "intensity": "low", "best": "any", "tags": ["family", "kids"]},
]

RELAX = [  # spas, wellness and entertainment
    {"id": "r1", "name": "Arashiyama Onsen day spa", "area": "arashiyama", "kind": "spa", "price": 2400, "tags": ["hot spring", "river view"]},
    {"id": "r2", "name": "Kurama Onsen open-air bath", "area": "north", "kind": "spa", "price": 1900, "tags": ["outdoor onsen", "forest"]},
    {"id": "r3", "name": "Funaoka Onsen (historic bathhouse)", "area": "north", "kind": "spa", "price": 300, "tags": ["local", "1920s"]},
    {"id": "r4", "name": "Kamogawa riverside yoga", "area": "downtown", "kind": "wellness", "price": 1500, "tags": ["morning", "gentle"]},
    {"id": "r5", "name": "Gion Corner traditional arts show", "area": "higashiyama", "kind": "entertainment", "price": 2100, "tags": ["evening", "culture"]},
    {"id": "r6", "name": "Tea ceremony in a machiya", "area": "higashiyama", "kind": "entertainment", "price": 3800, "tags": ["calm", "90 min"]},
    {"id": "r7", "name": "Fushimi sake brewery tasting", "area": "fushimi", "kind": "entertainment", "price": 1200, "tags": ["tasting"]},
    {"id": "r8", "name": "Kyoto cooking class (veg menu)", "area": "downtown", "kind": "entertainment", "price": 5600, "tags": ["hands-on", "vegetarian"]},
]

FOOD = [  # price per person
    {"id": "d1", "name": "Shigetsu (temple vegetarian, shojin ryori)", "area": "arashiyama", "cuisine": "Buddhist vegetarian", "veg": True, "price": 4300},
    {"id": "d2", "name": "Gion Kaiseki Hanami", "area": "higashiyama", "cuisine": "kaiseki", "veg": "on request", "price": 9200},
    {"id": "d3", "name": "Ramen Sen-no-Kaze", "area": "downtown", "cuisine": "ramen", "veg": True, "price": 1100},
    {"id": "d4", "name": "Kyoto Tandoor House", "area": "station", "cuisine": "North Indian", "veg": True, "price": 1500},
    {"id": "d5", "name": "Yudofu Sagano", "area": "arashiyama", "cuisine": "hot tofu", "veg": True, "price": 3000},
    {"id": "d6", "name": "Omen Udon Ginkaku-ji", "area": "higashiyama", "cuisine": "udon", "veg": "option", "price": 1400},
    {"id": "d7", "name": "Pontocho riverside izakaya", "area": "downtown", "cuisine": "izakaya", "veg": "limited", "price": 3500},
    {"id": "d8", "name": "Tsujiri matcha parlour", "area": "uji", "cuisine": "matcha desserts", "veg": True, "price": 900},
    {"id": "d9", "name": "Fushimi Kushikatsu Bar", "area": "fushimi", "cuisine": "skewers", "veg": "option", "price": 2200},
]

TRANSFERS = [  # Kansai airport (KIX) -> Kyoto, per person
    {"id": "t1", "name": "Haruka limited express", "minutes": 75, "price": 1900, "last": "22:16", "note": "Fastest to Kyoto Station"},
    {"id": "t2", "name": "Airport limousine bus", "minutes": 95, "price": 1500, "last": "22:40", "note": "Stops at major hotels; easy with luggage"},
    {"id": "t3", "name": "MK shared shuttle (door to door)", "minutes": 100, "price": 2400, "last": "24h, pre-book", "note": "Best for late arrivals, families"},
]

TRANSPORT = [
    {"id": "lt1", "name": "ICOCA IC card", "price": 1100, "note": "Tap on trains, buses, konbini; refundable deposit"},
    {"id": "lt2", "name": "Subway & bus 1-day pass", "price": 600, "note": "Pays off after 3 rides"},
    {"id": "lt3", "name": "Kansai Area Pass (1 day)", "price": 1800, "note": "JR to Nara and Uji day trips"},
    {"id": "lt4", "name": "GO taxi app", "price": 2000, "note": "≈ ₹2,000 per 20 min; good for seniors"},
    {"id": "lt5", "name": "E-bike rental", "price": 650, "note": "Per day; central Kyoto is flat"},
]

FOREX = [
    {"id": "fx1", "name": "Multi-currency forex card (load in Bengaluru)", "rate": 0.578, "fee": 300, "note": "Best rate; lock JPY before you fly"},
    {"id": "fx2", "name": "BLR airport forex counter", "rate": 0.62, "fee": 0, "note": "Convenient, ~7% worse"},
    {"id": "fx3", "name": "7-Eleven (Seven Bank) ATMs in Japan", "rate": 0.59, "fee": 220, "note": "Per withdrawal; works with Indian cards"},
    {"id": "fx4", "name": "KIX arrivals exchange", "rate": 0.60, "fee": 0, "note": "Change a little for the first day"},
]

ENTRY = {"visa": "Japan eVISA for Indian passports: apply ~5 working days ahead (≈ ₹550)",
         "customs": "Fill Visit Japan Web before landing for the customs QR",
         "cash": "Many temples and small eateries are cash-only: carry ¥10,000–20,000"}

TIER_RANK = {"budget": 0, "mid": 1, "luxury": 2}
PURPOSES = ["resort", "tourism", "other"]
_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


# ------------------------------------------------------------------ dates are resolved in code, not by the LLM
def resolve_date(text: str, today: date | None = None) -> date:
    """ISO dates or phrases like 'March 12' / '12 Mar 2027' -> next future date."""
    today = today or date.today()
    s = (text or "").strip()
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        pass
    low = s.lower()
    m = re.search(r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})", low) \
        or re.search(r"(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)", low)
    if m:
        a, b = m.groups()
        mon, day = (a, b) if a.isalpha() else (b, a)
        yr = re.search(r"\b(20\d\d)\b", low)
        d = date(int(yr.group(1)) if yr else today.year, _MONTHS.index(mon[:3]) + 1, int(day))
        if not yr and d <= today:
            d = d.replace(year=today.year + 1)
        return d
    return today + timedelta(days=30)


def rooms_for(travelers: int) -> int:
    return max(1, (int(travelers) + 1) // 2)


# ------------------------------------------------------------------ search
RELATIVES = ["none", "stay_with", "hotel"]   # visiting relatives? staying with them, or a hotel nearby

# Budget estimate parameters. The browser's live estimate and the agent's final budget use the SAME formula.
EST = {"local_transport_pp_day": 900, "base_food_pp_day": 1500, "buffer": 0.10}


def home_stay(area: str) -> dict:
    """A free 'hotel' that stands for the relatives' home; only exists when the user stays with relatives."""
    return {"id": "home", "name": "Relatives' home", "area": area if area in AREAS else "station", "tier": "any",
            "stars": 0, "rating": 5.0, "price": 0, "amenities": ["free", "home-cooked meals"], "good_for": PURPOSES}


def search(origin: str, destination: str, start_date: str, travelers: int, budget: str, purpose: str,
           nights: int | None = None, end_date: str | None = None, notes: str = "",
           relatives: str = "none", relatives_area: str = "") -> dict:
    start = resolve_date(start_date)
    if end_date:
        end = resolve_date(end_date)
        nights = max(1, (end - start).days)
    nights = max(1, int(nights or 4))
    end = start + timedelta(days=nights)
    purpose = purpose if purpose in PURPOSES else "tourism"
    budget = budget if budget in TIER_RANK else "mid"
    relatives = relatives if relatives in RELATIVES else "none"
    area = relatives_area if relatives_area in AREAS else ("" if relatives == "none" else "station")
    trip = {"origin": origin or "Bengaluru (BLR)", "destination": destination or "Kyoto",
            "start_date": start.isoformat(), "end_date": end.isoformat(), "nights": nights,
            "travelers": int(travelers or 2), "rooms": rooms_for(travelers or 2),
            "budget": budget, "purpose": purpose, "notes": notes or "",
            "relatives": relatives, "relatives_area": area}
    hotels = HOTELS + ([home_stay(area)] if relatives == "stay_with" else [])
    return {"trip": trip, "flights": FLIGHTS, "hotels": hotels, "spots": SPOTS, "relax": RELAX, "food": FOOD,
            "transfers": TRANSFERS, "transport": TRANSPORT, "forex": FOREX, "entry": ENTRY}


def place_price(r: dict) -> int:
    """Per-person cost of a place: entry fee for sights, ticket/meal price for the rest."""
    return int(r.get("fee", r.get("price", 0)))


def food_rate(trip: dict) -> int:
    """Everyday food per person per day; staying with relatives means home-cooked meals."""
    return 800 if trip.get("relatives") == "stay_with" else EST["base_food_pp_day"]


def budget_lines(s: dict, flight_id: str, stay_cost: int, place_ids: list[str], transfer_id: str | None) -> dict:
    """Same formula as BudgetEstimate in the browser (static/a2ui-react.js)."""
    t = s["trip"]
    food = food_rate(t)
    T, days = t["travelers"], t["nights"] + 1
    f = by_id(s, flight_id)
    tr = by_id(s, transfer_id) if transfer_id else None
    places = [by_id(s, p) for p in place_ids]
    acts = sum(place_price(p) for p in places if p["id"][0] in "sr") * T
    dining = sum(place_price(p) for p in places if p["id"][0] == "d") * T
    lines = [("Flights", f["price"] * T, f"{f['airline']} · {inr(f['price'])} × {T}"),
             ("Stay", stay_cost, f"{t['nights']} nights"),
             ("Airport transfers", (tr["price"] * T * 2) if tr else 0, f"{tr['name']}, both ways" if tr else ""),
             ("Sights & experiences", acts, f"{sum(1 for p in places if p['id'][0] in 'sr')} picked × {T}"),
             ("Restaurants you picked", dining, f"{sum(1 for p in places if p['id'][0] == 'd')} picked × {T}"),
             ("Everyday food", food * days * T, f"{inr(food)} pp/day"),
             ("Local transport", EST["local_transport_pp_day"] * days * T, f"{inr(EST['local_transport_pp_day'])} pp/day")]
    sub = sum(x[1] for x in lines)
    buf = round(sub * EST["buffer"])
    lines.append(("Buffer (10%)", buf, "for the unexpected"))
    return {"lines": [{"label": a, "amount": b, "note": c} for a, b, c in lines],
            "total": sub + buf, "per_person": round((sub + buf) / T)}


def compact_for_llm(s: dict) -> dict:
    """Everything the agent needs to reason, minus prose it doesn't."""
    def pick(rows, keys):
        return [{k: r[k] for k in keys if k in r} for r in rows]
    t = s["trip"]
    return {
        "trip": t,
        "flights": pick(FLIGHTS, ["id", "airline", "stops", "arrive", "duration", "price"]),
        "hotels": pick(s["hotels"], ["id", "name", "area", "tier", "rating", "price", "amenities", "good_for"]),
        "spots": pick(SPOTS, ["id", "name", "area", "hours", "intensity", "best", "fee"]),
        "relax": pick(RELAX, ["id", "name", "area", "kind"]),
        "food": pick(FOOD, ["id", "name", "area", "cuisine", "veg", "price"]),
        "transfers": pick(TRANSFERS, ["id", "name", "minutes", "last"]),
        "transport": [r["id"] + ":" + r["name"] for r in TRANSPORT],
        "forex": [f"{r['id']}:{r['name']} ₹{r['rate']}/¥" for r in FOREX],
        "transit_min": {f"{a}-{b}": m for (a, b), m in _HOP.items() if m <= 45},
        "prices": "INR; flights per person return; hotels per room-night",
    }


def by_id_static(rid: str) -> dict:
    return by_id({"flights": FLIGHTS, "hotels": HOTELS, "spots": SPOTS, "relax": RELAX, "food": FOOD,
                  "transfers": TRANSFERS, "transport": TRANSPORT, "forex": FOREX}, rid)


def by_id(s: dict, rid: str) -> dict:
    if rid == "home" and not any(h["id"] == "home" for h in s.get("hotels", [])):
        return home_stay(s.get("trip", {}).get("relatives_area", "station"))
    for k in ("flights", "hotels", "spots", "relax", "food", "transfers", "transport", "forex"):
        for r in s[k]:
            if r["id"] == rid:
                return r
    raise KeyError(rid)


def inr(n: float) -> str:
    """Indian digit grouping: 1,23,456."""
    n = int(round(n))
    s = str(abs(n))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        head = ",".join(re.findall(r"\d{1,2}", head[::-1]))[::-1] if len(head) > 2 else head
        s = head + "," + tail
    return ("-" if n < 0 else "") + "₹" + s
