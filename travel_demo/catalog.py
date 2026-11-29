"""The 'Agentic UI travel' A2UI catalog = Google's v0.9 basic catalog + 8 custom components.

Custom components are declared in the same JSON-schema form as the basic catalog, so the
official v0.9 validator checks them too. Their descriptions are what the UI Catalogue shows.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASIC = HERE / "schemas" / "basic_catalog_v0_9.json"   # Google's A2UI v0.9 basic catalog (Apache-2.0, see schemas/LICENSE-a2ui)
CATALOG_ID = "https://agentic-ui.demo/catalogs/travel/v1/catalog.json"
CT = "https://a2ui.org/specification/v0_9/common_types.json#/$defs/"

DS, DSL, DB = {"$ref": CT + "DynamicString"}, {"$ref": CT + "DynamicStringList"}, {"$ref": CT + "DynamicBoolean"}
DV = {"$ref": CT + "DynamicValue"}
PAGES = {"type": "array", "items": {"type": "object", "properties": {
    "id": {"type": "string"}, "title": {"type": "string"}, "icon": {"type": "string"}, "pillar": {"type": "string"},
    "child": {"$ref": CT + "ComponentId"}}, "required": ["id", "title", "child"], "additionalProperties": False}}

# name -> (description, props, required, checkable)
CUSTOM = {
    "PlanPager": (
        "Pages inside one card. 'tabs' is the trip plan: each agent tool call adds a page, so the chat never grows "
        "and the user is never scrolled away. 'wizard' is a multi-step form with Back/Next. `focus` is a two-way "
        "binding to the open page id; the agent can move it, and so can the user.",
        {"pages": PAGES, "focus": DS, "variant": {"type": "string", "enum": ["tabs", "wizard"]}},
        ["pages"], False),
    "DateRangeInput": (
        "Calendar for picking travel dates. The user taps a start and an end day. The browser checks the dates "
        "itself (no past days, end after start, nights within min/max), so the LLM never handles date rules.",
        {"label": DS, "start": DS, "end": DS, "minNights": {"type": "number"}, "maxNights": {"type": "number"}},
        ["start", "end"], True),
    "OptionCard": (
        "One option in a single-choice group (a flight, a stay plan). Tapping it writes `optionId` into the shared "
        "`selection` binding, in the browser only: no agent call. Shows facts, tags, price and a "
        "'Recommended' badge. Nothing is pre-selected.",
        {"icon": DS, "title": DS, "subtitle": DS, "lines": DSL, "tags": DSL, "price": DS, "priceNote": DS,
         "badge": DS, "optionId": DS, "selection": DS},
        ["title", "optionId", "selection"], False),
    "PlaceCard": (
        "A place to see, relax or eat (area, why, tags, cost). Tapping toggles `placeId` in the `chosen` list "
        "binding, in the browser only, so the user builds their own plan; the live estimate updates instantly.",
        {"kind": DS, "name": DS, "area": DS, "blurb": DS, "tags": DSL, "meta": DS, "badge": DS,
         "placeId": DS, "chosen": DSL}, ["name"], False),
    "BudgetEstimate": (
        "Live budget estimate computed in the browser from the user's picks (flight, stay, places) and the trip "
        "parameters. It recalculates on every tap with no agent call, and links back to anything not yet chosen.",
        {"flights": DV, "stays": DV, "places": DV, "selection": DV, "params": DV}, ["selection", "params"], False),
    "BudgetBreakdown": (
        "The agent's final budget for the plan: labelled lines, total and per-person amount.",
        {"title": DS, "lines": DV, "total": DS, "perPerson": DS, "note": DS}, ["lines", "total"], False),
    "ItineraryDay": (
        "One day of the plan: title, area, base hotel, and timed items written as 'HH:MM text'.",
        {"title": DS, "area": DS, "base": DS, "items": DSL}, ["title", "items"], False),
    "StatTile": ("A single key fact (icon, value, label) for at-a-glance reading.",
                 {"icon": DS, "label": DS, "value": DS}, ["value"], False),
    "InfoTile": ("Essential info such as airport transfer, money or entry rules, as icon + title + body.",
                 {"icon": DS, "title": DS, "body": DS, "tag": DS}, ["title", "body"], False),
    "ReasoningNote": ("The agent's 'why I planned it this way', as short bullet points.",
                      {"title": DS, "points": DSL}, ["points"], False),
}


def _component_schema(name, desc, props, required, checkable):
    allof = [{"$ref": CT + "ComponentCommon"}, {"$ref": "#/$defs/CatalogComponentCommon"}]
    if checkable:
        allof.append({"$ref": CT + "Checkable"})
    allof.append({"type": "object", "description": desc,
                  "properties": {"component": {"const": name}, **props}, "required": ["component", *required]})
    return {"type": "object", "allOf": allof, "unevaluatedProperties": False}


def build() -> dict:
    cat = copy.deepcopy(json.loads(BASIC.read_text(encoding="utf-8")))
    cat["$id"] = "https://a2ui.org/specification/v0_9/catalog.json"
    cat["catalogId"] = CATALOG_ID
    cat["title"] = "Agentic UI travel catalog"
    for name, spec in CUSTOM.items():
        cat["components"][name] = _component_schema(name, *spec)
    # anyComponent must list the custom components too
    any_c = cat["$defs"].get("anyComponent")
    if any_c and "oneOf" in any_c:
        any_c["oneOf"] += [{"$ref": f"#/components/{n}"} for n in CUSTOM]
    if any_c and "discriminator" in any_c:
        any_c["discriminator"].setdefault("mapping", {}).update({n: f"#/components/{n}" for n in CUSTOM})
    return cat


def describe() -> list[dict]:
    """For the UI Catalogue dialog."""
    return [{"name": n, "description": d, "props": sorted(p), "required": r, "checks": c}
            for n, (d, p, r, c) in CUSTOM.items()]


if __name__ == "__main__":
    out = HERE / "catalog.json"
    out.write_text(json.dumps(build(), indent=2), encoding="utf-8")
    print("wrote", out)
