// React + MUI renderer for the Agentic UI travel catalog (A2UI v0.9 basic catalog + custom components).
// No build step: React/MUI come from vendored UMD bundles, JSX is replaced by htm tagged templates.
import { absPath, isBinding } from "./a2ui-store.js";

const React = window.React;
const M = window.MaterialUI;
export const h = window.htm.bind(React.createElement);
const { useState, useEffect, useRef, useSyncExternalStore, useContext, createContext } = React;
const {
  Box, Stack, Typography, Card, CardContent, CardActionArea, Button, Chip, Divider, TextField, Slider, Checkbox,
  FormControlLabel, Avatar, IconButton, Icon, Paper, Stepper, Step, StepLabel,
} = M;

const Ctx = createContext(null);
const ICON = {
  send: "flight", home: "hotel", calendarToday: "calendar_today", event: "event", person: "person", payment: "payments",
  check: "check_circle", star: "star", locationOn: "place", info: "info", warning: "warning", search: "search",
};
const KIND_ICON = { see: "photo_camera", relax: "spa", eat: "restaurant" };
const TYPO = { h1: "h4", h2: "h5", h3: "h6", h4: "subtitle1", h5: "subtitle2", body: "body2", caption: "caption" };
const JUSTIFY = { start: "flex-start", end: "flex-end", center: "center", spaceBetween: "space-between", spaceAround: "space-around", spaceEvenly: "space-evenly", stretch: "stretch" };
const ALIGN = { start: "flex-start", end: "flex-end", center: "center", stretch: "stretch" };
export const PILLAR_COLOR = { read: "#0EA5E9", understand: "#6840FF", act: "#2CC84D" };
const PILLAR_TEXT = { read: "Read fast", understand: "Understand fast", act: "Act fast" };
export const inr = (n) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n || 0);

export function MIcon({ name, ...p }) {
  return h`<${Icon} baseClassName="material-icons-round" ...${p}>${ICON[name] || name || "circle"}</${Icon}>`;
}

/** One A2UI surface. `store` is a SurfaceStore; `rootId` lets previews render a single page. */
export function Surface({ store, sid, onAction, onBlocked, preview = false, rootId = "root" }) {
  useSyncExternalStore(store.subscribe, store.getVersion);
  const s = store.surfaces.get(sid);
  if (!s || !s.rendered) return null;
  return h`<${Ctx.Provider} value=${{ s, store, onAction, onBlocked, preview }}>
    <${Box} className="a2-mount"><${Node} id=${rootId} base="" /></${Box}>
  </${Ctx.Provider}>`;
}

function useA2() {
  const ctx = useContext(Ctx);
  const { s, store } = ctx;
  return { ...ctx, v: (x, base) => store.resolve(s, x, base), path: (x, base) => (isBinding(x) ? absPath(x.path, base) : null) };
}

function Node({ id, base }) {
  const { s } = useA2();
  const c = s.components.get(id);
  if (!c) return h`<${Typography} color="error" variant="caption">⟨missing ${id}⟩</${Typography}>`;
  const R = RENDER[c.component];
  const el = R ? h`<${R} c=${c} base=${base} />` : h`<${Typography} color="error" variant="caption">Unsupported: ${c.component}</${Typography}>`;
  return c.weight ? h`<${Box} sx=${{ flex: c.weight, minWidth: 0 }}>${el}</${Box}>` : el;
}

/** Wraps a bound element so it flashes when an in-place patch touches its paths. */
function Flash({ c, base, props, children, sx }) {
  const { s, store, path } = useA2();
  const paths = props.map((p) => path(c[p], base)).filter(Boolean);
  const t = store.flashTick(s, paths);
  return h`<${Box} key=${t} data-cid=${c.id} className=${t ? "flash" : ""} sx=${sx}>${children}</${Box}>`;
}

function Children({ spec, base }) {
  const { v } = useA2();
  if (Array.isArray(spec)) return spec.map((id) => h`<${Node} key=${id} id=${id} base=${base} />`);
  if (spec?.componentId) {
    const p = absPath(spec.path, base);
    return (v({ path: p }, "") || []).map((_, i) => h`<${Node} key=${p + i} id=${spec.componentId} base=${`${p}/${i}`} />`);
  }
  return null;
}

function act(ctx, c, base) {
  const { s, store, onAction, onBlocked, preview, v } = ctx;
  const failed = store.runChecks(s.id, c.checks || [], base);
  if (failed.length) { onBlocked?.(failed, s.id); return; }
  if (preview || !c.action?.event) return;
  const ev = c.action.event;
  const context = {};
  for (const [k, x] of Object.entries(ev.context || {})) context[k] = structuredClone(v(x, base) ?? null);
  onAction?.({ version: "v0.9", action: { name: ev.name, surfaceId: s.id, sourceComponentId: c.id, timestamp: new Date().toISOString(), context } });
}

