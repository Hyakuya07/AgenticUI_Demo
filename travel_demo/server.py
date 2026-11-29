"""FastAPI server: AG-UI SSE endpoint + static no-build frontend.

POST /agent        AG-UI RunAgentInput  ->  text/event-stream of AG-UI events
GET  /api/config   provider status + system prompt/tool token footprint (for the trace panel)
GET  /             the demo UI (plain HTML/JS, no Node required)
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import uvicorn
from ag_ui.core import RunAgentInput
from ag_ui.encoder import EventEncoder
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

import agent
import catalog
import fallback
import llm
import ui_tools
import demo_prompts as fallback_demo  # the demo ICEBREAKERS, used for catalogue previews

HERE = Path(__file__).resolve().parent
app = FastAPI(title="A2UI Travel · AG-UI")
app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")


@app.get("/")
def index():
    return FileResponse(HERE / "static" / "index.html")


@app.get("/present")
def present():
    return FileResponse(HERE / "static" / "present.html")


@app.get("/api/config")
def config():
    cfg = llm.load_config()
    return {
        "provider": cfg.provider, "model": cfg.model, "configured": cfg.configured, "missing": cfg.missing,
        "endpoint_host": cfg.endpoint.split("//")[-1].split("/")[0] if cfg.endpoint else "",
        "system_prompt": ui_tools.system_prompt(), "tools": ui_tools.TOOLS,
        "comparison": _comparison(),   # measured with a GPT-4o tokenizer (token_compare.py); one source for every number
    }


_COMPARISON: dict | None = None


def _comparison() -> dict:
    """Token usage of one full trip plan, Agentic UI vs text-only, simulated call by call (see token_compare.py).
    Uses the cached token_comparison.json (measured with a GPT-4o tokenizer); recomputes if it's missing."""
    global _COMPARISON
    if _COMPARISON:
        return _COMPARISON
    path = HERE / "token_comparison.json"
    try:
        _COMPARISON = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        import token_compare
        _COMPARISON = token_compare.simulate()
    return _COMPARISON


_CATALOG_CACHE: dict | None = None


@app.get("/api/catalog")
def catalog_api():
    """UI Catalogue: custom components + agent UI tools, each with a live-preview sample."""
    global _CATALOG_CACHE
    if _CATALOG_CACHE:
        return _CATALOG_CACHE
    # Replay two demo runs (the sightseeing plan through 'Build', and the vague-ask form) and keep each whole
    # surface; each tool's preview is the page it added, rendered from that surface.
    surfaces, tool_info = [], {}   # tool -> {"preview": {...}, "components": set}

    def run(st, text):
        st.new_run()
        for rnd in fallback.plan(st, text):
            for d in rnd:
                if d[0] != "tool":
                    continue
                before = {k: list(v) for k, v in st.pages.items()}
                out = ui_tools.execute(d[1], d[2], st)
                info = tool_info.setdefault(d[1], {"preview": None, "components": set()})
                info["components"] |= {c["component"] for m in out.a2ui if "updateComponents" in m
                                       for c in m["updateComponents"]["components"] if c["id"] not in ("pager", "root")}
                new = [p for p in st.pages.get(st.card, []) if p not in before.get(st.card, [])] if st.card else []
                if new and not info["preview"]:
                    info["preview"] = {"surface": st.card, "root": f"pg-{new[0]}"}
                msgs.extend(out.a2ui)

    msgs = []
    for i, text in enumerate((fallback_demo.ICEBREAKERS[1], fallback_demo.ICEBREAKERS[0])):
        st = ui_tools.ThreadState(prefix=f"preview{i}-")
        run(st, text)
        if st.search:  # pick the suggestions, like a user would, then plan
            sug = [it["id"] for m in msgs if "updateDataModel" in m and isinstance(m["updateDataModel"]["value"], dict)
                   for it in m["updateDataModel"]["value"].get("items", []) if it.get("badge") == "Suggested"]
            st.selection = {"flight": st.recommended["flight"], "stay": st.recommended["stay"], "places": sug}
            msgs.append(ui_tools.data(st.options_sid, "/selection", st.selection))
            run(st, json.dumps({"action": {"name": "plan_trip", "context": {
                "flight_id": st.recommended["flight"], "stay_id": st.recommended["stay"], "place_ids": sug}}}))
    surfaces.append({"surfaceId": "all", "messages": msgs})

    tools = []
    for t in ui_tools.TOOLS:
        fn, info = t["function"], tool_info.get(t["function"]["name"], {})
        tools.append({"name": fn["name"], "description": fn["description"], "parameters": fn["parameters"],
                      "compiles_to": sorted(info.get("components", [])), "preview": info.get("preview")})
    comps = []
    for c in catalog.describe():
        users = [name for name, info in tool_info.items() if c["name"] in info["components"] and info["preview"]]
        c["used_by"] = sorted(n for n, i in tool_info.items() if i["preview"]) if c["name"] == "PlanPager" else sorted(users)
        c["preview"] = tool_info[users[0]]["preview"] if users else None
        comps.append(c)
    _CATALOG_CACHE = {"catalogId": catalog.CATALOG_ID, "components": comps, "tools": tools, "surfaces": surfaces}
    return _CATALOG_CACHE


@app.post("/agent")
async def run(request: Request):
    body = await request.json()
    inp = RunAgentInput.model_validate(body)
    mode = ((inp.forwarded_props or {}).get("mode") or "fallback").lower()
    enc = EventEncoder(accept=request.headers.get("accept"))

    async def stream():
        async for ev in agent.run_agent(inp, mode):
            yield enc.encode(ev)

    return StreamingResponse(stream(), media_type=enc.get_content_type(),
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/reset")
async def reset(request: Request):
    tid = (await request.json()).get("threadId")
    agent.THREADS.pop(tid, None)
    return {"ok": True}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("PORT", "8000")))
