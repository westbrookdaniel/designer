// Types + runtime validation. Agents hand-edit design.json and registry.json,
// so every load passes through normalize* — malformed input becomes valid data
// instead of a crash downstream.

export interface Board {
  id: string;
  name: string;
  file: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Note {
  id: string;
  x: number;
  y: number;
  w?: number;
  text: string;
  color?: string;
}

export interface DesignDoc {
  version: 1;
  boards: Board[];
  notes: Note[];
}

export interface CanvasMeta {
  id: string;
  name: string;
  color: string;
  pinned: boolean;
  archived: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface Registry {
  version: 1;
  canvases: CanvasMeta[];
}

export const CANVAS_COLORS = ["#4a9eff", "#7ee787", "#e8a33d", "#c678dd", "#ff8fa3", "#5fd4d0"];
export const NOTE_COLORS = ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"];

export function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

export function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || "board"
  );
}

const num = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const str = (v: unknown, fallback: string): string =>
  typeof v === "string" && v.length ? v : fallback;

/** Coerce unknown JSON into a valid DesignDoc. Never throws. */
export function normalizeDesign(raw: any): DesignDoc {
  const boards: Board[] = Array.isArray(raw?.boards) ? raw.boards : [];
  const notes: Note[] = Array.isArray(raw?.notes) ? raw.notes : [];
  return {
    version: 1,
    boards: boards.map((b, i) => ({
      id: str(b?.id, `board_${i}_${uid("x")}`),
      name: str(b?.name, `Board ${i + 1}`),
      file: str(b?.file, "").replace(/[\/\\]/g, ""),
      x: num(b?.x, 0),
      y: num(b?.y, 0),
      w: Math.min(Math.max(num(b?.w, 1440), 40), 8000),
      h: Math.min(Math.max(num(b?.h, 900), 40), 8000),
    })).filter((b) => b.file),
    notes: notes.map((n, i) => ({
      id: str(n?.id, `note_${i}_${uid("x")}`),
      x: num(n?.x, 0),
      y: num(n?.y, 0),
      ...(Number.isFinite(Number(n?.w)) ? { w: num(n?.w, 240) } : {}),
      text: typeof n?.text === "string" ? n.text : "",
      color: typeof n?.color === "string" ? n.color : undefined,
    })),
  };
}

/** Validate a doc coming in over PUT — stricter than normalize. */
export function isValidDesignBody(raw: any): raw is DesignDoc {
  return (
    !!raw &&
    Array.isArray(raw.boards) &&
    Array.isArray(raw.notes) &&
    raw.boards.every(
      (b: any) => typeof b === "object" && b !== null && typeof b.file === "string"
    )
  );
}

/** Coerce unknown JSON into a valid Registry. Never throws. */
export function normalizeRegistry(raw: any): Registry {
  const canvases: CanvasMeta[] = Array.isArray(raw?.canvases) ? raw.canvases : [];
  return {
    version: 1,
    canvases: canvases.map((c, i) => ({
      id: str(c?.id, `canvas_${i}`),
      name: str(c?.name, `Canvas ${i + 1}`),
      color: str(c?.color, CANVAS_COLORS[i % CANVAS_COLORS.length]),
      pinned: c?.pinned === true,
      archived: c?.archived === true,
      order: num(c?.order, i),
      createdAt: num(c?.createdAt, Date.now()),
      updatedAt: num(c?.updatedAt, Date.now()),
    })).filter((c) => /^[a-z0-9-]+$/.test(c.id)),
  };
}
