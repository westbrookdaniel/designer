// Typed API client. Mutating requests carry the session origin so SSE
// echoes can be filtered by the originating tab.

import type { DesignDoc, DesignOperation } from "./types";

export const SESSION = crypto.randomUUID();

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    const text = await res.text();
    let data: unknown;
    try { data = JSON.parse(text); } catch { /* keep the raw response */ }
    const message = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : text;
    throw new ApiError(res.status, `${res.status} ${message}`, data);
  }
  return res.json() as Promise<T>;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json", "x-designer-origin": SESSION },
  body: JSON.stringify(body),
});

// ---- registry ----
export interface NoteSummary {
  x: number;
  y: number;
  w: number;
  color: string;
}

export interface CanvasSummary {
  id: string;
  name: string;
  color: string;
  pinned: boolean;
  archived: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
  boards: Array<{ x: number; y: number; w: number; h: number }>;
  notes: NoteSummary[];
  notesCount: number;
}

export const fetchRegistry = () =>
  request<{ version: 1; canvases: CanvasSummary[] }>("/api/registry");

export const createCanvas = (name: string) =>
  request<{ ok: true; canvas: CanvasSummary }>("/api/canvases", json("POST", { name }));

export const patchCanvas = (id: string, body: Record<string, unknown>) =>
  request<{ ok: true }>(`/api/canvas/${encodeURIComponent(id)}`, json("PATCH", body));

export const duplicateCanvas = (id: string) =>
  request<{ ok: true; canvas: CanvasSummary }>(`/api/canvas/${encodeURIComponent(id)}/duplicate`, {
    method: "POST",
    headers: { "x-designer-origin": SESSION },
  });

export const deleteCanvasForever = (id: string) =>
  request<{ ok: true }>(`/api/canvas/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "x-designer-origin": SESSION },
  });

export const emptyArchive = () =>
  request<{ ok: true; deleted: number }>("/api/archive/empty", {
    method: "POST",
    headers: { "x-designer-origin": SESSION },
  });

// ---- design docs ----
export interface DesignSnapshot {
  design: DesignDoc;
  revision: string;
}

export const fetchDesign = async (canvasId: string): Promise<DesignSnapshot> => {
  const res = await fetch(`/api/design?canvas=${encodeURIComponent(canvasId)}`);
  if (!res.ok) throw new ApiError(res.status, `${res.status} ${await res.text()}`);
  const design = await res.json() as DesignDoc;
  const headerRevision = res.headers.get("x-designer-revision") ?? res.headers.get("etag");
  const revision = headerRevision?.replace(/^W\//, "").replace(/^"|"$/g, "") ?? "";
  return { design, revision };
};

/** Persist the engine's working doc. origin lets other tabs ignore our echo. */
export const saveDesign = (canvasId: string, doc: DesignDoc, revision?: string) =>
  request<{ ok: true; revision: string }>(`/api/design?canvas=${encodeURIComponent(canvasId)}`, {
    ...json("PUT", doc),
    headers: {
      "content-type": "application/json",
      "x-designer-origin": SESSION,
      ...(revision ? { "if-match": `"${revision}"` } : {}),
    },
  });

export const applyDesignOperations = (canvasId: string, operations: DesignOperation[]) =>
  request<{ ok: true; design: DesignDoc; revision: string }>(
    `/api/design/operations?canvas=${encodeURIComponent(canvasId)}`,
    json("POST", { operations }),
  );

export const upsertBoard = (canvasId: string, name: string, w = 1440, h = 900) =>
  request<{ ok: true; file: string }>(`/api/board?canvas=${encodeURIComponent(canvasId)}`, json("POST", { name, w, h }));
