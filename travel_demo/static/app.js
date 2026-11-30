import { applyPatch, runAgent } from "./agui-client.js";
import { SurfaceStore } from "./a2ui-store.js";
import { h, MIcon, Surface, CUSTOM_COMPONENTS } from "./a2ui-react.js";

const React = window.React;
const M = window.MaterialUI;
const { useState, useEffect, useRef, useSyncExternalStore, useMemo } = React;
const {
  ThemeProvider, createTheme, CssBaseline, AppBar, Toolbar, Box, Stack, Typography, Button, ToggleButton, ToggleButtonGroup,
  Chip, Paper, TextField, IconButton, Tabs, Tab, Snackbar, Alert, AlertTitle, Dialog, DialogTitle, DialogContent, List,
  ListItemButton, ListItemText, ListSubheader, Card, CardActionArea, Skeleton, Tooltip, LinearProgress, CircularProgress,
} = M;

// ------------------------------------------------------------------ Brillio palette (from brillio.com CSS tokens)
const BR = { indigo: "#211747", indigo2: "#4D4676", green: "#2CC84D", violet: "#6840FF", canvas: "#F6F6F1", lavender: "#EAE6FA" };
const theme = createTheme({
  palette: {
    primary: { main: BR.indigo, contrastText: "#fff" }, secondary: { main: BR.green, contrastText: BR.indigo },
    info: { main: BR.violet }, success: { main: BR.green }, background: { default: BR.canvas, paper: "#fff" },
    text: { primary: BR.indigo, secondary: BR.indigo2 }, divider: "#E4E1EE",
  },
  typography: { fontFamily: "Outfit, 'Segoe UI', system-ui, sans-serif", button: { textTransform: "none", fontWeight: 600 } },
  shape: { borderRadius: 12 },
  components: { MuiButton: { styleOverrides: { root: { borderRadius: 999 } } }, MuiCard: { styleOverrides: { root: { borderRadius: 14 } } } },
});