const writer = (ctx, c, prop, base) => (value) => {
  const p = ctx.path(c[prop], base);
  if (p) ctx.store.write(ctx.s.id, p, value, c.id);
};

// ---------------------------------------------------------------- basic catalog
const RENDER = {
  Text({ c, base }) {
    const { v } = useA2();
    const t = v(c.text, base) ?? "";
    if (t === "") return null;
    return h`<${Flash} c=${c} base=${base} props=${["text"]}>
      <${Typography} variant=${TYPO[c.variant] || "body2"} color=${c.variant === "caption" ? "text.secondary" : "text.primary"}
        sx=${{ fontWeight: ["h1", "h2", "h3", "h4"].includes(c.variant) ? 700 : undefined }}>${t}</${Typography}>
    </${Flash}>`;
  },
  Icon({ c, base }) { const { v } = useA2(); return h`<${MIcon} name=${v(c.name, base)} color="primary" />`; },
  Image({ c, base }) { const { v } = useA2(); return h`<${Box} component="img" src=${v(c.url, base)} sx=${{ maxWidth: "100%", borderRadius: 2 }} />`; },
  Row({ c, base }) {
    return h`<${Stack} direction="row" spacing=${1.5} useFlexGap flexWrap="wrap" justifyContent=${JUSTIFY[c.justify]} alignItems=${ALIGN[c.align] || "stretch"}>
      <${Children} spec=${c.children} base=${base} /></${Stack}>`;
  },
  Column({ c, base }) {
    return h`<${Stack} spacing=${1.5} justifyContent=${JUSTIFY[c.justify]} alignItems=${ALIGN[c.align] || "stretch"}>
      <${Children} spec=${c.children} base=${base} /></${Stack}>`;
  },
  List({ c, base }) {
    const { s } = useA2();
    const tmpl = c.children?.componentId && s.components.get(c.children.componentId)?.component;
    if (c.direction === "horizontal") {
      return h`<${Box} className="hscroll" sx=${{ display: "flex", gap: 1.5, overflowX: "auto", pb: 1 }}><${Children} spec=${c.children} base=${base} /></${Box}>`;
    }
    if (["OptionCard", "InfoTile", "PlaceCard"].includes(tmpl)) {
      const min = tmpl === "PlaceCard" ? 230 : 300;
      return h`<${Box} sx=${{ display: "grid", gap: 1.5, gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}><${Children} spec=${c.children} base=${base} /></${Box}>`;
    }
    return h`<${Stack} spacing=${1}><${Children} spec=${c.children} base=${base} /></${Stack}>`;
  },
  Card({ c, base }) {
    return h`<${Card} variant="outlined"><${CardContent}><${Node} id=${c.child} base=${base} /></${CardContent}></${Card}>`;
  },
  Divider() { return h`<${Divider} flexItem />`; },
  Button({ c, base }) {
    const ctx = useA2();
    const label = ctx.s.components.get(c.child);
    const text = label?.component === "Text" ? ctx.v(label.text, base) : null;
    const variant = c.variant === "primary" ? "contained" : c.variant === "borderless" ? "text" : "outlined";
    return h`<${Button} data-cid=${c.id} variant=${variant} color=${c.variant === "primary" ? "secondary" : "primary"} size="large"
      sx=${{ alignSelf: "flex-start" }} onClick=${() => act(ctx, c, base)}>${text ?? h`<${Node} id=${c.child} base=${base} />`}</${Button}>`;
  },
  TextField({ c, base }) {
    const ctx = useA2();
    const p = ctx.path(c.value, base);
    return h`<${TextField} data-cid=${c.id} label=${ctx.v(c.label, base)} value=${ctx.v(c.value, base) ?? ""} size="small" fullWidth
      error=${ctx.s.invalid.has(p)} onChange=${(e) => writer(ctx, c, "value", base)(e.target.value)} />`;
  },
  Slider({ c, base }) {
    const ctx = useA2();
    const val = Number(ctx.v(c.value, base) ?? c.min ?? 0);
    return h`<${Box} data-cid=${c.id}>
      <${Typography} variant="body2" color="text.secondary">${ctx.v(c.label, base)}: <b style=${{ color: "#211747" }}>${val}</b></${Typography}>
      <${Slider} value=${val} min=${c.min ?? 0} max=${c.max ?? 100} step=${1} marks valueLabelDisplay="auto" color="secondary"
        onChange=${(_, x) => writer(ctx, c, "value", base)(x)} />
    </${Box}>`;
  },
  ChoicePicker({ c, base }) {
    const ctx = useA2();
    const p = ctx.path(c.value, base);
    const sel = new Set(ctx.v(c.value, base) || []);
    const multi = c.variant === "multipleSelection";
    const invalid = ctx.s.invalid.has(p);
    return h`<${Box} data-cid=${c.id} className=${invalid ? "invalid" : ""}>
      <${Typography} variant="body2" color=${invalid ? "error" : "text.secondary"} sx=${{ mb: 0.75 }}>${ctx.v(c.label, base)}</${Typography}>
      <${Stack} direction="row" spacing=${1} useFlexGap flexWrap="wrap">
        ${(c.options || []).map((o) => h`<${Chip} key=${o.value} label=${ctx.v(o.label, base)} clickable
          color=${sel.has(o.value) ? "primary" : "default"} variant=${sel.has(o.value) ? "filled" : "outlined"}
          sx=${invalid && !sel.size ? { borderColor: "error.main" } : null}
          onClick=${() => writer(ctx, c, "value", base)(multi ? (sel.has(o.value) ? [...sel].filter((x) => x !== o.value) : [...sel, o.value]) : [o.value])} />`)}
      </${Stack}>
    </${Box}>`;
  },
  CheckBox({ c, base }) {
    const ctx = useA2();
    return h`<${FormControlLabel} label=${ctx.v(c.label, base)} control=${h`<${Checkbox} checked=${!!ctx.v(c.value, base)} onChange=${(e) => writer(ctx, c, "value", base)(e.target.checked)} />`} />`;
  },
  DateTimeInput({ c, base }) {
    const ctx = useA2();
    return h`<${TextField} type="date" label=${ctx.v(c.label, base)} value=${ctx.v(c.value, base) ?? ""} InputLabelProps=${{ shrink: true }} size="small"
      onChange=${(e) => writer(ctx, c, "value", base)(e.target.value)} />`;
  },

  // -------------------------------------------------------------- custom catalog components
  PlanPager,
  DateRangeInput: DateRange,
  OptionCard({ c, base }) {
    const ctx = useA2();
    const { v } = ctx;
    const id = v(c.optionId, base);
    const sel = v(c.selection, base) === id;
    const badge = v(c.badge, base);
    const pick = () => !sel && writer(ctx, c, "selection", base)(id);
    return h`<${Flash} c=${c} base=${base} props=${["selection", "badge", "price"]} sx=${{ height: "100%" }}>
      <${Card} variant="outlined" sx=${{ height: "100%", display: "flex", flexDirection: "column", borderWidth: 2,
        borderColor: sel ? "secondary.main" : badge === "Recommended" ? "info.light" : "divider", transition: ".2s",
        bgcolor: sel ? "rgba(44,200,77,.06)" : "background.paper" }}>
        <${CardActionArea} onClick=${pick} sx=${{ flex: 1, alignItems: "flex-start", display: "flex", flexDirection: "column" }}>
        <${CardContent} sx=${{ width: "100%" }}>
          <${Stack} direction="row" spacing=${1.5} alignItems="flex-start">
            <${Avatar} sx=${{ bgcolor: "#EAE6FA", color: "primary.main" }}><${MIcon} name=${v(c.icon, base)} /></${Avatar}>
            <${Box} sx=${{ flex: 1, minWidth: 0 }}>
              <${Stack} direction="row" spacing=${1} alignItems="center" useFlexGap flexWrap="wrap">
                <${Typography} variant="subtitle1" fontWeight=${700}>${v(c.title, base)}</${Typography}>
                ${badge && h`<${Chip} size="small" label=${badge} color=${badge === "Recommended" ? "info" : "default"} icon=${badge === "Recommended" ? h`<${MIcon} name="auto_awesome" />` : undefined} />`}
              </${Stack}>
              <${Typography} variant="body2" color="text.secondary">${v(c.subtitle, base)}</${Typography}>
            </${Box}>
          </${Stack}>
          <${Stack} spacing=${0.5} sx=${{ mt: 1.5 }}>
            ${(v(c.lines, base) || []).map((l, i) => h`<${Typography} key=${i} variant="body2">• ${l}</${Typography}>`)}
          </${Stack}>
          <${Stack} direction="row" spacing=${0.75} useFlexGap flexWrap="wrap" sx=${{ mt: 1 }}>
            ${(v(c.tags, base) || []).map((t) => h`<${Chip} key=${t} size="small" variant="outlined" label=${t} />`)}
          </${Stack}>
        </${CardContent}>
        </${CardActionArea}>
        <${Divider} />
        <${Stack} direction="row" alignItems="center" justifyContent="space-between" sx=${{ px: 2, py: 1.25 }}>
          <${Box}>
            <${Typography} variant="h6" fontWeight=${700} lineHeight=${1.1}>${v(c.price, base)}</${Typography}>
            <${Typography} variant="caption" color="text.secondary">${v(c.priceNote, base)}</${Typography}>
          </${Box}>
          <${Button} data-cid=${c.id} variant=${sel ? "contained" : "outlined"} color=${sel ? "secondary" : "primary"}
            startIcon=${sel ? h`<${MIcon} name="check" />` : undefined} onClick=${pick}>${sel ? "Selected" : "Select"}</${Button}>
        </${Stack}>
      </${Card}>
    </${Flash}>`;
  },
  PlaceCard({ c, base }) {
    const ctx = useA2();
    const { v } = ctx;
    const id = v(c.placeId, base);
    const chosen = v(c.chosen, base) || [];
    const on = id && chosen.includes(id);
    const kind = v(c.kind, base);
    const badge = v(c.badge, base);
    const toggle = () => {   // read the list at click time, not render time, so quick taps don't drop picks
      if (!id) return;
      const now = v(c.chosen, base) || [];
      writer(ctx, c, "chosen", base)(now.includes(id) ? now.filter((x) => x !== id) : [...now, id]);
    };
    return h`<${Card} variant="outlined" data-cid=${c.id} sx=${{ borderWidth: 2, borderColor: on ? "secondary.main" : "divider",
        bgcolor: on ? "rgba(44,200,77,.06)" : "background.paper", transition: ".2s", height: "100%" }}>
      <${CardActionArea} onClick=${toggle} sx=${{ height: "100%", display: "flex", alignItems: "flex-start" }}>
      <${CardContent} sx=${{ width: "100%" }}>
        <${Stack} direction="row" spacing=${1} alignItems="center">
          <${MIcon} name=${KIND_ICON[kind] || "place"} sx=${{ color: "info.main" }} />
          <${Typography} variant="caption" color="text.secondary" sx=${{ flex: 1 }}>${v(c.area, base)}</${Typography}>
          ${id && h`<${MIcon} name=${on ? "check_circle" : "add_circle_outline"} sx=${{ color: on ? "secondary.main" : "text.disabled" }} />`}
        </${Stack}>
        <${Typography} variant="subtitle2" fontWeight=${700} sx=${{ mt: 0.75 }}>${v(c.name, base)}</${Typography}>
        <${Typography} variant="body2" color="text.secondary">${v(c.blurb, base)}</${Typography}>
        <${Stack} direction="row" spacing=${0.5} useFlexGap flexWrap="wrap" sx=${{ mt: 1 }}>
          ${badge && h`<${Chip} size="small" color="info" label=${badge} icon=${h`<${MIcon} name="auto_awesome" />`} />`}
          ${(v(c.tags, base) || []).map((t) => h`<${Chip} key=${t} size="small" label=${t} sx=${{ bgcolor: t.startsWith("Veg") ? "rgba(44,200,77,.15)" : undefined }} />`)}
        </${Stack}>
        <${Typography} variant="caption" sx=${{ display: "block", mt: 1, fontWeight: 600 }}>${v(c.meta, base)}</${Typography}>
      </${CardContent}>
      </${CardActionArea}>
    </${Card}>`;
  },
  ItineraryDay({ c, base }) {
    const { v } = useA2();
    const items = v(c.items, base) || [];
    return h`<${Flash} c=${c} base=${base} props=${["items", "base"]}>
      <${Card} variant="outlined" sx=${{ minWidth: 260, maxWidth: 290, flexShrink: 0, height: "100%" }}>
        <${CardContent}>
          <${Typography} variant="subtitle1" fontWeight=${700}>${v(c.title, base)}</${Typography}>
          <${Stack} direction="row" spacing=${0.75} useFlexGap flexWrap="wrap" sx=${{ my: 1 }}>
            ${v(c.area, base) && h`<${Chip} size="small" icon=${h`<${MIcon} name="place" />`} label=${v(c.area, base)} />`}
            ${v(c.base, base) && h`<${Chip} size="small" variant="outlined" icon=${h`<${MIcon} name="hotel" />`} label=${v(c.base, base)} />`}
          </${Stack}>
          <${Stack} spacing=${0.75}>
            ${items.map((it, i) => {
              const m = /^(\d{1,2}:\d{2})\s+(.*)$/.exec(it);
              const move = /^Move day/i.test(it);
              return h`<${Stack} key=${i} direction="row" spacing=${1} sx=${move ? { bgcolor: "#EAE6FA", borderRadius: 1, p: 0.5 } : null}>
                <${Typography} variant="caption" sx=${{ minWidth: 40, fontWeight: 700, color: "info.main", pt: "2px" }}>${m ? m[1] : move ? "⇄" : "•"}</${Typography}>
                <${Typography} variant="body2">${m ? m[2] : it}</${Typography}>
              </${Stack}>`;
            })}
          </${Stack}>
        </${CardContent}>
      </${Card}>
    </${Flash}>`;
  },
  StatTile({ c, base }) {
    const { v } = useA2();
    return h`<${Flash} c=${c} base=${base} props=${["value", "label"]} sx=${{ height: "100%" }}>
      <${Paper} elevation=${0} sx=${{ bgcolor: "#EAE6FA", p: 1.5, borderRadius: 2, height: "100%" }}>
        <${MIcon} name=${v(c.icon, base)} sx=${{ color: "info.main" }} />
        <${Typography} variant="subtitle1" fontWeight=${700} lineHeight=${1.2}>${v(c.value, base)}</${Typography}>
        <${Typography} variant="caption" color="text.secondary">${v(c.label, base)}</${Typography}>
      </${Paper}>
    </${Flash}>`;
  },
  InfoTile({ c, base }) {
    const { v } = useA2();
    return h`<${Card} variant="outlined" sx=${{ height: "100%" }}><${CardContent}>
      <${Stack} direction="row" spacing=${1.5}>
        <${Avatar} sx=${{ bgcolor: "rgba(44,200,77,.15)", color: "#1a7a30" }}><${MIcon} name=${v(c.icon, base)} /></${Avatar}>
        <${Box} sx=${{ minWidth: 0 }}>
          <${Chip} size="small" label=${v(c.tag, base)} sx=${{ mb: 0.5 }} />
          <${Typography} variant="subtitle2" fontWeight=${700}>${v(c.title, base)}</${Typography}>
          <${Typography} variant="body2" color="text.secondary">${v(c.body, base)}</${Typography}>
        </${Box}>
      </${Stack}>
    </${CardContent}></${Card}>`;
  },
  ReasoningNote({ c, base }) {
    const { v } = useA2();
    const pts = v(c.points, base) || [];
    if (!pts.length) return null;
    return h`<${Box} sx=${{ borderLeft: "4px solid #6840FF", bgcolor: "#F3F0FF", p: 1.5, borderRadius: 1.5 }}>
      <${Stack} direction="row" spacing=${1} alignItems="center" sx=${{ mb: 0.5 }}>
        <${MIcon} name="psychology" sx=${{ color: "info.main" }} />
        <${Typography} variant="subtitle2" fontWeight=${700}>${v(c.title, base) || "Why"}</${Typography}>
      </${Stack}>
      ${pts.map((p, i) => h`<${Typography} key=${i} variant="body2" sx=${{ pl: 4, position: "relative", "&:before": { content: '"→"', position: "absolute", left: 10, color: "#6840FF" } }}>${p}</${Typography}>`)}
    </${Box}>`;
  },
  BudgetEstimate,
  BudgetBreakdown({ c, base }) {
    const { v } = useA2();
    const lines = v(c.lines, base) || [];
    return h`<${Flash} c=${c} base=${base} props=${["total"]}>
      <${Paper} variant="outlined" sx=${{ p: 2, borderRadius: 3 }}>
        <${Typography} variant="subtitle1" fontWeight=${700}>${v(c.title, base)}</${Typography}>
        <${Stack} divider=${h`<${Divider} />`} sx=${{ my: 1 }}>
          ${lines.map((l, i) => h`<${Stack} key=${i} direction="row" alignItems="baseline" sx=${{ py: 0.75 }}>
            <${Box} sx=${{ flex: 1 }}>
              <${Typography} variant="body2" fontWeight=${600}>${l.label}</${Typography}>
              <${Typography} variant="caption" color="text.secondary">${l.note}</${Typography}>
            </${Box}>
            <${Typography} variant="body2" fontWeight=${700}>${l.amountLabel || inr(l.amount)}</${Typography}>
          </${Stack}>`)}
        </${Stack}>
        <${Stack} direction="row" alignItems="baseline" sx=${{ bgcolor: "#EAE6FA", borderRadius: 2, p: 1.5 }}>
          <${Box} sx=${{ flex: 1 }}>
            <${Typography} fontWeight=${700}>Estimated total</${Typography}>
            <${Typography} variant="caption" color="text.secondary">${v(c.perPerson, base)}</${Typography}>
          </${Box}>
          <${Typography} variant="h5" fontWeight=${800} color="#1a7a30">${v(c.total, base)}</${Typography}>
        </${Stack}>
        <${Typography} variant="caption" color="text.secondary" sx=${{ display: "block", mt: 1 }}>${v(c.note, base)}</${Typography}>
      </${Paper}>
    </${Flash}>`;
  },
};

