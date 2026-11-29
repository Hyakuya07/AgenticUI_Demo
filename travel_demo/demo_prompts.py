"""The demo icebreakers (kept in sync with ICEBREAKERS in static/app.js)."""

ICEBREAKERS = [
    # 1. vague: the agent must ask, so it renders a paged form (with a calendar)
    "Plan a trip to Kyoto for me.",
    # 2. complete: everything is given, so no form; straight to the plan (sightseeing -> split stay)
    "Plan a 5-night sightseeing trip to Kyoto from Bengaluru, departing March 12, for 2 adults on a mid-range budget. We're vegetarian.",
    # 3. half the details: the form shows what the agent understood (prefilled, ticked) and asks only for the rest
    "Plan a relaxing spa getaway to Kyoto for the two of us, flying from Bengaluru. We're vegetarian.",
    # 4. relatives mentioned but not where they live or where we sleep -> a one-question follow-up form
    "An easy-paced 6-night trip to Kyoto from BLR starting May 1 with my parents, 3 of us, budget trip. We'll also visit relatives there.",
]
