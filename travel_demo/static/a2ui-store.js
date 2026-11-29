// A2UI v0.9 client state: surfaces, data models, bindings, client-side checks.
// Framework-agnostic; the React/MUI renderer (a2ui-react.js) subscribes to it.
// Every mount, in-place patch, local write and blocked action is reported via onTrace.

export function getPtr(obj, ptr) {
  if (!ptr || ptr === "/") return obj;
  let cur = obj;
  for (const k of ptr.split("/").slice(1)) {
    if (cur == null) return undefined;
    cur = cur[k.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return cur;
}

export function setPtr(obj, ptr, value) {
  if (!ptr || ptr === "/") return value;
  const keys = ptr.split("/").slice(1);
  const root = Array.isArray(obj) ? [...obj] : { ...(obj || {}) };
  let cur = root;
  keys.slice(0, -1).forEach((k, i) => {
    const next = cur[k];
    cur[k] = next == null || typeof next !== "object" ? (/^\d+$/.test(keys[i + 1]) ? [] : {}) : Array.isArray(next) ? [...next] : { ...next };
    cur = cur[k];
  });
  cur[keys[keys.length - 1]] = value;
  return root;
}

export const isBinding = (v) => v && typeof v === "object" && !Array.isArray(v) && typeof v.path === "string";
export const absPath = (path, base) => (path.startsWith("/") ? path : `${base}/${path}`);
const overlaps = (a, b) => a === b || a.startsWith(b + "/") || b.startsWith(a + "/");

export class SurfaceStore {
  constructor({ onTrace, onSurface } = {}) {
    this.surfaces = new Map();
    this.version = 0;
    this.listeners = new Set();
    this.onTrace = onTrace || (() => {});
    this.onSurface = onSurface || (() => {});
    this.tick = 0;
  }

  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getVersion = () => this.version;
  #notify() { this.version++; this.listeners.forEach((f) => f()); }

  /** Apply the A2UI messages produced by one tool call. */
  processBatch(messages, meta = {}) {
    const mounted = new Set();
    for (const msg of messages) {
      if (msg.createSurface) this.#create(msg.createSurface, meta);
      else if (msg.updateComponents) { this.#components(msg.updateComponents); mounted.add(msg.updateComponents.surfaceId); }
      else if (msg.updateDataModel) this.#data(msg.updateDataModel, mounted);
      else if (msg.deleteSurface) { this.surfaces.delete(msg.deleteSurface.surfaceId); }
    }
    for (const sid of mounted) {
      const s = this.surfaces.get(sid);
      if (!s?.components.has("root")) continue;
      const first = !s.rendered;
      s.rendered = true;
      s.mountTick = ++this.tick;
      const b = this.bindings(s);
      this.onTrace({
        lane: "render", kind: first ? "mount" : "rerender", sid,
        title: `${first ? "mounted" : "re-rendered"} ${sid}`,
        detail: `${s.components.size} component defs (${s.added} new, ${s.changed} changed) → ${b.nodes} rendered nodes, ${b.list.length} live bindings`,
      });
    }
    this.#notify();
  }

  #create({ surfaceId, catalogId }, meta) {
    const existing = this.surfaces.get(surfaceId);
    const s = { id: surfaceId, catalogId, components: new Map(), model: {}, rendered: false, flash: new Map(), invalid: new Set(), mountTick: 0, meta };
    this.surfaces.set(surfaceId, s);
    if (!existing) this.onSurface(surfaceId, meta);
    this.onTrace({ lane: "render", sid: surfaceId, title: `surface created · ${surfaceId}`, detail: `catalog ${catalogId.split("/").slice(-3, -1).join("/")}` });
  }

  #components({ surfaceId, components }) {
    const s = this.surfaces.get(surfaceId);
    if (!s) return;
    s.added = 0; s.changed = 0;
    for (const c of components) {
      const prev = s.components.get(c.id);
      if (!prev) s.added++; else if (JSON.stringify(prev) !== JSON.stringify(c)) s.changed++;
      s.components.set(c.id, c);
    }
  }

  #data({ surfaceId, path = "/", value }, mounted) {
    const s = this.surfaces.get(surfaceId);
    if (!s) return;
    s.model = setPtr(s.model, path, structuredClone(value));
    s.invalid.clear();
    if (!s.rendered || mounted.has(surfaceId) || path === "/") { mounted.add(surfaceId); return; }
    const { list, templates } = this.bindings(s);
    if (templates.some((t) => t === path || t.startsWith(path + "/"))) { mounted.add(surfaceId); return; }
    const hits = list.filter((b) => overlaps(b.path, path));
    const t = ++this.tick;
    hits.forEach((h) => s.flash.set(h.path, t));
    this.onTrace({
      lane: "render", kind: "patch", sid: surfaceId, cids: [...new Set(hits.map((h) => h.cid))], count: hits.length,
      title: hits.length ? `patched ${hits.length} node${hits.length === 1 ? "" : "s"} in place · ${surfaceId}` : `data-only update · ${surfaceId}`,
      detail: `${path} = ${JSON.stringify(value)}  →  ${hits.map((h) => h.cid).join(", ") || "not displayed; read later by an action's context"}`,
    });
  }

  /** Static analysis: which component instances are bound to which absolute data paths. */
  bindings(s) {
    const list = [], templates = [];
    let nodes = 0;
    const walk = (id, base, depth) => {
      const c = s.components.get(id);
      if (!c || depth > 40) return;
      nodes++;
      for (const [k, v] of Object.entries(c)) {
        if (k === "children" || k === "action" || k === "checks") continue;
        if (isBinding(v)) list.push({ cid: id, path: absPath(v.path, base), prop: k });
      }
      const kids = c.children;
      (c.pages || []).forEach((p) => walk(p.child, base, depth + 1));
      if (Array.isArray(kids)) kids.forEach((k) => walk(k, base, depth + 1));
      else if (kids?.componentId) {
        const p = absPath(kids.path, base);
        templates.push(p);
        (getPtr(s.model, p) || []).forEach((_, i) => walk(kids.componentId, `${p}/${i}`, depth + 1));
      }
      if (c.child) walk(c.child, base, depth + 1);
    };
    walk("root", "", 0);
    return { list, templates, nodes };
  }

  /** All absolute data paths bound anywhere under component `id` (used to find which page holds a field). */
  pathsUnder(s, id) {
    const out = new Set();
    const walk = (cid, base, depth) => {
      const c = s.components.get(cid);
      if (!c || depth > 40) return;
      for (const [k, v] of Object.entries(c)) if (k !== "children" && k !== "action" && isBinding(v)) out.add(absPath(v.path, base));
      if (Array.isArray(c.children)) c.children.forEach((k) => walk(k, base, depth + 1));
      else if (c.children?.componentId) walk(c.children.componentId, `${absPath(c.children.path, base)}/0`, depth + 1);
      if (c.child) walk(c.child, base, depth + 1);
      (c.pages || []).forEach((p) => walk(p.child, base, depth + 1));
    };
    walk(id, "", 0);
    return out;
  }

  /** Two-way binding: a user edit writes the local data model only (no agent call). */
  write(sid, path, value, cid) {
    const s = this.surfaces.get(sid);
    if (!s) return;
    s.model = setPtr(s.model, path, value);
    s.invalid.delete(path);
    this.onTrace({ lane: "client", sid, cids: [cid], title: `local data model write · ${sid}`,
      detail: `${path} = ${JSON.stringify(value)}  (stays in the browser until an action is sent)` });
    this.#notify();
  }

  resolve(s, v, base) { return isBinding(v) ? getPtr(s.model, absPath(v.path, base)) : v; }

  /** Evaluate A2UI v0.9 CheckRules (catalog functions: required, regex, length, and, or, not). */
  evalCond(s, cond, base) {
    if (typeof cond === "boolean") return cond;
    if (isBinding(cond)) return !!this.resolve(s, cond, base);
    if (!cond?.call) return true;
    const a = cond.args || {};
    const val = (x) => this.resolve(s, x, base);
    switch (cond.call) {
      case "required": { const x = val(a.value); return !(x == null || x === "" || (Array.isArray(x) && x.length === 0)); }
      case "regex": return new RegExp(a.pattern).test(String(val(a.value) ?? ""));
      case "length": { const n = String(val(a.value) ?? "").length; return (a.min == null || n >= a.min) && (a.max == null || n <= a.max); }
      case "not": return !this.evalCond(s, a.value, base);
      case "and": return (a.values || []).every((x) => this.evalCond(s, x, base));
      case "or": return (a.values || []).some((x) => this.evalCond(s, x, base));
      default: return true;
    }
  }

  /** Returns failed check messages; marks the bound paths invalid so fields can highlight. */
  runChecks(sid, checks = [], base = "") {
    const s = this.surfaces.get(sid);
    const failed = checks.filter((ch) => !this.evalCond(s, ch.condition, base));
    s.invalid = new Set(failed.map((f) => f.condition?.args?.value?.path && absPath(f.condition.args.value.path, base)).filter(Boolean));
    if (failed.length) {
      this.onTrace({ lane: "client", kind: "blocked", sid, title: `client-side checks blocked the action · ${sid}`,
        detail: failed.map((f) => f.message).join(" · ") + "  (no agent call made)" });
    }
    this.#notify();
    return failed.map((f) => f.message);
  }

  flashTick(s, paths) {
    let t = 0;
    for (const p of paths) for (const [fp, ft] of s.flash) if (ft > t && overlaps(fp, p)) t = ft;
    return t;
  }
}