// ---------------------------------------------------------------- PlanPager: pages inside one card
function PlanPager({ c, base }) {
  const ctx = useA2();
  const { s, store, v, path } = ctx;
  const pages = c.pages || [];
  const fp = path(c.focus, base);
  const cur = v(c.focus, base);
  const idx = Math.max(0, pages.findIndex((p) => p.id === cur));
  const page = pages[idx];
  const [seen, setSeen] = useState(() => new Set());
  const go = (id) => fp && store.write(s.id, fp, id, c.id);
  useEffect(() => { if (page) setSeen((x) => (x.has(page.id) ? x : new Set([...x, page.id]))); }, [page?.id]);
  // after a blocked submit, jump to the first page that holds an invalid field
  useEffect(() => {
    if (!s.invalid.size) return;
    const bad = pages.find((p) => [...store.pathsUnder(s, p.child)].some((x) => s.invalid.has(x)));
    if (bad && bad.id !== page?.id) go(bad.id);
  }, [s.invalid]);
  if (!page) return null;
  // a single page (e.g. the form card) needs no tabs and no Back/Next
  if (c.variant !== "wizard" && pages.length === 1) return h`<${Box} className="page-in"><${Node} id=${page.child} base=${base} /></${Box}>`;
  const nav = h`<${Stack} direction="row" spacing=${1} alignItems="center" sx=${{ pt: 1.5 }}>
    <${Button} size="small" disabled=${idx === 0} startIcon=${h`<${MIcon} name="chevron_left" />`} onClick=${() => go(pages[idx - 1].id)}>Back</${Button}>
    <${Typography} variant="caption" color="text.secondary" sx=${{ flex: 1, textAlign: "center" }}>${idx + 1} / ${pages.length}</${Typography}>
    <${Button} size="small" disabled=${idx === pages.length - 1} endIcon=${h`<${MIcon} name="chevron_right" />`} onClick=${() => go(pages[idx + 1].id)}>Next</${Button}>
  </${Stack}>`;

  if (c.variant === "wizard") {
    return h`<${Box}>
      ${pages.length > 1 && h`<${Stepper} activeStep=${idx} alternativeLabel sx=${{ mb: 2 }}>
        ${pages.map((p, i) => h`<${Step} key=${p.id} completed=${i < idx}><${StepLabel} onClick=${() => go(p.id)} sx=${{ cursor: "pointer" }}>${p.title}</${StepLabel}></${Step}>`)}
      </${Stepper}>`}
      <${Box} key=${page.id} className="page-in"><${Node} id=${page.child} base=${base} /></${Box}>
      ${pages.length > 1 && nav}
    </${Box}>`;
  }
  const col = PILLAR_COLOR[page.pillar] || PILLAR_COLOR.understand;
  return h`<${Box}>
    <${Box} className="hscroll" sx=${{ display: "flex", gap: 0.75, overflowX: "auto", pb: 1, mb: 1, borderBottom: 1, borderColor: "divider" }}>
      ${pages.map((p) => {
        const on = p.id === page.id;
        const pc = PILLAR_COLOR[p.pillar] || PILLAR_COLOR.understand;
        return h`<${Chip} key=${p.id} className="tab-in" clickable onClick=${() => go(p.id)}
          icon=${h`<${MIcon} name=${p.icon || "article"} style=${{ color: on ? "#fff" : pc }} />`}
          label=${h`<span>${p.title}${!seen.has(p.id) && !on ? h`<span className="new-dot" />` : null}</span>`}
          sx=${{ flexShrink: 0, fontWeight: 600, bgcolor: on ? "#211747" : "transparent", color: on ? "#fff" : "text.primary",
                 border: "1.5px solid", borderColor: on ? "#211747" : "divider", "&:hover": { bgcolor: on ? "#211747" : "#F3F0FF" } }} />`;
      })}
    </${Box}>
    <${Typography} variant="overline" sx=${{ color: col, fontWeight: 700, letterSpacing: ".08em" }}>${PILLAR_TEXT[page.pillar] || ""}</${Typography}>
    <${Box} key=${page.id} className="page-in page-body"><${Node} id=${page.child} base=${base} /></${Box}>
    ${nav}
  </${Box}>`;
}

