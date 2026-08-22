// API client + registry-derived helpers.

import { S, SESSION } from "./util.js";

export async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}

export const jsonOpts = (method, body) => ({
  method,
  headers: { "content-type": "application/json", "x-designer-origin": SESSION },
  body: JSON.stringify(body),
});

export async function fetchRegistry() {
  const r = await api("/api/registry");
  S.registry = r.canvases;
  return r.canvases;
}

export function currentCanvasMeta() {
  return S.registry.find((c) => c.id === S.canvasId) || null;
}

export function pickDefaultCanvas() {
  const saved = localStorage.getItem("designer.canvas");
  if (saved && S.registry.some((c) => c.id === saved)) return saved;
  const first = S.registry.filter((c) => !c.archived).sort((a, b) => a.order - b.order)[0];
  return first?.id ?? null;
}

/** Pinned canvases first, then the rest, both by order. */
export function sortedCanvases() {
  const live = S.registry.filter((c) => !c.archived);
  return [
    ...live.filter((c) => c.pinned).sort((a, b) => a.order - b.order),
    ...live.filter((c) => !c.pinned).sort((a, b) => a.order - b.order),
  ];
}

export async function patchCanvas(id, body) {
  await api(`/api/canvas/${id}`, jsonOpts("PATCH", body));
  await fetchRegistry();
}

export async function createCanvas(name) {
  const r = await api("/api/canvases", jsonOpts("POST", { name }));
  await fetchRegistry();
  return r.canvas;
}