const ICEBREAKERS = [
  { tag: "Vague ask → agent asks with a form", icon: "help_outline", prompt: "Plan a trip to Kyoto for me.",
    why: "No dates, origin, budget or purpose. The agent renders a short paged form (with a calendar) for exactly what's missing." },
  { tag: "Complete ask → no form needed", icon: "task_alt",
    prompt: "Plan a 5-night sightseeing trip to Kyoto from Bengaluru, departing March 12, for 2 adults on a mid-range budget. We're vegetarian.",
    why: "Everything is given, so it goes straight to the plan. Watch it recommend a split stay to cut travel time." },
  { tag: "Half the details → prefilled form", icon: "edit_note",
    prompt: "Plan a relaxing spa getaway to Kyoto for the two of us, flying from Bengaluru. We're vegetarian.",
    why: "The form arrives already filled with what the agent understood (origin, 2 travelers, resort & chill, vegetarian). You only add dates and budget." },
  { tag: "Relatives mentioned → one follow-up", icon: "diversity_3",
    prompt: "An easy-paced 6-night trip to Kyoto from BLR starting May 1 with my parents, 3 of us, budget trip. We'll also visit relatives there.",
    why: "It asks one follow-up (stay with them or a hotel nearby, and where), then plans around it." },
];
const LANES = { user: ["User", "#F59E0B"], agui: ["AG-UI", "#64748B"], llm: ["Agent", BR.violet], hook: ["Hook", "#0D9488"], a2ui: ["A2UI", "#DB2777"], render: ["Renderer", "#059669"], client: ["Client", "#D97706"] };
const PCOLOR = { read: "#0EA5E9", understand: BR.violet, act: BR.green };
const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 10)}`;
const compact = (v) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s.length > 220 ? s.slice(0, 220) + "…" : s; };
const ls = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };

// ------------------------------------------------------------------ app-wide mutable model (outside React for streaming speed)
const model = {
  feed: [], trace: [], metrics: {}, counts: { user: 0, agui: 0, llm: 0, hook: 0, a2ui: 0, render: 0 }, state: {}, compare: null,
  version: 0, listeners: new Set(), t0: 0, firstUi: null, turn: null, pulse: {}, notes: {}, composing: null, running: false,
};
const bump = () => { model.version++; model.listeners.forEach((f) => f()); };
let raf = 0;
const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; bump(); }); };
const subscribe = (f) => { model.listeners.add(f); return () => model.listeners.delete(f); };
const useModel = () => useSyncExternalStore(subscribe, () => model.version);

function trace(e) {
  const row = { id: model.trace.length, t: model.t0 ? Math.round(performance.now() - model.t0) : 0, ...e };
  model.trace.push(row);
  schedule();
  return row;
}
function count(stage) { model.counts[stage] = (model.counts[stage] || 0) + 1; model.pulse[stage] = model.version; }

const store = new SurfaceStore({
  onTrace(e) {
    if (e.lane === "render") {
      count("render");
      if (e.kind === "patch") model.metrics.patches = (model.metrics.patches || 0) + (e.count || 0);
      if ((e.kind === "mount" || e.kind === "patch" || e.kind === "rerender") && model.firstUi == null && model.t0) model.firstUi = Math.round(performance.now() - model.t0);
    }
    trace(e);
  },
  onSurface(sid) {
    // Each agent response gets its own card, placed in that response's message.
    const turn = ensureTurn();
    const sk = turn.items.findIndex((x) => x.kind === "skeleton");
    if (sk >= 0) turn.items[sk] = { kind: "surface", sid }; else turn.items.push({ kind: "surface", sid });
  },
});
// The options card holds the user's picks (/selection); it is sent back to the agent as AG-UI state.
const optionsCard = () => { const s = model.state?.options_surface; return s && store.surfaces.has(s) ? s : null; };
const CARD_TITLE = { form: ["Trip details", "edit_note"], options: ["Your options", "travel_explore"], plan: ["Your plan", "map"] };

/** What the user's tap means, in words: shown as their chat message. */
function describeAction(a) {
  const c = a.context || {};
  if (a.name === "submit_trip_details") {
    const bits = [c.origin && `from ${c.origin}`, c.start_date && c.end_date && `${c.start_date} → ${c.end_date}`,
      c.travelers && `${c.travelers} traveler${c.travelers > 1 ? "s" : ""}`, c.budget?.[0] && ({ budget: "budget-friendly", mid: "mid-range", luxury: "luxury" }[c.budget[0]] || c.budget[0]),
      c.purpose?.[0] && { resort: "resort & chill", tourism: "sightseeing", other: "easy-paced" }[c.purpose[0]],
      c.relatives?.[0] && (c.relatives[0] === "stay_with" ? "staying with relatives" : "hotel near relatives"),
      c.relatives_area?.[0] && `relatives in ${c.relatives_area[0]}`, c.notes && `notes: ${c.notes}`].filter(Boolean);
    return `Here are my trip details: ${bits.join(", ")}.`;
  }
  if (a.name === "plan_trip") {
    const m = store.surfaces.get(a.surfaceId)?.model || {};
    const f = (m.flights?.items || []).find((x) => x.id === c.flight_id);
    const s = (m.stays?.items || []).find((x) => x.id === c.stay_id);
    const places = Object.values(m.places || {}).flatMap((g) => g?.items || []).filter((p) => (c.place_ids || []).includes(p.id));
    return `Plan my trip with these selections: ${f?.title || c.flight_id}, ${s?.title || c.stay_id}` +
      (places.length ? `, and ${places.length} place${places.length > 1 ? "s" : ""} (${places.slice(0, 4).map((p) => p.name).join(", ")}${places.length > 4 ? "…" : ""}).` : ", no places picked yet.");
  }
  return `${a.name} ${JSON.stringify(c)}`;
}

function ensureTurn() {
  if (!model.turn) { model.turn = { type: "turn", items: [] }; model.feed.push(model.turn); }
  return model.turn;
}

// ------------------------------------------------------------------ agent run
const threadId = uid("thread");
const messages = [];

async function send(content, { mode, action }) {
  if (model.running) return;
  model.running = true;
  model.turn = null;   // every run is a new agent message
  // A tap that sends something to the agent becomes a user message in words, like a typed one.
  model.feed.push(action ? { type: "user", text: describeAction(action), action: action.name } : { type: "user", text: content });
  if (action?.name === "submit_trip_details") model.locked = new Set([...(model.locked || []), action.surfaceId]);
  messages.push({ id: uid("msg"), role: "user", content });
  model.t0 = performance.now();
  model.firstUi = null;
  model.metrics = { mode, events: 0, a2ui: 0, patches: 0, prompt: 0, completion: 0 };
  Object.keys(model.counts).forEach((k) => (model.counts[k] = 0));
  count("user");
  model.trace.push({ id: model.trace.length, head: true, mode, title: action ? `UI event · ${action.name}` : `User: “${content.slice(0, 80)}${content.length > 80 ? "…" : ""}”`, at: new Date().toLocaleTimeString() });
  if (action) trace({ lane: "user", ev: "user message (A2UI action)", title: `pressed ${action.sourceComponentId} → ${action.name}`, detail: compact(action.context), payload: action });
  bump();
  // The user's picks live in the browser's data model; send them as AG-UI shared state.
  const opt = optionsCard();
  const state = { ...model.state, selection: opt ? store.surfaces.get(opt).model.selection : undefined };
  try {
    await runAgent({ url: "/agent", threadId, runId: uid("run"), messages, state, forwardedProps: { mode }, onEvent });
  } catch (err) {
    onEvent({ type: "RUN_ERROR", message: String(err) });
  } finally {
    model.running = false;
    model.composing = null;
    model.feed.forEach((f) => f.items && (f.items = f.items.filter((x) => x.kind !== "skeleton")));
    model.metrics.total = Math.round(performance.now() - model.t0);
    bump();
  }
}

const rows = new Map();
function onEvent(ev) {
  model.metrics.events++;
  count("agui");
  switch (ev.type) {
    case "RUN_STARTED": trace({ lane: "agui", ev: ev.type, title: "run started", detail: `thread ${ev.threadId}`, payload: ev }); break;
    case "STATE_SNAPSHOT": model.state = ev.snapshot; trace({ lane: "agui", ev: ev.type, title: "shared state snapshot", payload: ev, dim: true }); break;
    case "STATE_DELTA": model.state = applyPatch(model.state, ev.delta); trace({ lane: "agui", ev: ev.type, title: `state delta · ${ev.delta.map((o) => o.path).join(", ")}`, detail: "JSON Patch", payload: ev, dim: true }); break;
    case "STEP_STARTED": case "STEP_FINISHED": trace({ lane: "agui", ev: ev.type, title: `${ev.type === "STEP_STARTED" ? "▶" : "■"} ${ev.stepName}`, payload: ev, dim: true }); break;
    case "TEXT_MESSAGE_START": {
      const item = { kind: "text", text: "" };
      ensureTurn().items.splice(0, 0, item);
      rows.set(ev.messageId, trace({ lane: "llm", ev: ev.type, title: "agent text message", detail: "", payload: ev, item }));
      break;
    }
    case "TEXT_MESSAGE_CONTENT": { const r = rows.get(ev.messageId); if (r) { r.item.text += ev.delta; r.detail = r.item.text; schedule(); } break; }
    case "TEXT_MESSAGE_END": break;
    case "TOOL_CALL_START": {
      count("llm");
      const ui = ev.toolCallName.startsWith("ui_");
      model.composing = ev.toolCallName;
      if (ui && ev.toolCallName !== "ui_adjust" &&!ensureTurn().items.some((x) => x.kind === "skeleton" || x.kind === "surface")) ensureTurn().items.push({ kind: "skeleton" });
      rows.set(ev.toolCallId, trace({ lane: "llm", ev: "TOOL_CALL_START → ARGS* → END", chunks: 0, args: "",
        title: `${ui ? "calls UI component" : "calls data tool"} · ${ev.toolCallName}()`, detail: "", payload: { start: ev, args: "" } }));
      break;
    }
    case "TOOL_CALL_ARGS": { const r = rows.get(ev.toolCallId); if (r) { r.args += ev.delta; r.chunks++; r.detail = r.args; r.payload.args = r.args; schedule(); } break; }
    case "TOOL_CALL_END": {
      const r = rows.get(ev.toolCallId);
      if (r) { try { r.payload.args = JSON.parse(r.args || "{}"); } catch { /* raw */ } r.ev = `TOOL_CALL_START → ARGS×${r.chunks} → END`; r.detail = compact(r.payload.args); }
      break;
    }
    case "TOOL_CALL_RESULT": trace({ lane: "agui", ev: ev.type, title: "tool result → back to agent", detail: ev.content.slice(0, 160), payload: ev, dim: true }); break;
    case "CUSTOM": onCustom(ev); break;
    case "RUN_FINISHED": trace({ lane: "agui", ev: ev.type, title: `run finished · ${Math.round(performance.now() - model.t0)} ms`, payload: ev }); break;
    case "RUN_ERROR":
      ensureTurn().items.unshift({ kind: "error", text: ev.message });
      trace({ lane: "agui", ev: ev.type, title: "run error", detail: ev.message, payload: ev });
      break;
    default: trace({ lane: "agui", ev: ev.type, title: ev.type, payload: ev, dim: true });
  }
  schedule();
}

function onCustom(ev) {
  if (ev.name === "a2ui.messages") {
    const { messages: msgs, toolCallId, tool } = ev.value;
    for (const m of msgs) {
      count("a2ui");
      model.metrics.a2ui++;
      const kind = Object.keys(m).find((k) => k !== "version");
      const b = m[kind];
      let detail = "";
      if (kind === "updateComponents") detail = `${b.components.length} components: ${[...new Set(b.components.map((c) => c.component))].join(", ")}`;
      if (kind === "updateDataModel") detail = `${b.path} = ${compact(b.value)}`;
      if (kind === "createSurface") detail = b.catalogId;
      trace({ lane: "a2ui", ev: "CUSTOM a2ui.messages", title: `${kind} · ${b.surfaceId}`, from: tool, detail, payload: m, sid: b.surfaceId });
    }
    store.processBatch(msgs, { toolCallId });
    const pg = msgs.find((m) => m.updateComponents)?.updateComponents.components.find((c) => c.id === "pager")?.pages?.slice(-1)[0];
    if (pg) model.pulse[pg.pillar] = Date.now();
  } else if (ev.name === "hook.call") {
    count("hook");
    const v = ev.value;
    trace({ lane: "hook", ev: "CUSTOM hook.call", title: `pre-tool hook → ${v.tool}()`, from: v.ui_tool,
      detail: `${compact(v.args)} ⇒ ${v.result}`, payload: v });
  } else if (ev.name === "llm.usage") {
    const u = ev.value;
    Object.assign(model.metrics, { model: u.model, prompt: model.metrics.prompt + (u.prompt_tokens || 0), completion: model.metrics.completion + (u.completion_tokens || 0) });
    if (u.round === 1) model.metrics.ttft = u.ttft_ms;
    trace({ lane: "llm", ev: "CUSTOM llm.usage", title: `model round ${u.round} · ${u.latency_ms} ms`, detail: `prompt ${u.prompt_tokens ?? "?"} tok · completion ${u.completion_tokens ?? "?"} tok · TTFT ${u.ttft_ms} ms`, payload: u, dim: true });
  } else if (ev.name === "demo.text_equivalent") model.compare = ev.value;
  else trace({ lane: "agui", ev: "CUSTOM", title: ev.name, payload: ev });
}

// ------------------------------------------------------------------ header
function Header({ mode, setMode, cfg, onCatalogue, traceOpen, setTraceOpen }) {
  useModel();
  const pill = (p, a, b) => {
    const lit = model.pulse[p] && Date.now() - model.pulse[p] < 1200;
    return h`<${Chip} key=${p} label=${h`<span><b>${a}</b> ${b}</span>`} sx=${{ color: lit ? BR.indigo : "#fff", bgcolor: lit ? PCOLOR[p] : "transparent",
      border: `1.5px solid ${PCOLOR[p]}`, transition: "all .4s", "& b": { color: lit ? BR.indigo : PCOLOR[p] } }} />`;
  };
  const liveOk = cfg?.configured;
  const btn = { color: "#fff", borderColor: "rgba(255,255,255,.35)", whiteSpace: "nowrap", height: 34 };
  // Inside the slide deck (iframe) this asks the deck to close the demo; on its own it opens the slides.
  const backToSlides = () => (window.top !== window ? window.parent.postMessage("close-demo", "*") : (location.href = "/present"));
  return h`<${AppBar} position="static" elevation=${0} sx=${{ bgcolor: BR.indigo }}>
    <${Toolbar} sx=${{ display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", columnGap: 2, minHeight: "60px !important", py: 0.75 }}>
      <${Stack} direction="row" spacing=${1.25} alignItems="center" sx=${{ minWidth: 0 }}>
        <${Box} sx=${{ width: 34, height: 34, flexShrink: 0, borderRadius: "10px", bgcolor: BR.green, display: "grid", placeItems: "center" }}><${MIcon} name="bolt" sx=${{ color: BR.indigo }} /></${Box}>
        <${Box} sx=${{ minWidth: 0 }}>
          <${Typography} variant="h6" fontWeight=${700} lineHeight=${1.1} noWrap>Agentic UI</${Typography}>
          <${Typography} variant="caption" sx=${{ opacity: 0.75, display: { xs: "none", xl: "block" } }} noWrap>Travel planning agent · A2UI v0.9 over AG-UI</${Typography}>
        </${Box}>
      </${Stack}>
      <${Stack} direction="row" spacing=${1} alignItems="center" justifyContent="center" sx=${{ minWidth: 0, display: { xs: "none", lg: "flex" } }}>
        ${pill("read", "Read", "Fast")}<${MIcon} name="arrow_forward" sx=${{ opacity: 0.5, fontSize: 18 }} />
        ${pill("understand", "Understand", "Fast")}<${MIcon} name="arrow_forward" sx=${{ opacity: 0.5, fontSize: 18 }} />
        ${pill("act", "Act", "Fast")}
      </${Stack}>
      <${Stack} direction="row" spacing=${1} alignItems="center" sx=${{ justifySelf: "end" }}>
        <${ToggleButtonGroup} exclusive size="small" value=${mode} onChange=${(_, m) => m && setMode(m)}
          sx=${{ height: 34, bgcolor: "rgba(255,255,255,.08)", "& .MuiToggleButton-root": { color: "rgba(255,255,255,.75)", border: 0, px: 1.5, whiteSpace: "nowrap" },
                 "& .Mui-selected": { bgcolor: `${BR.green} !important`, color: `${BR.indigo} !important`, fontWeight: 700 } }}>
          <${Tooltip} title=${liveOk ? `${cfg.provider === "azure" ? "Azure OpenAI" : "OpenAI-compatible"} · ${cfg.model}` : `Live off: add ${cfg?.missing?.join(", ") || "keys"} to GenUI_For_Agents/.env and restart`}>
            <span style=${{ display: "flex" }}><${ToggleButton} value="live" disabled=${!liveOk}><${MIcon} name="smart_toy" sx=${{ fontSize: 18, mr: 0.75 }} />Live LLM</${ToggleButton}></span>
          </${Tooltip}>
          <${ToggleButton} value="fallback"><${MIcon} name="linear_scale" sx=${{ fontSize: 18, mr: 0.75 }} />Linear Fallback</${ToggleButton}>
        </${ToggleButtonGroup}>
        <${Button} size="small" variant="outlined" startIcon=${h`<${MIcon} name="widgets" />`} onClick=${onCatalogue} sx=${btn}>UI Catalogue</${Button}>
        <${Button} size="small" variant="outlined" startIcon=${h`<${MIcon} name="timeline" />`} onClick=${() => setTraceOpen(!traceOpen)}
          sx=${{ ...btn, bgcolor: traceOpen ? "rgba(255,255,255,.15)" : "transparent" }}>Trace</${Button}>
        <${Button} size="small" variant="outlined" startIcon=${h`<${MIcon} name="slideshow" />`} onClick=${backToSlides} sx=${btn}>Back to slides</${Button}>
        <${Button} size="small" variant="contained" color="secondary" startIcon=${h`<${MIcon} name="add" />`} sx=${{ whiteSpace: "nowrap", height: 34 }}
          onClick=${async () => { await fetch("/api/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ threadId }) }); location.reload(); }}>New chat</${Button}>
      </${Stack}>
    </${Toolbar}>
  </${AppBar}>`;
}

// ------------------------------------------------------------------ chat
function Welcome({ onPick }) {
  return h`<${Box} sx=${{ maxWidth: 880, mx: "auto", my: "auto", py: 3, textAlign: "center" }}>
    <${Typography} variant="h3" fontWeight=${700} sx=${{ letterSpacing: "-.02em" }}>
      Agents think fast. <${Box} component="span" sx=${{ color: BR.violet }}>Can people act fast?</${Box}>
    </${Typography}>
    <${Typography} sx=${{ color: "text.secondary", maxWidth: 680, mx: "auto", mt: 1.5, mb: 3, fontSize: 17 }}>
      Agentic AI stalls at the hand-off: a text-only agent makes people read paragraphs, decode options and type replies.
      <b> Agentic UI</b> lets the agent hand over the right interface, so people <b>read fast</b>, <b>understand fast</b> and <b>act fast</b>.
    </${Typography}>
    <${Box} sx=${{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2, textAlign: "left" }}>
      ${ICEBREAKERS.map((ib, i) => h`<${Card} key=${i} variant="outlined" sx=${{ borderWidth: i < 2 ? 2 : 1, borderColor: i < 2 ? BR.violet : "divider" }}>
        <${CardActionArea} onClick=${() => onPick(ib.prompt)} sx=${{ p: 2, height: "100%" }}>
          <${Stack} direction="row" spacing=${1} alignItems="center" sx=${{ mb: 1 }}>
            <${MIcon} name=${ib.icon} sx=${{ color: BR.violet }} />
            <${Typography} variant="overline" fontWeight=${700} color="info.main" lineHeight=${1.4}>${ib.tag}</${Typography}>
          </${Stack}>
          <${Typography} fontWeight=${600}>“${ib.prompt}”</${Typography}>
          <${Typography} variant="body2" color="text.secondary" sx=${{ mt: 1 }}>${ib.why}</${Typography}>
        </${CardActionArea}>
      </${Card}>`)}
    </${Box}>
  </${Box}>`;
}

function TripCard({ sid, onAction, onBlocked, last }) {
  useModel();
  const kind = sid.replace(/^.*?(form|options|plan)-\d+$/, "$1");
  const [title, icon] = CARD_TITLE[kind] || ["Trip", "travel_explore"];
  const locked = model.locked?.has(sid);
  const active = model.running && last;
  return h`<${Paper} variant="outlined" data-sid=${sid} sx=${{ p: 2, borderRadius: 3, borderTop: `4px solid ${kind === "plan" ? BR.violet : BR.green}`, minWidth: 0,
      opacity: locked ? 0.7 : 1, transition: "opacity .3s" }}>
    <${Stack} direction="row" spacing=${1} alignItems="center" sx=${{ mb: 1, minHeight: 28 }}>
      <${MIcon} name=${icon} sx=${{ color: BR.violet }} />
      <${Typography} variant="subtitle2" fontWeight=${700}>${title}</${Typography}>
      <${Typography} variant="caption" sx=${{ fontFamily: "monospace", color: "text.secondary" }}>${sid}</${Typography}>
      <${Box} sx=${{ flex: 1 }} />
      ${locked && h`<${Chip} size="small" color="secondary" icon=${h`<${MIcon} name="check" />`} label="Sent" />`}
      ${active && h`<${Chip} size="small" icon=${h`<${CircularProgress} size=${12} />`} label=${model.composing ? `agent is composing ${model.composing}…` : "agent is thinking…"} />`}
    </${Stack}>
    <${Box} sx=${{ pointerEvents: locked ? "none" : "auto" }}>
      <${Surface} store=${store} sid=${sid} onAction=${onAction} onBlocked=${onBlocked} />
    </${Box}>
  </${Paper}>`;
}

function Feed({ onAction, onBlocked, onPick, mode }) {
  useModel();
  const scrolled = useRef(new Set());
  // Only a typed message scrolls the chat (to that message). Taps inside the card never move you.
  useEffect(() => {
    const last = model.feed.findLast?.((f) => f.type === "user");
    if (last && !scrolled.current.has(last)) {
      scrolled.current.add(last);
      document.querySelector(`[data-feed="${model.feed.indexOf(last)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
  if (!model.feed.length) return h`<${Welcome} onPick=${onPick} />`;
  return h`<${Stack} spacing=${2} sx=${{ minWidth: 0 }}>
    ${model.feed.map((f, i) => {
      if (f.type === "user") return h`<${Paper} key=${i} data-feed=${i} elevation=${0} sx=${{ alignSelf: "flex-end", maxWidth: "75%", bgcolor: BR.indigo, color: "#fff", px: 2, py: 1.25, borderRadius: "16px 16px 4px 16px", scrollMarginTop: 16 }}>
        ${f.action && h`<${Stack} direction="row" spacing=${0.5} alignItems="center" sx=${{ opacity: 0.7, fontSize: 11.5, mb: 0.25 }}><${MIcon} name="touch_app" sx=${{ fontSize: 14 }} /><span>sent from the UI · ${f.action}</span></${Stack}>`}
        ${f.text}</${Paper}>`;
      return h`<${Box} key=${i} sx=${{ display: "grid", gap: 2, gridTemplateColumns: "minmax(0, 1fr)", minWidth: 0 }}>
        ${f.items.map((it, j) => {
          if (it.kind === "text") return h`<${Paper} key=${j} variant="outlined" sx=${{ px: 2, py: 1.25, borderRadius: "16px 16px 16px 4px", maxWidth: "80%" }}>${it.text}</${Paper}>`;
          if (it.kind === "error") return h`<${Alert} key=${j} severity="error" action=${mode === "live" ? h`<${Button} color="inherit" size="small" onClick=${() => window.__setMode("fallback")}>Use Linear Fallback</${Button}>` : null}>${it.text}</${Alert}>`;
          if (it.kind === "skeleton") return h`<${Paper} key=${j} variant="outlined" sx=${{ p: 2, borderStyle: "dashed" }}>
            <${Typography} variant="caption" color="text.secondary">agent is composing the first page…</${Typography}>
            <${Skeleton} variant="rounded" height=${18} sx=${{ mt: 1 }} /><${Skeleton} variant="rounded" height=${18} width="70%" sx=${{ mt: 1 }} />
          </${Paper}>`;
          return h`<${TripCard} key=${it.sid} sid=${it.sid} last=${f === model.turn} onAction=${onAction} onBlocked=${onBlocked} />`;
        })}
      </${Box}>`;
    })}
    ${model.running && !model.turn?.items.length && h`<${LinearProgress} color="secondary" sx=${{ borderRadius: 2 }} />`}
  </${Stack}>`;
}

// ------------------------------------------------------------------ trace panel
function TracePanel({ cfg, onClose }) {
  useModel();
  const [tab, setTab] = useState(0);
  const [lane, setLane] = useState("all");
  const [open, setOpen] = useState(() => new Set());
  const logRef = useRef(null);
  const stick = useRef(true);
  useEffect(() => { const el = logRef.current; if (el && stick.current) el.scrollTop = el.scrollHeight; });
  const m = model.metrics;
  const cells = [
    ["Mode", m.mode === "live" ? "Live LLM" : m.mode ? "Fallback" : "—"], ["Model", m.model || "—"],
    ["First token", m.ttft != null ? `${m.ttft} ms` : "—"], ["First UI", model.firstUi != null ? `${model.firstUi} ms` : "—"],
    ["Run", m.total != null ? `${m.total} ms` : model.running ? "…" : "—"],
    ["Tokens in/out", m.mode === "live" ? `${m.prompt || 0} / ${m.completion || 0}` : "0 / 0"],
    ["AG-UI events", m.events ?? 0], ["A2UI msgs", m.a2ui ?? 0], ["In-place patches", m.patches ?? 0],
  ];
  const highlight = (r, on) => {
    if (!r.sid) return;
    const s = document.querySelector(`[data-sid="${r.sid}"]`);
    if (!s) return;
    const t = r.cids?.length ? r.cids.flatMap((c) => [...s.querySelectorAll(`[data-cid="${c}"]`)]) : [s];
    t.forEach((x) => x.classList.toggle("hl", on));
  };
  const toggle = (r) => { const n = new Set(open); n.has(r.id) ? n.delete(r.id) : n.add(r.id); setOpen(n); stick.current = false; };
  const filterChip = (key, label, col) => h`<${Chip} key=${key} size="small" label=${label} clickable onClick=${() => setLane(key)}
    variant=${lane === key ? "filled" : "outlined"} sx=${{ bgcolor: lane === key ? col : undefined, color: lane === key ? "#fff" : col, borderColor: col, fontWeight: 600 }} />`;
  return h`<${Paper} square elevation=${0} sx=${{ display: "flex", flexDirection: "column", minHeight: 0, height: "100%" }}>
    ${/* 9 metrics + the collapse button fill a 5×2 grid; the button takes the top-right cell */ ""}
    <${Box} sx=${{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: "1px", bgcolor: "divider", borderBottom: 1, borderColor: "divider" }}>
      ${[...cells.slice(0, 4), null, ...cells.slice(4)].map((cell) => cell
        ? h`<${Box} key=${cell[0]} sx=${{ bgcolor: "#fff", px: 1.25, py: 0.75, minWidth: 0 }}>
            <${Typography} noWrap title=${cell[0]} sx=${{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".05em", color: "text.secondary" }}>${cell[0]}</${Typography}>
            <${Typography} noWrap title=${String(cell[1])} sx=${{ fontSize: 13.5, fontWeight: 700 }}>${cell[1]}</${Typography}></${Box}>`
        : h`<${Box} key="collapse" sx=${{ bgcolor: "#fff", display: "grid", placeItems: "center" }}>
            <${Tooltip} title="Hide trace"><${IconButton} size="small" onClick=${onClose}><${MIcon} name="close_fullscreen" /></${IconButton}></${Tooltip}></${Box}>`)}
    </${Box}>
    <${Box} sx=${{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 0.75, p: 1.25, borderBottom: 1, borderColor: "divider" }}>
      ${[["user", "User / UI event"], ["agui", "AG-UI stream"], ["llm", "Agent calls UI tool"], ["hook", "Pre-tool hook (data)"], ["a2ui", "A2UI messages"], ["render", "Renderer → DOM"]].map(([k, l]) => h`
        <${Paper} key=${k + (model.pulse[k] || 0)} variant="outlined" className="pulse" sx=${{ textAlign: "center", py: 0.5, px: 0.5 }}>
          <${Typography} sx=${{ fontSize: 11, fontWeight: 600 }}>${l}</${Typography}>
          <${Typography} sx=${{ fontFamily: "monospace", fontWeight: 700, fontSize: 16, color: LANES[k][1] }}>${model.counts[k] || 0}</${Typography}>
        </${Paper}>`)}
    </${Box}>
    <${Tabs} value=${tab} onChange=${(_, v) => setTab(v)} variant="scrollable" sx=${{ minHeight: 40, borderBottom: 1, borderColor: "divider", "& .MuiTab-root": { minHeight: 40 } }}
      TabIndicatorProps=${{ style: { background: BR.green, height: 3 } }}>
      <${Tab} label="Live trace" /><${Tab} label="Token usage" /><${Tab} label="Text vs UI" /><${Tab} label="Shared state" />
    </${Tabs}>
    ${tab === 0 && h`<${Box} sx=${{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <${Stack} direction="row" spacing=${0.75} sx=${{ p: 1 }} useFlexGap flexWrap="wrap" alignItems="center">
        ${filterChip("all", "All", BR.indigo)}
        ${Object.entries(LANES).map(([k, [l, col]]) => filterChip(k, l, col))}
        <${Box} sx=${{ flex: 1 }} />
        ${open.size > 0 && h`<${Button} size="small" onClick=${() => setOpen(new Set())}>Collapse all</${Button}>`}
      </${Stack}>
      <${Box} ref=${logRef} onScroll=${(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}
        sx=${{ flex: 1, overflowY: "auto", px: 0.75, pb: 2, fontSize: 12 }}>
        ${model.trace.map((r) => r.head
          ? h`<${Box} key=${r.id} sx=${{ position: "sticky", top: 0, bgcolor: "#fff", zIndex: 1, py: 0.75, px: 0.75, mt: 0.5, borderBottom: 1, borderColor: "divider" }}>
              <${Typography} sx=${{ fontSize: 10.5, color: "text.secondary" }}>${r.at} · ${r.mode === "live" ? "Live LLM" : "Linear Fallback"}</${Typography}>
              <${Typography} sx=${{ fontSize: 12.5, fontWeight: 700 }}>${r.title}</${Typography}></${Box}>`
          : (lane === "all" || lane === r.lane) && h`<${Box} key=${r.id}
              sx=${{ borderLeft: `3px solid ${LANES[r.lane][1]}`, borderRadius: 1.5, my: "1px",
                     bgcolor: open.has(r.id) ? "#F7F6FB" : r.kind === "blocked" ? "rgba(237,108,2,.08)" : undefined }}>
              <${Box} className="trow" onClick=${() => toggle(r)} onMouseEnter=${() => highlight(r, true)} onMouseLeave=${() => highlight(r, false)}
                sx=${{ display: "grid", gridTemplateColumns: "16px 48px 64px 1fr", columnGap: 0.75, py: 0.6, px: 0.75, cursor: "pointer",
                       opacity: r.dim && !open.has(r.id) ? 0.6 : 1, "&:hover": { bgcolor: "#F3F1FA" } }}>
                <${MIcon} name=${open.has(r.id) ? "expand_more" : "chevron_right"} sx=${{ fontSize: 16, color: "text.secondary", gridRow: "span 3" }} />
                <${Box} sx=${{ fontFamily: "monospace", fontSize: 11, color: "text.secondary", gridRow: "span 3" }}>+${r.t}</${Box}>
                <${Box} sx=${{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: LANES[r.lane][1], gridRow: "span 3" }}>${LANES[r.lane][0]}</${Box}>
                ${r.ev && h`<${Box} sx=${{ fontFamily: "monospace", fontSize: 10, color: "text.secondary" }}>${r.ev}</${Box}>`}
                <${Box} sx=${{ fontWeight: 600 }}>${r.title}${r.from && h`<span style=${{ fontWeight: 400, color: BR.indigo2 }}> ← ${r.from}</span>`}</${Box}>
                ${r.detail && !open.has(r.id) && h`<${Box} sx=${{ fontFamily: "monospace", fontSize: 11, color: "text.secondary", wordBreak: "break-all" }}>${compact(r.detail)}</${Box}>`}
              </${Box}>
              ${open.has(r.id) && h`<${Box} component="pre" className="json-open"
                  sx=${{ m: 0, mx: 1, mb: 1, p: 1.25, fontSize: 11.5, bgcolor: "#fff", border: 1, borderColor: "divider", borderRadius: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                ${JSON.stringify(r.payload ?? r, (k, v) => (k === "item" ? undefined : v), 2)}</${Box}>`}
            </${Box}>`)}
        ${!model.trace.length && h`<${Typography} variant="body2" color="text.secondary" sx=${{ p: 2 }}>Run an icebreaker. Every event appears here; click a row to open its JSON, click again to close it.</${Typography}>`}
      </${Box}>
    </${Box}>`}
    ${tab === 1 && h`<${PromptBudget} cfg=${cfg} />`}
    ${tab === 2 && h`<${Compare} />`}
    ${tab === 3 && h`<${Box} component="pre" sx=${{ m: 0, p: 1.5, overflow: "auto", flex: 1, fontSize: 12 }}>${JSON.stringify(model.state, null, 2)}</${Box}>`}
  </${Paper}>`;
}

function PromptBudget({ cfg }) {
  useModel();
  if (!cfg) return null;
  const c = cfg.comparison;
  const T = c.text, U = c.ui;
  const pct = (a, b) => Math.round((1 - a / b) * 100);
  const usd = (n, d = 4) => `$${n.toFixed(d)}`;
  const IN = [["system prompt", "#211747"], ["tool descriptions", BR.violet], ["user messages", "#F59E0B"], ["tool results", "#0EA5E9"], ["earlier replies & tool calls", "#94A3B8"]];
  const OUT = [["text", "#F43F5E"], ["tool-call arguments", BR.green]];
  const bars = (title, sub, rows, badge, legend) => {
    const max = Math.max(...rows.map((r) => r.total));
    return h`<${Paper} variant="outlined" sx=${{ p: 1.5, mb: 1.5 }}>
      <${Stack} direction="row" alignItems="center" spacing=${1}>
        <${Typography} variant="subtitle2" fontWeight=${700} sx=${{ flex: 1 }}>${title}</${Typography}>
        ${badge && h`<${Chip} size="small" label=${badge} sx=${{ fontWeight: 700, bgcolor: "rgba(44,200,77,.18)" }} />`}
      </${Stack}>
      <${Typography} variant="caption" color="text.secondary" sx=${{ display: "block", mb: 1 }}>${sub}</${Typography}>
      ${rows.map((r) => h`<${Box} key=${r.label} sx=${{ mb: 0.75 }}>
        <${Stack} direction="row" justifyContent="space-between"><${Typography} variant="body2">${r.label}</${Typography}>
          <${Typography} variant="body2" fontWeight=${700}>${r.shown ?? r.total.toLocaleString()}</${Typography}></${Stack}>
        <${Box} sx=${{ height: 14, borderRadius: 1, bgcolor: "#F1EFF8", display: "flex", overflow: "hidden" }}>
          ${r.parts.map(([v, cc], i) => h`<${Box} key=${i} title=${v.toLocaleString()} sx=${{ height: "100%", bgcolor: cc, width: `${(v / max) * 100}%`, transition: "width .6s" }} />`)}
        </${Box}></${Box}>`)}
      ${legend && h`<${Stack} direction="row" spacing=${1.5} useFlexGap flexWrap="wrap" sx=${{ mt: 0.5 }}>
        ${legend.map(([l, cc]) => h`<${Typography} key=${l} variant="caption"><b style=${{ color: cc }}>■</b> ${l}</${Typography}>`)}</${Stack}>`}
    </${Paper}>`;
  };
  const row = (label, x, keys, src) => ({ label, total: keys.reduce((s, [k]) => s + x[src][k], 0), parts: keys.map(([k, cc]) => [x[src][k], cc]) });
  // one call's prompt, labelled with its two parts so it reconciles with the input bar (which repeats it on every call)
  const perCall = (label, x) => ({ label, total: x.system_prompt + x.tool_descriptions,
    shown: `${(x.system_prompt + x.tool_descriptions).toLocaleString()} tokens = ${x.system_prompt.toLocaleString()} system prompt + ${x.tool_descriptions.toLocaleString()} for ${x.tool_names?.length ?? ""} tools`,
    parts: [[x.system_prompt, "#211747"], [x.tool_descriptions, BR.violet]] });
  const inRow = (label, x) => ({ ...row(label, x, IN, "breakdown"), shown: `${x.input.toLocaleString()} over ${x.calls.length} calls` });
  const costRow = (label, x) => ({ label, total: x.cost_usd, shown: `${usd(x.cost_usd)} / plan · $${x.cost_per_10k_usd.toLocaleString()} / 10k plans`,
    parts: [[x.cost_in_usd, "#0EA5E9"], [x.cost_out_usd, "#F43F5E"]] });
  const roi = [
    ["savings", `≈ ${pct(U.cost_usd, T.cost_usd)}% lower token cost per plan`, `${usd(U.cost_usd)} vs ${usd(T.cost_usd)} at $${c.pricing.input_per_m.toFixed(2)}/M input and $${c.pricing.output_per_m.toFixed(2)}/M output.`],
    ["block", "Data never passes through the model", `A pre-tool hook fetches flights, stays and places and hands them straight to the UI. Even optimised to read them only once, the text agent reads ${T.breakdown["tool results"].toLocaleString()} tokens of raw tool results; the Agentic UI reads one-line summaries.`],
    ["compress", `${pct(U.output, T.output)}% fewer output tokens`, "The model writes intent and parameters; the UI renders names, prices and details. The text agent types every option, then re-reads its own long reply on the next call."],
    ["route", "Predictable pipeline", "Every turn is one schema-checked UI tool call, so the same input gives the same UI, ready to validate and trace."],
    ["filter_alt", "Less junk in, junk out", "The UI won't send a request without the required details (a calendar for dates, chips for budget and purpose, client-side checks), so the agent never plans from vague or missing input."],
    ["checklist", "UI components as an orchestration checklist", "Each UI tool maps to a stage of the workflow (requirements → options → plan). When a value is missing, the orchestrator (LangGraph or similar) routes straight to the clarifying component instead of letting the model guess."],
  ];
  const live = model.metrics.mode === "live" && model.metrics.prompt ? model.metrics : null;
  return h`<${Box} sx=${{ p: 2, overflow: "auto", flex: 1 }}>
    <${Typography} variant="h6" fontWeight=${700}>Token usage: one full trip plan</${Typography}>
    <${Typography} variant="body2" color="text.secondary" sx=${{ mb: 1.5 }}>
      Same trip, simulated call by call and counted with a ${c.method}. Text-only: ${T.calls.length} calls with data tools; it fetches the data once
      your details are in, reads it once (raw results are then pruned from later calls) and types the answer. Agentic UI: ${U.calls.length} calls with
      UI tools only; a pre-tool hook fetches the data and renders it.</${Typography}>
    ${bars("Prompt per model call (tokens)", `System prompt + tool descriptions, sent with every call. Both agents have 4 tools — text: ${(T.tool_names || []).join(", ")}; Agentic UI: ${(U.tool_names || []).join(", ")}.`,
           [perCall("Text-only agent", T), perCall("Agentic UI", U)], null, IN.slice(0, 2))}
    ${bars(`Input tokens, whole plan · billed $${c.pricing.input_per_m.toFixed(2)}/M`,
           `The prompt above is re-sent on every call (text ${T.calls.length}× = ${T.breakdown["system prompt"].toLocaleString()} + ${T.breakdown["tool descriptions"].toLocaleString()}; Agentic UI ${U.calls.length}× = ${U.breakdown["system prompt"].toLocaleString()} + ${U.breakdown["tool descriptions"].toLocaleString()}), plus messages, tool results and earlier turns`,
           [inRow("Text-only agent", T), inRow("Agentic UI", U)], `−${pct(U.input, T.input)}%`, IN)}
    ${bars(`Output tokens · billed $${c.pricing.output_per_m.toFixed(2)}/M`, "What the model writes: markdown text vs tool-call arguments",
           [row("Text-only agent", T, OUT, "output_breakdown"), row("Agentic UI", U, OUT, "output_breakdown")], `−${pct(U.output, T.output)}%`, OUT)}
    ${bars("Token cost", "Input cost + output cost", [costRow("Text-only agent", T), costRow("Agentic UI", U)], `−${pct(U.cost_usd, T.cost_usd)}%`,
           [["input cost", "#0EA5E9"], ["output cost", "#F43F5E"]])}
    <${Paper} elevation=${0} sx=${{ p: 1.75, my: 1.5, borderRadius: 2.5, bgcolor: "rgba(44,200,77,.1)", border: "1.5px solid rgba(44,200,77,.45)" }}>
      <${Stack} direction="row" spacing=${1.25} alignItems="center" sx=${{ mb: 1 }}>
        <${Box} sx=${{ width: 40, height: 40, borderRadius: "12px", bgcolor: BR.green, display: "grid", placeItems: "center", flexShrink: 0 }}>
          <${MIcon} name="balance" sx=${{ color: BR.indigo }} /></${Box}>
        <${Box}>
          <${Typography} variant="overline" sx=${{ color: "#1a7a30", fontWeight: 800, lineHeight: 1.2 }}>Return on investment</${Typography}>
          <${Typography} fontWeight=${700}>A UI-tool prompt of ${(U.system_prompt + U.tool_descriptions).toLocaleString()} tokens per call buys:</${Typography}>
        </${Box}>
      </${Stack}>
      ${roi.map(([icon, head, body]) => h`<${Stack} key=${head} direction="row" spacing=${1.25} sx=${{ py: 0.75, borderTop: "1px dashed rgba(44,200,77,.35)" }}>
        <${MIcon} name=${icon} sx=${{ color: "#1a7a30", mt: "2px" }} />
        <${Box}><${Typography} variant="body2" fontWeight=${700}>${head}</${Typography}>
          <${Typography} variant="body2" color="text.secondary">${body}</${Typography}></${Box}>
      </${Stack}>`)}
    </${Paper}>
    <${Box} component="table" sx=${{ width: "100%", borderCollapse: "collapse", fontSize: 13, "& td, & th": { borderBottom: "1px solid #E4E1EE", py: 0.6, px: 0.5, textAlign: "right" }, "& td:first-of-type, & th:first-of-type": { textAlign: "left" } }}>
      <thead><tr><th>One full plan</th><th>Text-only</th><th>Agentic UI</th></tr></thead>
      <tbody>
        <tr><td>Model calls</td><td>${T.calls.length}</td><td>${U.calls.length}</td></tr>
        ${IN.map(([k]) => h`<tr key=${k}><td>Input · ${k}${k === "system prompt" || k === "tool descriptions" ? " (× calls)" : ""}</td><td>${T.breakdown[k].toLocaleString()}</td><td>${U.breakdown[k].toLocaleString()}</td></tr>`)}
        <tr style=${{ fontWeight: 700 }}><td>Input tokens</td><td>${T.input.toLocaleString()}</td><td>${U.input.toLocaleString()}</td></tr>
        ${OUT.map(([k]) => h`<tr key=${k}><td>Output · ${k}</td><td>${T.output_breakdown[k].toLocaleString()}</td><td>${U.output_breakdown[k].toLocaleString()}</td></tr>`)}
        <tr style=${{ fontWeight: 700 }}><td>Output tokens</td><td>${T.output.toLocaleString()}</td><td>${U.output.toLocaleString()}</td></tr>
        <tr><td>Input cost ($${c.pricing.input_per_m.toFixed(2)}/M)</td><td>${usd(T.cost_in_usd)}</td><td>${usd(U.cost_in_usd)}</td></tr>
        <tr><td>Output cost ($${c.pricing.output_per_m.toFixed(2)}/M)</td><td>${usd(T.cost_out_usd)}</td><td>${usd(U.cost_out_usd)}</td></tr>
        <tr style=${{ fontWeight: 800 }}><td>Cost per plan</td><td>${usd(T.cost_usd)}</td><td>${usd(U.cost_usd)}</td></tr>
        <tr style=${{ fontWeight: 800 }}><td>Cost per 10,000 plans</td><td>$${T.cost_per_10k_usd.toLocaleString()}</td><td>$${U.cost_per_10k_usd.toLocaleString()}</td></tr>
      </tbody>
    </${Box}>
    <${Typography} variant="caption" color="text.secondary" sx=${{ display: "block", mt: 1 }}>
      Planning runs in code inside the hook (planner.py), which is why the model never needs the data. Reasoning tokens are excluded
      (model-dependent). Raw numbers: travel_demo/token_comparison.json · re-run with python travel_demo/token_compare.py.</${Typography}>
    ${live && h`<${Typography} variant="body2" sx=${{ mt: 1 }}>Last live run (exact, from the provider): ${live.prompt.toLocaleString()} in / ${live.completion.toLocaleString()} out.</${Typography}>`}
  </${Box}>`;
}

function Compare() {
  useModel();
  const t = model.compare;
  if (!t) return h`<${Typography} sx=${{ p: 2 }} color="text.secondary">Make a plan (Estimate page → Plan my trip) to compare it against a text-only reply.</${Typography}>`;
  const pages = [...store.surfaces.values()].reduce((n, s) => n + (s.components.get("pager")?.pages || []).length, 0);
  return h`<${Box} sx=${{ p: 2, overflow: "auto", flex: 1 }}>
    <${Box} sx=${{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5, mb: 2 }}>
      <${Paper} variant="outlined" sx=${{ p: 1.5, bgcolor: "rgba(244,63,94,.06)" }}>
        <${Typography} fontWeight=${700}>Text-only agent</${Typography}>
        <${Typography} variant="h5" fontWeight=${800}>${t.words} words</${Typography}>
        <${Typography} variant="caption" color="text.secondary">≈ ${Math.round(t.read_seconds / 6) / 10} min just to read · then type numbers back</${Typography}>
      </${Paper}>
      <${Paper} variant="outlined" sx=${{ p: 1.5, bgcolor: "rgba(44,200,77,.08)" }}>
        <${Typography} fontWeight=${700}>Agentic UI</${Typography}>
        <${Typography} variant="h5" fontWeight=${800}>${pages} pages, ${store.surfaces.size} cards</${Typography}>
        <${Typography} variant="caption" color="text.secondary">tap to pick · live estimate · one call to build</${Typography}>
      </${Paper}>
    </${Box}>
    <${Typography} variant="caption" color="text.secondary">The same answer as plain text:</${Typography}>
    <${Box} component="pre" sx=${{ whiteSpace: "pre-wrap", bgcolor: BR.canvas, p: 1.5, borderRadius: 2, fontSize: 12 }}>${t.text}</${Box}>
  </${Box}>`;
}

// ------------------------------------------------------------------ UI Catalogue
function Catalogue({ open, onClose }) {
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(null);
  const previewStore = useMemo(() => new SurfaceStore(), []);
  useEffect(() => {
    if (open && !data) fetch("/api/catalog").then((r) => r.json()).then((d) => {
      d.surfaces.forEach((s) => previewStore.processBatch(s.messages, {}));
      setData(d); setSel({ type: "component", item: d.components[0] });
    });
  }, [open]);
  const item = sel?.item;
  const pv = item?.preview;
  return h`<${Dialog} open=${open} onClose=${onClose} fullWidth maxWidth="xl" PaperProps=${{ sx: { height: "90vh", bgcolor: BR.canvas } }}>
    <${DialogTitle} sx=${{ bgcolor: BR.indigo, color: "#fff", display: "flex", alignItems: "center", gap: 1 }}>
      <${MIcon} name="widgets" sx=${{ color: BR.green }} /> UI Catalogue
      <${Typography} variant="caption" sx=${{ ml: 1, opacity: 0.75 }}>${data?.catalogId}</${Typography}>
      <${IconButton} onClick=${onClose} sx=${{ ml: "auto", color: "#fff" }}><${MIcon} name="close" /></${IconButton}>
    </${DialogTitle}>
    <${DialogContent} sx=${{ p: 0, display: "grid", gridTemplateColumns: "300px 1fr", minHeight: 0 }}>
      <${Box} sx=${{ borderRight: 1, borderColor: "divider", overflowY: "auto", bgcolor: "#fff" }}>
        <${List} dense>
          <${ListSubheader} sx=${{ fontWeight: 700, color: BR.violet }}>Custom A2UI components (${data?.components.length ?? 0})</${ListSubheader}>
          ${data?.components.map((c) => h`<${ListItemButton} key=${c.name} selected=${item === c} onClick=${() => setSel({ type: "component", item: c })}>
            <${ListItemText} primary=${c.name} secondary=${c.description.split(". ")[0]} secondaryTypographyProps=${{ noWrap: true }} /></${ListItemButton}>`)}
          <${ListSubheader} sx=${{ fontWeight: 700, color: BR.violet }}>Agent tools: what the LLM can call (${data?.tools.length ?? 0})</${ListSubheader}>
          ${data?.tools.map((t) => h`<${ListItemButton} key=${t.name} selected=${item === t} onClick=${() => setSel({ type: "tool", item: t })}>
            <${ListItemText} primary=${h`<code>${t.name}()</code>`} secondary=${t.description} secondaryTypographyProps=${{ noWrap: true }} /></${ListItemButton}>`)}
        </${List}>
      </${Box}>
      <${Box} sx=${{ overflowY: "auto", p: 3 }}>
        ${item && h`<${Stack} spacing=${2}>
          <${Stack} direction="row" spacing=${1} alignItems="center">
            <${Typography} variant="h5" fontWeight=${700}>${sel.type === "tool" ? h`<code>${item.name}()</code>` : item.name}</${Typography}>
            <${Chip} size="small" label=${sel.type === "tool" ? "Agent tool" : "Custom component"} color=${sel.type === "tool" ? "info" : "secondary"} />
            ${sel.type === "component" && item.checks && h`<${Chip} size="small" variant="outlined" label="supports client-side checks" />`}
          </${Stack}>
          <${Paper} variant="outlined" sx=${{ p: 2 }}>
            <${Typography} variant="overline" color="text.secondary">${sel.type === "tool" ? "Description the LLM sees (when to call it)" : "Catalog description"}</${Typography}>
            <${Typography} sx=${{ fontSize: 16 }}>${item.description}</${Typography}>
          </${Paper}>
          <${Box} sx=${{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
            <${Paper} variant="outlined" sx=${{ p: 2 }}>
              <${Typography} variant="overline" color="text.secondary">${sel.type === "tool" ? "Parameters" : "Properties"}</${Typography}>
              ${sel.type === "tool"
                ? h`<${Box} component="pre" sx=${{ m: 0, fontSize: 12, whiteSpace: "pre-wrap" }}>${JSON.stringify(item.parameters.properties, null, 2)}</${Box}>`
                : h`<${Stack} direction="row" spacing=${0.75} useFlexGap flexWrap="wrap">${item.props.map((p) => h`<${Chip} key=${p} size="small" label=${p} variant=${item.required.includes(p) ? "filled" : "outlined"} />`)}</${Stack}>`}
            </${Paper}>
            <${Paper} variant="outlined" sx=${{ p: 2 }}>
              <${Typography} variant="overline" color="text.secondary">${sel.type === "tool" ? "Compiles to A2UI components" : "Rendered by agent tools"}</${Typography}>
              <${Stack} direction="row" spacing=${0.75} useFlexGap flexWrap="wrap">
                ${(sel.type === "tool" ? item.compiles_to : item.used_by).map((x) => h`<${Chip} key=${x} size="small" label=${x} color=${CUSTOM_COMPONENTS.includes(x) ? "secondary" : "default"} />`)}
              </${Stack}>
            </${Paper}>
          </${Box}>
          <${Box}>
            <${Typography} variant="overline" color="text.secondary">Live preview${pv ? ` · page “${pv.root.replace("pg-", "")}” as rendered in the demo` : ""}</${Typography}>
            ${pv ? h`<${Paper} variant="outlined" sx=${{ p: 2 }}><${Surface} key=${pv.surface + pv.root} store=${previewStore} sid=${pv.surface} rootId=${pv.root} preview=${true} /></${Paper}>`
                 : h`<${Typography} color="text.secondary">No page of its own: this ${sel.type === "tool" ? "tool fetches data or changes picks in place" : "component is the page container itself"}.</${Typography}>`}
          </${Box}>
        </${Stack}>`}
      </${Box}>
    </${DialogContent}>
  </${Dialog}>`;
}

// ------------------------------------------------------------------ App
function App() {
  const [mode, setModeState] = useState(() => ls.get("mode", "fallback"));
  const [cfg, setCfg] = useState(null);
  const [cat, setCat] = useState(false);
  const [blocked, setBlocked] = useState(null);
  const [input, setInput] = useState("");
  const [traceOpen, setTraceOpenS] = useState(() => ls.get("traceOpen", true));
  const [traceW, setTraceW] = useState(() => ls.get("traceW", 460));
  useModel();
  const setMode = (m) => { setModeState(m); ls.set("mode", m); };
  const setTraceOpen = (v) => { setTraceOpenS(v); ls.set("traceOpen", v); };
  window.__setMode = setMode;
  useEffect(() => { fetch("/api/config").then((r) => r.json()).then((c) => { setCfg(c); if (!c.configured) setMode("fallback"); }).catch(() => {}); }, []);
  const go = (text) => { if (!text.trim() || model.running) return; send(text, { mode }); };
  const onAction = (msg) => { if (!model.running) send(JSON.stringify(msg), { mode, action: msg.action }); };
  const onBlocked = (msgs) => setBlocked({ msgs, at: Date.now() });

  const drag = (e) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = traceW;
    const move = (ev) => setTraceW(Math.min(Math.max(320, w0 + (x0 - ev.clientX)), window.innerWidth * 0.7));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.style.cursor = ""; setTraceW((w) => { ls.set("traceW", w); return w; }); };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return h`<${ThemeProvider} theme=${theme}><${CssBaseline} />
    <${Box} sx=${{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <${Header} mode=${mode} setMode=${setMode} cfg=${cfg} onCatalogue=${() => setCat(true)} traceOpen=${traceOpen} setTraceOpen=${setTraceOpen} />
      <${Box} sx=${{ flex: 1, minHeight: 0, display: "flex" }}>
        <${Box} sx=${{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
          <${Box} sx=${{ flex: 1, overflowY: "auto", p: 3, display: "flex", flexDirection: "column" }}>
            <${Feed} onAction=${onAction} onBlocked=${onBlocked} onPick=${go} mode=${mode} />
          </${Box}>
          <${Paper} square elevation=${0} component="form" onSubmit=${(e) => { e.preventDefault(); go(input); setInput(""); }}
            sx=${{ display: "flex", gap: 1, p: 2, borderTop: 1, borderColor: "divider" }}>
            <${TextField} fullWidth size="small" placeholder="Ask the travel agent…" value=${input} onChange=${(e) => setInput(e.target.value)} />
            <${Button} type="submit" variant="contained" color="secondary" endIcon=${h`<${MIcon} name="send" />`} disabled=${model.running}>Send</${Button}>
          </${Paper}>
        </${Box}>
        ${traceOpen && h`<${Box} className="resizer" onPointerDown=${drag} title="Drag to resize the trace" />`}
        ${traceOpen && h`<${Box} sx=${{ width: traceW, flexShrink: 0, minHeight: 0 }}><${TracePanel} cfg=${cfg} onClose=${() => setTraceOpen(false)} /></${Box}>`}
      </${Box}>
    </${Box}>
    <${Snackbar} open=${!!blocked} autoHideDuration=${7000} onClose=${() => setBlocked(null)} anchorOrigin=${{ vertical: "top", horizontal: "center" }} key=${blocked?.at}>
      <${Alert} severity="warning" variant="filled" onClose=${() => setBlocked(null)} sx=${{ minWidth: 420, boxShadow: 6 }} iconMapping=${{ warning: h`<${MIcon} name="rule" />` }}>
        <${AlertTitle} sx=${{ fontWeight: 700 }}>A few things still need your input</${AlertTitle}>
        ${blocked?.msgs.map((m, i) => h`<div key=${i}>• ${m}</div>`)}
        <${Typography} variant="caption" sx=${{ display: "block", mt: 0.75, opacity: 0.9 }}>Fill these in to continue. Checked in your browser; nothing was sent to the agent.</${Typography}>
      </${Alert}>
    </${Snackbar}>
    <${Catalogue} open=${cat} onClose=${() => setCat(false)} />
  </${ThemeProvider}>`;
}

window.ReactDOM.createRoot(document.getElementById("root")).render(h`<${App} />`);