// ---------------------------------------------------------------- BudgetEstimate: live, computed in the browser
function BudgetEstimate({ c, base }) {
  const ctx = useA2();
  const { v, s, store } = ctx;
  const P = v(c.params, base) || {};
  const sel = v(c.selection, base) || {};
  const flights = v(c.flights, base) || [];
  const stays = v(c.stays, base) || [];
  const groups = v(c.places, base) || {};
  const T = P.travelers || 1, days = P.days || 1;
  const f = flights.find((x) => x.id === sel.flight);
  const st = stays.find((x) => x.id === sel.stay);
  const all = Object.values(groups).flatMap((g) => g?.items || []);
  const picked = all.filter((p) => (sel.places || []).includes(p.id));
  const acts = picked.filter((p) => p.kind !== "eat"), meals = picked.filter((p) => p.kind === "eat");
  const sum = (xs) => xs.reduce((a, p) => a + (p.amount || 0), 0);
  // Same formula as kyoto_data.budget_lines on the server, so the final budget matches.
  const lines = [
    { label: "Flights", amount: f ? f.amount * T : null, note: f ? `${f.title} · ${inr(f.amount)} × ${T}` : "Not chosen yet", page: "flights" },
    { label: "Stay", amount: st ? st.amount : null, note: st ? st.title : "Not chosen yet", page: "stays" },
    { label: "Airport transfers", amount: (P.transfer_pp_return || 0) * T, note: "both ways" },
    { label: "Sights & experiences", amount: sum(acts) * T, note: `${acts.length} picked`, page: acts.length ? null : "see" },
    { label: "Restaurants you picked", amount: sum(meals) * T, note: `${meals.length} picked`, page: meals.length ? null : "eat" },
    { label: "Everyday food", amount: (P.base_food_pp_day || 0) * days * T, note: `${inr(P.base_food_pp_day)} pp/day` },
    { label: "Local transport", amount: (P.local_transport_pp_day || 0) * days * T, note: `${inr(P.local_transport_pp_day)} pp/day` },
  ];
  const sub = lines.reduce((a, l) => a + (l.amount || 0), 0);
  const buf = Math.round(sub * (P.buffer || 0));
  const total = sub + buf;
  const ready = f && st;
  const go = (pg) => store.write(s.id, "/ui/focus", pg, c.id);
  return h`<${Paper} variant="outlined" sx=${{ p: 2, borderRadius: 3 }} data-cid=${c.id}>
    <${Stack} divider=${h`<${Divider} />`}>
      ${lines.map((l) => h`<${Stack} key=${l.label} direction="row" alignItems="center" sx=${{ py: 0.75 }}>
        <${Box} sx=${{ flex: 1 }}>
          <${Typography} variant="body2" fontWeight=${600}>${l.label}</${Typography}>
          <${Typography} variant="caption" color=${l.amount == null ? "warning.dark" : "text.secondary"}>${l.note}</${Typography}>
        </${Box}>
        ${l.page && h`<${Button} size="small" onClick=${() => go(l.page)} endIcon=${h`<${MIcon} name="arrow_forward" />`}>${l.amount == null ? "Choose" : l.label === "Flights" || l.label === "Stay" ? "Change" : "Add"}</${Button}>`}
        <${Typography} key=${l.amount} className=${l.amount ? "flash" : ""} variant="body2" fontWeight=${700} sx=${{ minWidth: 96, textAlign: "right", px: 0.5 }}>
          ${l.amount == null ? "—" : inr(l.amount)}</${Typography}>
      </${Stack}>`)}
      <${Stack} direction="row" sx=${{ py: 0.75 }}>
        <${Typography} variant="body2" sx=${{ flex: 1 }} color="text.secondary">Buffer (${Math.round((P.buffer || 0) * 100)}%)</${Typography}>
        <${Typography} variant="body2" fontWeight=${700} sx=${{ minWidth: 96, textAlign: "right", px: 0.5 }}>${inr(buf)}</${Typography}>
      </${Stack}>
    </${Stack}>
    <${Stack} direction="row" alignItems="baseline" sx=${{ mt: 1, bgcolor: ready ? "rgba(44,200,77,.1)" : "#F6F6F1", borderRadius: 2, p: 1.5 }}>
      <${Box} sx=${{ flex: 1 }}>
        <${Typography} fontWeight=${700}>${ready ? "Estimated total" : "Running total (incomplete)"}</${Typography}>
        <${Typography} variant="caption" color="text.secondary">${inr(Math.round(total / T))} per person · recalculated in your browser</${Typography}>
      </${Box}>
      <${Typography} key=${total} className="flash" variant="h5" fontWeight=${800} color=${ready ? "#1a7a30" : "text.secondary"} sx=${{ px: 0.5 }}>${inr(total)}</${Typography}>
    </${Stack}>
  </${Paper}>`;
}

