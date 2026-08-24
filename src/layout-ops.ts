import type { Board, LayoutDoc, Note } from "./schema";

export interface NotePatch {
  x?: number;
  y?: number;
  w?: number;
  text?: string;
  color?: string;
}

export interface BoardPatch {
  name?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export type LayoutOperation =
  | { type: "move"; id: string; x: number; y: number }
  | { type: "resize"; id: string; w: number; h: number }
  | { type: "add-note"; note: Note }
  | { type: "update-note"; id: string; patch: NotePatch }
  | { type: "update-board"; id: string; patch: BoardPatch }
  | { type: "delete"; id: string };

export class InvalidLayoutOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidLayoutOperationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isNote(value: unknown): value is Note {
  if (!isRecord(value)) return false;
  return (
    nonEmptyString(value.id) &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    typeof value.text === "string" &&
    (value.w === undefined || isFiniteNumber(value.w)) &&
    (value.color === undefined || typeof value.color === "string")
  );
}

function parseNotePatch(value: unknown): NotePatch | null {
  if (!isRecord(value)) return null;
  const patch: NotePatch = {};
  let count = 0;
  if (value.x !== undefined) {
    if (!isFiniteNumber(value.x)) return null;
    patch.x = value.x;
    count++;
  }
  if (value.y !== undefined) {
    if (!isFiniteNumber(value.y)) return null;
    patch.y = value.y;
    count++;
  }
  if (value.w !== undefined) {
    if (!isFiniteNumber(value.w)) return null;
    patch.w = value.w;
    count++;
  }
  if (value.text !== undefined) {
    if (typeof value.text !== "string") return null;
    patch.text = value.text;
    count++;
  }
  if (value.color !== undefined) {
    if (typeof value.color !== "string") return null;
    patch.color = value.color;
    count++;
  }
  return count ? patch : null;
}

function parseBoardPatch(value: unknown): BoardPatch | null {
  if (!isRecord(value)) return null;
  const patch: BoardPatch = {};
  let count = 0;
  if (value.name !== undefined) {
    if (typeof value.name !== "string") return null;
    patch.name = value.name;
    count++;
  }
  for (const key of ["x", "y", "w", "h"] as const) {
    const item = value[key];
    if (item === undefined) continue;
    if (!isFiniteNumber(item)) return null;
    patch[key] = item;
    count++;
  }
  return count ? patch : null;
}

function operationType(value: Record<string, unknown>): string | null {
  const type = value.type ?? value.op;
  if (typeof type !== "string") return null;
  switch (type) {
    case "move-board":
    case "move-note":
    case "move_board":
    case "move_note":
      return "move";
    case "resize-board":
    case "resize_board":
      return "resize";
    case "addNote":
    case "create-note":
    case "create_note":
      return "add-note";
    case "updateNote":
      return "update-note";
    case "updateBoard":
      return "update-board";
    case "remove":
    case "remove-item":
    case "remove_item":
      return "delete";
    default:
      return type;
  }
}

/** Parse the wire format once, before entering the mutation queue. */
export function parseLayoutOperations(raw: unknown): LayoutOperation[] | null {
  if (!isRecord(raw)) return null;
  const values = raw.operations ?? raw.ops;
  if (!Array.isArray(values)) return null;
  const operations: LayoutOperation[] = [];

  for (const value of values) {
    if (!isRecord(value)) return null;
    const type = operationType(value);
    const id = nonEmptyString(value.id) ? value.id : null;
    if (!type || (id === null && type !== "add-note" && type !== "add_note")) return null;

    if (type === "move") {
      if (id === null || !isFiniteNumber(value.x) || !isFiniteNumber(value.y)) return null;
      operations.push({ type, id, x: value.x, y: value.y });
    } else if (type === "resize") {
      if (id === null || !isFiniteNumber(value.w) || !isFiniteNumber(value.h)) return null;
      operations.push({ type, id, w: value.w, h: value.h });
    } else if (type === "add-note" || type === "add_note") {
      if (!isNote(value.note)) return null;
      operations.push({ type: "add-note", note: value.note });
    } else if (type === "update-note" || type === "update_note") {
      const patch = parseNotePatch(value.patch ?? value.changes ?? value);
      if (!patch || id === null) return null;
      operations.push({ type: "update-note", id, patch });
    } else if (type === "update-board" || type === "update_board") {
      const patch = parseBoardPatch(value.patch ?? value.changes ?? value);
      if (!patch || id === null) return null;
      operations.push({ type: "update-board", id, patch });
    } else if (type === "delete" || type === "delete-item" || type === "delete_item") {
      if (id === null) return null;
      operations.push({ type: "delete", id });
    } else {
      return null;
    }
  }
  return operations;
}

const clamp = (value: number): number => Math.min(Math.max(value, 40), 8000);

function findBoard(doc: LayoutDoc, id: string): Board {
  const board = doc.boards.find((item) => item.id === id);
  if (!board) throw new InvalidLayoutOperationError(`no board or note named ${id}`);
  return board;
}

function findNote(doc: LayoutDoc, id: string): Note {
  const note = doc.notes.find((item) => item.id === id);
  if (!note) throw new InvalidLayoutOperationError(`no note named ${id}`);
  return note;
}

function findItem(doc: LayoutDoc, id: string): Board | Note {
  return doc.boards.find((item) => item.id === id) ?? findNote(doc, id);
}

/** Apply every operation to the document loaded by mutateLayout. */
export function applyLayoutOperations(doc: LayoutDoc, operations: LayoutOperation[]): void {
  for (const operation of operations) {
    switch (operation.type) {
      case "move": {
        const item = findItem(doc, operation.id);
        item.x = operation.x;
        item.y = operation.y;
        break;
      }
      case "resize": {
        const board = findBoard(doc, operation.id);
        board.w = clamp(operation.w);
        board.h = clamp(operation.h);
        break;
      }
      case "add-note": {
        const existingNote = doc.notes.find((note) => note.id === operation.note.id);
        if (existingNote && JSON.stringify(existingNote) === JSON.stringify(operation.note)) break;
        const duplicate = existingNote || doc.boards.some((board) => board.id === operation.note.id);
        if (duplicate) {
          throw new InvalidLayoutOperationError(`duplicate design item ${operation.note.id}`);
        }
        const note = { ...operation.note };
        if (note.w !== undefined) note.w = clamp(note.w);
        doc.notes.push(note);
        break;
      }
      case "update-note": {
        const note = findNote(doc, operation.id);
        Object.assign(note, operation.patch);
        if (operation.patch.w !== undefined) note.w = clamp(operation.patch.w);
        break;
      }
      case "update-board": {
        const board = findBoard(doc, operation.id);
        Object.assign(board, operation.patch);
        if (operation.patch.w !== undefined) board.w = clamp(operation.patch.w);
        if (operation.patch.h !== undefined) board.h = clamp(operation.patch.h);
        break;
      }
      case "delete": {
        const before = doc.boards.length + doc.notes.length;
        doc.boards = doc.boards.filter((board) => board.id !== operation.id);
        doc.notes = doc.notes.filter((note) => note.id !== operation.id);
        if (doc.boards.length + doc.notes.length === before) {
          throw new InvalidLayoutOperationError(`no board or note named ${operation.id}`);
        }
        break;
      }
      default: {
        const exhaustive: never = operation;
        throw new InvalidLayoutOperationError(`unsupported operation ${exhaustive}`);
      }
    }
  }
}
