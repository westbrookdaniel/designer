// Types + runtime validation. Agents hand-edit design.json and registry.json,
// so every load passes through normalize*.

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Coerce unknown input into a valid DesignDoc. Never throws. */
export function normalizeDesign(raw: unknown): DesignDoc {
  const record = isRecord(raw) ? raw : null;
  const boards: unknown[] = Array.isArray(record?.boards) ? record.boards : [];
  const notes: unknown[] = Array.isArray(record?.notes) ? record.notes : [];
  return {
    version: 1,
    boards: boards.map((value, i) => {
      const board = isRecord(value) ? value : {};
      return {
        id: str(board.id, `board_${i}_${uid("x")}`),
        name: str(board.name, `Board ${i + 1}`),
        file: str(board.file, "").replace(/[\/\\]/g, ""),
        x: num(board.x, 0),
        y: num(board.y, 0),
        w: Math.min(Math.max(num(board.w, 1440), 40), 8000),
        h: Math.min(Math.max(num(board.h, 900), 40), 8000),
      };
    }).filter((b) => b.file),
    notes: notes.map((value, i) => {
      const note = isRecord(value) ? value : {};
      return {
        id: str(note.id, `note_${i}_${uid("x")}`),
        x: num(note.x, 0),
        y: num(note.y, 0),
        ...(Number.isFinite(Number(note.w)) ? { w: num(note.w, 240) } : {}),
        text: typeof note.text === "string" ? note.text : "",
        color: typeof note.color === "string" ? note.color : undefined,
      };
    }),
  };
}

/** Validate a doc coming in over PUT — stricter than normalize. */
export function isValidDesignBody(raw: unknown): boolean {
  if (!isRecord(raw) || !Array.isArray(raw.boards) || !Array.isArray(raw.notes)) return false;
  return (
    raw.boards.every((board) => isRecord(board) &&
      typeof board.id === "string" &&
      typeof board.name === "string" &&
      typeof board.file === "string" &&
      typeof board.x === "number" && Number.isFinite(board.x) &&
      typeof board.y === "number" && Number.isFinite(board.y) &&
      typeof board.w === "number" && Number.isFinite(board.w) &&
      typeof board.h === "number" && Number.isFinite(board.h)) &&
    raw.notes.every((note) => isRecord(note) &&
      typeof note.id === "string" &&
      typeof note.x === "number" && Number.isFinite(note.x) &&
      typeof note.y === "number" && Number.isFinite(note.y) &&
      typeof note.text === "string" &&
      (note.w === undefined || (typeof note.w === "number" && Number.isFinite(note.w))) &&
      (note.color === undefined || typeof note.color === "string"))
  );
}

/** Coerce unknown input into a valid Registry. Never throws. */
export function normalizeRegistry(raw: unknown): Registry {
  const record = isRecord(raw) ? raw : null;
  const canvases: unknown[] = Array.isArray(record?.canvases) ? record.canvases : [];
  return {
    version: 1,
    canvases: canvases.map((value, i) => {
      const canvas = isRecord(value) ? value : {};
      return {
        id: str(canvas.id, `canvas_${i}`),
        name: str(canvas.name, `Canvas ${i + 1}`),
        color: str(canvas.color, CANVAS_COLORS[i % CANVAS_COLORS.length]),
        pinned: canvas.pinned === true,
        archived: canvas.archived === true,
        order: num(canvas.order, i),
        createdAt: num(canvas.createdAt, Date.now()),
        updatedAt: num(canvas.updatedAt, Date.now()),
      };
    }).filter((c) => /^[a-z0-9-]+$/.test(c.id)),
  };
}