// ---------------------------------------------------------------- DateRangeInput (MUI calendar, validated in the browser)
const DOW = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s) => (s ? new Date(`${s}T00:00:00`) : null);
const fmt = (d) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

function DateRange({ c, base }) {
  const ctx = useA2();
  const { v, path, store, s } = ctx;
  const sp = path(c.start, base), ep = path(c.end, base);
  const start = parse(v(c.start, base)), end = parse(v(c.end, base));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const maxN = c.maxNights ?? 21, minN = c.minNights ?? 1;
  const [month, setMonth] = useState(() => { const d = start || today; return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [hint, setHint] = useState("");
  const invalid = s.invalid.has(sp) || s.invalid.has(ep);
  const nights = start && end ? Math.round((end - start) / 864e5) : 0;

  const pick = (d) => {
    setHint("");
    if (!start || end || d < start) { store.write(s.id, sp, iso(d), c.id); if (end) store.write(s.id, ep, "", c.id); return; }
    const n = Math.round((d - start) / 864e5);
    if (n < minN) { setHint(`Stay at least ${minN} night${minN > 1 ? "s" : ""}`); return; }
    if (n > maxN) { setHint(`Max ${maxN} nights. Pick an earlier end date.`); return; }
    store.write(s.id, ep, iso(d), c.id);
  };

  const first = (month.getDay() + 6) % 7;
  const daysIn = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: daysIn }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const canPrev = month > new Date(today.getFullYear(), today.getMonth(), 1);

  return h`<${Box} data-cid=${c.id} className=${invalid ? "invalid" : ""}>
    <${Typography} variant="body2" color=${invalid ? "error" : "text.secondary"} sx=${{ mb: 0.75 }}>${v(c.label, base) || "Dates"}</${Typography}>
    <${Paper} variant="outlined" sx=${{ p: 1.5, maxWidth: 360, borderColor: invalid ? "error.main" : "divider" }}>
      <${Stack} direction="row" alignItems="center" justifyContent="space-between">
        <${IconButton} size="small" disabled=${!canPrev} onClick=${() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><${MIcon} name="chevron_left" /></${IconButton}>
        <${Typography} variant="subtitle2" fontWeight=${700}>${month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</${Typography}>
        <${IconButton} size="small" onClick=${() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><${MIcon} name="chevron_right" /></${IconButton}>
      </${Stack}>
      <${Box} sx=${{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: "2px", mt: 1, textAlign: "center" }}>
        ${DOW.map((d) => h`<${Typography} key=${d} variant="caption" color="text.secondary">${d}</${Typography}>`)}
        ${cells.map((d, i) => {
          if (!d) return h`<span key=${"e" + i} />`;
          const past = d < today;
          const isS = start && +d === +start, isE = end && +d === +end;
          const inR = start && end && d > start && d < end;
          const tooFar = start && !end && d > start && (d - start) / 864e5 > maxN;
          return h`<${Box} key=${i} component="button" type="button" disabled=${past || tooFar} onClick=${() => pick(d)}
            className=${"cal-day" + (isS || isE ? " edge" : "") + (inR ? " range" : "")}>${d.getDate()}</${Box}>`;
        })}
      </${Box}>
      <${Stack} direction="row" spacing=${1} alignItems="center" sx=${{ mt: 1.25, minHeight: 28 }}>
        ${start && end
          ? h`<${Chip} color="secondary" icon=${h`<${MIcon} name="nights_stay" />`} label=${`${nights} night${nights > 1 ? "s" : ""} · ${fmt(start)} → ${fmt(end)}`} />`
          : h`<${Typography} variant="caption" color=${hint || invalid ? "error" : "text.secondary"}>${hint || (start ? `From ${fmt(start)}: now tap your checkout day` : "Tap your start date")}</${Typography}>`}
      </${Stack}>
    </${Paper}>
  </${Box}>`;
}

export const CUSTOM_COMPONENTS = ["PlanPager", "DateRangeInput", "OptionCard", "PlaceCard", "BudgetEstimate", "BudgetBreakdown", "ItineraryDay", "StatTile", "InfoTile", "ReasoningNote"];
