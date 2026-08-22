// Canvas domain operations. Each op runs inside the store's mutation queue,
// emits its own events via a callback, and returns plain data for HTTP handlers.

import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  canvasDir,
  deleteCanvasDir,
  designFile,
  loadRegistry,
  loadDesign,
  mutateDesign,
  mutateRegistry,
  saveDesign,
  writeBoardFile,
} from "./store";
import { CANVAS_COLORS, normalizeDesign, slug, uid, type Board, type CanvasMeta, type DesignDoc } from "./schema";

export interface Events {
  registryChanged(): void;
  designChanged(canvasId: string): void;
  boardChanged(canvasId: string, file: string): void;
}

let events: Events = {
  registryChanged() {},
  designChanged() {},
  boardChanged() {},
};

export function setEvents(e: Events): void {
  events = e;
}

// ---- queries ----
export function getRegistryWithSummaries() {
  const reg = loadRegistry();
  return reg.canvases.map((c) => {
    const doc = loadDesign(c.id);
    return {
      ...c,
      boards: doc.boards.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
      notesCount: doc.notes.length,
    };
  });
}

/** Explicit canvas id required; returns null when unknown. */
export function canvasExists(id: string): boolean {
  return loadRegistry().canvases.some((c) => c.id === id);
}

export function defaultCanvasId(): string | null {
  const first = loadRegistry()
    .canvases.filter((c) => !c.archived)
    .sort((a, b) => a.order - b.order)[0];
  return first?.id ?? null;
}

// ---- mutations ----
export async function createCanvas(name: string): Promise<CanvasMeta> {
  const meta = await mutateRegistry((reg) => {
    let id = slug(name);
    while (existsSync(canvasDir(id))) id = `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`;
    mkdirSync(boardsDir(id), { recursive: true });
    const m: CanvasMeta = {
      id,
      name,
      color: CANVAS_COLORS[reg.canvases.filter((c) => !c.archived).length % CANVAS_COLORS.length],
      pinned: false,
      archived: false,
      order: reg.canvases.length,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    reg.canvases.push(m);
    return m;
  });
  events.registryChanged();
  return meta;
}

function boardsDir(id: string): string {
  return join(canvasDir(id), "boards");
}

export async function patchCanvas(
  id: string,
  body: { name?: unknown; pinned?: unknown; archived?: unknown; order?: unknown }
): Promise<CanvasMeta | null> {
  const meta = await mutateRegistry((reg) => {
    const m = reg.canvases.find((c) => c.id === id);
    if (!m) return null;
    if (typeof body.name === "string" && body.name.trim()) m.name = body.name.trim().slice(0, 60);
    if (typeof body.pinned === "boolean") m.pinned = body.pinned;
    if (typeof body.archived === "boolean") {
      m.archived = body.archived;
      if (body.archived) m.pinned = false;
    }
    if (typeof body.order === "number" && Number.isFinite(body.order)) m.order = body.order;
    if (Array.isArray(body.order)) {
      body.order.forEach((cid, i) => {
        const c = reg.canvases.find((x) => x.id === cid);
        if (c) c.order = i;
      });
    }
    return m;
  });
  events.registryChanged();
  return meta;
}

export async function duplicateCanvas(id: string): Promise<CanvasMeta | null> {
  const srcMeta = loadRegistry().canvases.find((c) => c.id === id);
  if (!srcMeta) return null;
  const srcDoc = loadDesign(id);
  const copy = await createCanvas(`${srcMeta.name} copy`);
  // copy board files into the new canvas dir
  const srcBoards = boardsDir(id);
  if (existsSync(srcBoards)) {
    for (const f of readdirSync(srcBoards)) {
      writeBoardFile(copy.id, f, readFileSync(join(srcBoards, f), "utf8"));
    }
  }
  const docCopy: DesignDoc = normalizeDesign(JSON.parse(JSON.stringify(srcDoc)));
  for (const b of docCopy.boards) b.id = uid("board");
  for (const n of docCopy.notes) n.id = uid("note");
  await saveDesign(copy.id, docCopy);
  events.registryChanged();
  return copy;
}

export async function deleteCanvasForever(id: string): Promise<void> {
  await mutateRegistry((reg) => {
    reg.canvases = reg.canvases.filter((c) => c.id !== id);
  });
  await deleteCanvasDir(id);
  events.registryChanged();
}

export async function emptyArchive(): Promise<number> {
  const doomed = loadRegistry().canvases.filter((c) => c.archived);
  await mutateRegistry((reg) => {
    reg.canvases = reg.canvases.filter((c) => !c.archived);
  });
  for (const c of doomed) await deleteCanvasDir(c.id);
  events.registryChanged();
  return doomed.length;
}

// ---- board ops ----
export function nextBoardFile(doc: DesignDoc, name: string): string {
  const base = slug(name);
  let file = `${base}.html`;
  let n = 2;
  while (doc.boards.some((b) => b.file === file)) file = `${base}-${n++}.html`;
  return file;
}

const BOARD_TEMPLATE = (name: string, file: string) =>
  `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<style>\n  * { margin: 0; box-sizing: border-box; }\n  body { font-family: ui-sans-serif, system-ui, sans-serif; padding: 48px; color: #111; }\n</style>\n</head>\n<body>\n  <h1>${name}</h1>\n  <p>Edit this artboard's HTML to design it.</p>\n</body>\n</html>\n`;

/** Create or resize (by name) an artboard inside a canvas. */
export async function upsertBoard(
  canvasId: string,
  name: string,
  w: number,
  h: number
): Promise<Board | null> {
  const clamp = (v: number, def: number) => Math.min(Math.max(Number(v) || def, 40), 8000);
  const width = clamp(w, 1440);
  const height = clamp(h, 900);
  const cleanName = String(name || "Untitled").trim().slice(0, 60);

  const board = await mutateDesign(canvasId, (doc) => {
    let b = doc.boards.find((x) => x.name === cleanName);
    if (b) {
      b.w = width;
      b.h = height;
    } else {
      const file = nextBoardFile(doc, cleanName);
      writeBoardFile(canvasId, file, BOARD_TEMPLATE(cleanName, file));
      const maxY = doc.boards.reduce((m, x) => Math.max(m, x.y + x.h), 0);
      b = { id: uid("board"), name: cleanName, file, x: 0, y: maxY + 120, w: width, h: height };
      doc.boards.push(b);
    }
    return b;
  });
  events.designChanged(canvasId);
  events.registryChanged();
  return board ?? null;
}
