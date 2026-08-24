// Canvas domain operations. Every multi-step mutation runs inside ONE
// runExclusive lock (no nested enqueueing), then emits origin-tagged events.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  canvasDir,
  loadRegistry,
  loadDesign,
  runExclusive,
  saveRegistryRaw,
  saveDesign,
  writeBoardFile,
  mutateDesign,
} from "./store";
import { CANVAS_COLORS, normalizeDesign, slug, uid, type Board, type CanvasMeta, type DesignDoc } from "./schema";

export interface Events {
  registryChanged(origin?: string): void;
  designChanged(canvasId: string, origin?: string): void;
}

let events: Events = {
  registryChanged() {},
  designChanged() {},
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
      notes: doc.notes.map((n) => ({ x: n.x, y: n.y, w: n.w || 240, color: n.color || "#fde047" })),
      notesCount: doc.notes.length,
    };
  });
}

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
export async function createCanvas(name: string, origin?: string): Promise<CanvasMeta> {
  const meta = await runExclusive((): CanvasMeta => {
    const reg = loadRegistry();
    let id = slug(name);
    while (existsSync(canvasDir(id))) id = `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`;
    mkdirSync(join(canvasDir(id), "boards"), { recursive: true });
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
    saveRegistryRaw(reg);
    return m;
  });
  events.registryChanged(origin);
  return meta;
}

export async function patchCanvas(
  id: string,
  body: { name?: unknown; pinned?: unknown; archived?: unknown; order?: unknown },
  origin?: string
): Promise<CanvasMeta | null> {
  const meta = await runExclusive((): CanvasMeta | null => {
    const reg = loadRegistry();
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
    saveRegistryRaw(reg);
    return m;
  });
  events.registryChanged(origin);
  return meta;
}

export async function duplicateCanvas(id: string, origin?: string): Promise<CanvasMeta | null> {
  const copy = await runExclusive((): CanvasMeta | null => {
    const srcMeta = loadRegistry().canvases.find((c) => c.id === id);
    if (!srcMeta) return null;

    // allocate the copy in the same lock so no writer interleaves
    const reg = loadRegistry();
    let cid = slug(`${srcMeta.name} copy`);
    while (existsSync(canvasDir(cid))) cid = `${slug(`${srcMeta.name} copy`)}-${Math.random().toString(36).slice(2, 6)}`;
    mkdirSync(join(canvasDir(cid), "boards"), { recursive: true });
    const meta: CanvasMeta = {
      id: cid,
      name: `${srcMeta.name} copy`,
      color: CANVAS_COLORS[reg.canvases.filter((c) => !c.archived).length % CANVAS_COLORS.length],
      pinned: false,
      archived: false,
      order: reg.canvases.length,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    reg.canvases.push(meta);
    saveRegistryRaw(reg);

    // copy board files + design doc while still locked
    const srcBoards = join(canvasDir(id), "boards");
    if (existsSync(srcBoards)) {
      for (const f of readdirSync(srcBoards)) {
        writeBoardFile(cid, f, readFileSync(join(srcBoards, f), "utf8"));
      }
    }
    const docCopy: DesignDoc = normalizeDesign(JSON.parse(JSON.stringify(loadDesign(id))));
    for (const b of docCopy.boards) b.id = uid("board");
    for (const n of docCopy.notes) n.id = uid("note");
    saveDesign(cid, docCopy);

    return meta;
  });
  events.registryChanged(origin);
  return copy;
}

/** Delete a canvas directory + its registry entry atomically.
 *  Returns false when the canvas isn't registered (guards rm of stray dirs). */
export async function deleteCanvasForever(id: string, origin?: string): Promise<boolean> {
  const existed = await runExclusive(() => {
    const reg = loadRegistry();
    if (!reg.canvases.some((c) => c.id === id)) return false;
    reg.canvases = reg.canvases.filter((c) => c.id !== id);
    saveRegistryRaw(reg);
    const dir = canvasDir(id);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    return true;
  });
  if (existed) events.registryChanged(origin);
  return existed;
}

export async function emptyArchive(origin?: string): Promise<number> {
  const doomed = await runExclusive(() => {
    const reg = loadRegistry();
    const list = reg.canvases.filter((c) => c.archived);
    reg.canvases = reg.canvases.filter((c) => !c.archived);
    saveRegistryRaw(reg);
    for (const c of list) {
      const dir = canvasDir(c.id);
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    }
    return list.length;
  });
  events.registryChanged(origin);
  return doomed;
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
  h: number,
  origin?: string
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
  events.designChanged(canvasId, origin);
  events.registryChanged(origin);
  return board ?? null;
}
