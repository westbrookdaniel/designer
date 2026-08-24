// Typed API client. Mutating requests carry the session origin so SSE
// echoes can be filtered by the originating tab.

import type { LayoutDoc, LayoutOperation, HistoryFile } from "./types";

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

export interface DesignSummary {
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
  request<{ version: 1; designs: DesignSummary[] }>("/api/registry");

export const createDesign = (name: string) =>
  request<{ ok: true; design: DesignSummary }>("/api/designs", json("POST", { name }));

export const patchDesign = (id: string, body: Record<string, unknown>) =>
  request<{ ok: true }>(`/api/design/${encodeURIComponent(id)}`, json("PATCH", body));

export const duplicateDesign = (id: string) =>
  request<{ ok: true; design: DesignSummary }>(`/api/design/${encodeURIComponent(id)}/duplicate`, {
    method: "POST",
    headers: { "x-designer-origin": SESSION },
  });

export const deleteDesignForever = (id: string) =>
  request<{ ok: true }>(`/api/design/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "x-designer-origin": SESSION },
  });

export const emptyArchive = () =>
  request<{ ok: true; deleted: number }>("/api/archive/empty", {
    method: "POST",
    headers: { "x-designer-origin": SESSION },
  });

// ---- design docs ----
export interface LayoutSnapshot {
  design: LayoutDoc;
  revision: string;
}

export const fetchLayout = async (designId: string): Promise<LayoutSnapshot> => {
  const res = await fetch(`/api/layout?design=${encodeURIComponent(designId)}`);
  if (!res.ok) throw new ApiError(res.status, `${res.status} ${await res.text()}`);
  const design = await res.json() as LayoutDoc;
  const headerRevision = res.headers.get("x-designer-revision") ?? res.headers.get("etag");
  const revision = headerRevision?.replace(/^W\//, "").replace(/^"|"$/g, "") ?? "";
  return { design, revision };
};

/** Persist the engine's working doc. origin lets other tabs ignore our echo. */
export const saveLayout = (designId: string, doc: LayoutDoc, revision?: string) =>
  request<{ ok: true; revision: string }>(`/api/layout?design=${encodeURIComponent(designId)}`, {
    ...json("PUT", doc),
    headers: {
      "content-type": "application/json",
      "x-designer-origin": SESSION,
      ...(revision ? { "if-match": `"${revision}"` } : {}),
    },
  });

export const applyLayoutOperations = (designId: string, operations: LayoutOperation[]) =>
  request<{ ok: true; design: LayoutDoc; revision: string }>(
    `/api/layout/operations?design=${encodeURIComponent(designId)}`,
    json("POST", { operations }),
  );

export const upsertBoard = (designId: string, name: string, w = 1440, h = 900) =>
  request<{ ok: true; file: string }>(`/api/board?design=${encodeURIComponent(designId)}`, json("POST", { name, w, h }));

export const saveBoardHtml = (designId: string, file: string, html: string) =>
  request<{ ok: true }>(
    `/api/board?design=${encodeURIComponent(designId)}`,
    json("PUT", { file, html }),
  );

// ---- editor-local undo/redo ----
export const fetchHistory = (designId: string) =>
  request<HistoryFile>(`/api/history?design=${encodeURIComponent(designId)}`);

export const persistHistory = (designId: string, file: HistoryFile) =>
  request<{ ok: true; undo: number; redo: number }>(
    `/api/history?design=${encodeURIComponent(designId)}`,
    json("PUT", file),
  );
