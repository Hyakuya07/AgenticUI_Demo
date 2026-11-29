// Tiny AG-UI HTTP client: POST RunAgentInput, read the SSE event stream.
// (Equivalent to @ag-ui/client's HttpAgent, without needing Node or a bundler.)

export async function runAgent({ url, threadId, runId, messages, state, forwardedProps, onEvent, signal }) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ threadId, runId, messages, state: state ?? {}, tools: [], context: [], forwardedProps }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`AG-UI endpoint returned HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = frame.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (data) onEvent(JSON.parse(data));
    }
  }
}

export function applyPatch(doc, ops) {
  const out = structuredClone(doc ?? {});
  for (const op of ops) {
    const keys = op.path.split("/").slice(1);
    let cur = out;
    keys.slice(0, -1).forEach((k) => { cur = cur[k] ??= {}; });
    const last = keys[keys.length - 1];
    if (op.op === "remove") delete cur[last]; else cur[last] = op.value;
  }
  return out;
}
