"""Agent runtime that speaks AG-UI.

Both modes go through the SAME pipeline, so the trace is identical in shape:

    decision (LLM or linear script)
      -> TOOL_CALL_START / TOOL_CALL_ARGS* / TOOL_CALL_END      (agent "calls a UI component")
      -> CUSTOM "a2ui.messages"                                 (compiled A2UI v0.9 messages)
      -> STATE_DELTA                                            (shared agent<->UI state, JSON Patch)
      -> TOOL_CALL_RESULT                                       (what the agent sees back)

Only the source of the decision differs: Live LLM (Azure OpenAI / OpenAI-compatible) or the
Linear Fallback planner in fallback.py.
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from typing import AsyncIterator

from ag_ui.core import (
    CustomEvent, RunErrorEvent, RunFinishedEvent, RunStartedEvent, StateDeltaEvent,
    StateSnapshotEvent, StepFinishedEvent, StepStartedEvent, TextMessageContentEvent,
    TextMessageEndEvent, TextMessageStartEvent, ToolCallArgsEvent, ToolCallEndEvent,
    ToolCallResultEvent, ToolCallStartEvent,
)

import fallback
import llm
import ui_tools
from ui_tools import ThreadState

THREADS: dict[str, ThreadState] = {}
MAX_ROUNDS = 4


def _uid(p):
    return f"{p}_{uuid.uuid4().hex[:8]}"


def _last_user_text(inp) -> str:
    for m in reversed(inp.messages):
        if m.role == "user":
            c = m.content
            if isinstance(c, list):  # multimodal parts
                c = " ".join(getattr(p, "text", "") for p in c)
            return c or ""
    return ""


class Run:
    """Shared emitter used by live and fallback modes."""

    def __init__(self, st: ThreadState):
        self.st = st
        self.prev_state = st.agui_state()

    def state_delta(self):
        cur = self.st.agui_state()
        ops = [{"op": "replace", "path": f"/{k}", "value": v} for k, v in cur.items() if self.prev_state.get(k) != v]
        self.prev_state = cur
        return StateDeltaEvent(delta=ops) if ops else None

    async def text(self, text: str, simulate=False) -> AsyncIterator:
        mid = _uid("msg")
        yield TextMessageStartEvent(messageId=mid, role="assistant")
        for chunk in (_chunks(text, 8) if simulate else [text]):
            yield TextMessageContentEvent(messageId=mid, delta=chunk)
            if simulate:
                await asyncio.sleep(0.012)
        yield TextMessageEndEvent(messageId=mid)

    async def finish_tool(self, call: dict, results: list) -> AsyncIterator:
        """Emit END, execute the tool, emit compiled A2UI + state + result."""
        yield ToolCallEndEvent(toolCallId=call["id"])
        try:
            args = json.loads(call["args"] or "{}")
            out = ui_tools.execute(call["name"], args, self.st)
        except json.JSONDecodeError as e:
            out = ui_tools.Outcome(f"error: arguments were not valid JSON ({e}); call again")
        # The pre-tool hook's data/planner calls (the LLM never sees their results), then the pages one at a time.
        for h_ in out.hooks:
            yield CustomEvent(name="hook.call", value={"toolCallId": call["id"], "ui_tool": call["name"], **h_})
        if out.steps:
            for i, (page, msgs) in enumerate(out.steps):
                if i:
                    await asyncio.sleep(0.12)   # progressive rendering: each page appears as it is ready
                yield CustomEvent(name="a2ui.messages", value={"toolCallId": call["id"], "tool": f"{call['name']} → {page}", "messages": msgs})
        elif out.a2ui:
            yield CustomEvent(name="a2ui.messages", value={"toolCallId": call["id"], "tool": call["name"], "messages": out.a2ui})
        if out.text_equivalent:
            yield CustomEvent(name="demo.text_equivalent", value=out.text_equivalent)
        if (d := self.state_delta()):
            yield d
        yield ToolCallResultEvent(messageId=_uid("tool"), toolCallId=call["id"], content=out.result, role="tool")
        results.append({"role": "tool", "tool_call_id": call["id"], "content": out.result})


def _chunks(s: str, n: int):
    """Split a string into ~n-char pieces, imitating token streaming."""
    step = max(1, n)
    return [s[i:i + step] for i in range(0, len(s), step)]


async def run_agent(inp, mode: str) -> AsyncIterator:
    st = THREADS.setdefault(inp.thread_id, ThreadState())
    # The user's picks live in the browser; AG-UI shared state carries them to the agent on each run.
    client = inp.state if isinstance(inp.state, dict) else {}
    if isinstance(client.get("selection"), dict):
        sel = client["selection"]
        st.selection = {k: v for k, v in {"flight": sel.get("flight"), "stay": sel.get("stay"),
                                          "places": sel.get("places")}.items() if v}
    st.new_run()          # each agent response renders into its own card
    run = Run(st)
    yield RunStartedEvent(threadId=inp.thread_id, runId=inp.run_id)
    yield StateSnapshotEvent(snapshot=run.prev_state)
    user = _last_user_text(inp)
    st.history.append({"role": "user", "content": user})
    try:
        gen = _live(run, st) if mode == "live" else _fallback(run, st, user)
        async for ev in gen:
            yield ev
        yield RunFinishedEvent(threadId=inp.thread_id, runId=inp.run_id)
    except Exception as e:  # surface provider errors to the UI instead of a dead stream
        yield RunErrorEvent(message=f"{type(e).__name__}: {e}", code="AGENT_ERROR")


# ---------------------------------------------------------------- live LLM
async def _live(run: Run, st: ThreadState) -> AsyncIterator:
    client, model = llm.make_client()
    for rnd in range(1, MAX_ROUNDS + 1):
        step = f"llm_round_{rnd}"
        yield StepStartedEvent(stepName=step)
        t0, ttft, usage = time.perf_counter(), None, None
        stream = await client.chat.completions.create(
            model=model, stream=True, stream_options={"include_usage": True},
            messages=[{"role": "system", "content": ui_tools.system_prompt()}, *st.history],
            tools=ui_tools.TOOLS, tool_choice="auto", parallel_tool_calls=True,
        )
        text_id, text_buf, calls, order, results = None, "", {}, [], []
        async for chunk in stream:
            if getattr(chunk, "usage", None):
                usage = chunk.usage
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta
            if ttft is None and (delta.content or delta.tool_calls):
                ttft = time.perf_counter() - t0
            if delta.content:
                if not text_id:
                    text_id = _uid("msg")
                    yield TextMessageStartEvent(messageId=text_id, role="assistant")
                text_buf += delta.content
                yield TextMessageContentEvent(messageId=text_id, delta=delta.content)
            for tc in delta.tool_calls or []:
                if tc.index not in calls:
                    if order:  # previous call's args are complete -> render it now (progressive UI)
                        async for ev in run.finish_tool(calls[order[-1]], results):
                            yield ev
                    calls[tc.index] = {"id": tc.id or _uid("call"), "name": tc.function.name, "args": ""}
                    order.append(tc.index)
                    yield ToolCallStartEvent(toolCallId=calls[tc.index]["id"], toolCallName=tc.function.name,
                                             parentMessageId=text_id)
                if tc.function and tc.function.arguments:
                    calls[tc.index]["args"] += tc.function.arguments
                    yield ToolCallArgsEvent(toolCallId=calls[tc.index]["id"], delta=tc.function.arguments)
        if text_id:
            yield TextMessageEndEvent(messageId=text_id)
        if order:
            async for ev in run.finish_tool(calls[order[-1]], results):
                yield ev
        yield CustomEvent(name="llm.usage", value={
            "round": rnd, "model": model, "latency_ms": round((time.perf_counter() - t0) * 1000),
            "ttft_ms": round((ttft or 0) * 1000),
            "prompt_tokens": getattr(usage, "prompt_tokens", None),
            "completion_tokens": getattr(usage, "completion_tokens", None)})
        assistant = {"role": "assistant", "content": text_buf or None}
        if order:
            assistant["tool_calls"] = [{"id": calls[i]["id"], "type": "function",
                                        "function": {"name": calls[i]["name"], "arguments": calls[i]["args"] or "{}"}}
                                       for i in order]
        st.history += [assistant, *results]
        yield StepFinishedEvent(stepName=step)
        names = {calls[i]["name"] for i in order}
        errored = any(r["content"].startswith("error") for r in results)
        # Stop when the turn ended in UI only: no extra round trip just to say "done".
        if not order or (names <= ui_tools.UI_TOOLS and not errored):
            return


# ---------------------------------------------------------------- linear fallback
async def _fallback(run: Run, st: ThreadState, user: str) -> AsyncIterator:
    rounds = fallback.plan(st, user)
    for rnd, decisions in enumerate(rounds, 1):
        step = f"fallback_round_{rnd}"
        yield StepStartedEvent(stepName=step)
        t0 = time.perf_counter()
        await asyncio.sleep(0.35)  # stand-in for model "thinking" latency
        text_buf, results, tool_calls = None, [], []
        for d in decisions:
            if d[0] == "text":
                text_buf = d[1]
                async for ev in run.text(d[1], simulate=True):
                    yield ev
                continue
            _, name, args = d
            call = {"id": _uid("call"), "name": name, "args": json.dumps(args, separators=(",", ":"))}
            tool_calls.append(call)
            yield ToolCallStartEvent(toolCallId=call["id"], toolCallName=name)
            for piece in _chunks(call["args"], 24):
                yield ToolCallArgsEvent(toolCallId=call["id"], delta=piece)
                await asyncio.sleep(0.012)
            async for ev in run.finish_tool(call, results):
                yield ev
        yield CustomEvent(name="llm.usage", value={
            "round": rnd, "model": "linear-fallback", "latency_ms": round((time.perf_counter() - t0) * 1000),
            "ttft_ms": 350, "prompt_tokens": 0, "completion_tokens": 0})
        msg = {"role": "assistant", "content": text_buf}
        if tool_calls:
            msg["tool_calls"] = [{"id": c["id"], "type": "function",
                                  "function": {"name": c["name"], "arguments": c["args"]}} for c in tool_calls]
        st.history += [msg, *results]   # same history format, so you can switch modes mid-conversation
        yield StepFinishedEvent(stepName=step)
