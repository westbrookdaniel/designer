// Per-design undo/redo, persisted so a reload does not throw the stacks away.
//
// This is a convenience for the person at the browser, not part of the design
// format: it lives under .designer/ (outside the watched designs/ tree, and
// gitignored) and nothing else in the system reads it.

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, projectRoot } from "./store";

export type HistoryEntry =
  | { kind: "doc"; doc: string }
  | { kind: "board"; boardId: string; file: string; html: string };

export interface HistoryFile {
  version: 1;
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

/** Board snapshots dominate the size, so both a count and a byte cap apply. */
export const MAX_ENTRIES = 100;
export const MAX_BYTES = 4_000_000;

export function historyFile(designId: string): string {
  return join(projectRoot(), ".designer", "history", `${designId}.json`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isEntry(value: unknown): value is HistoryEntry {
  if (!isRecord(value)) return false;
  if (value.kind === "doc") return typeof value.doc === "string";
  if (value.kind === "board") {
    return typeof value.boardId === "string"
      && typeof value.file === "string"
      && value.file === value.file.replace(/[\/\\]/g, "")
      && typeof value.html === "string";
  }
  return false;
}

function entries(value: unknown): HistoryEntry[] {
  return Array.isArray(value) ? value.filter(isEntry) : [];
}

const sizeOf = (file: HistoryFile): number => JSON.stringify(file).length;

/**
 * Keep the newest entries within both caps. Undo is the more valuable stack,
 * so redo is shed first and only then are the oldest undo entries dropped.
 */
export function trimHistory(file: HistoryFile): HistoryFile {
  const trimmed: HistoryFile = {
    version: 1,
    undo: file.undo.slice(-MAX_ENTRIES),
    redo: file.redo.slice(-MAX_ENTRIES),
  };
  while (sizeOf(trimmed) > MAX_BYTES && trimmed.redo.length) trimmed.redo.shift();
  while (sizeOf(trimmed) > MAX_BYTES && trimmed.undo.length) trimmed.undo.shift();
  return trimmed;
}

export function normalizeHistory(raw: unknown): HistoryFile {
  const record = isRecord(raw) ? raw : {};
  return trimHistory({ version: 1, undo: entries(record.undo), redo: entries(record.redo) });
}

export function loadHistory(designId: string): HistoryFile {
  let text: string;
  try {
    text = readFileSync(historyFile(designId), "utf8");
  } catch {
    return { version: 1, undo: [], redo: [] };
  }
  try {
    return normalizeHistory(JSON.parse(text));
  } catch {
    // A corrupt history file is never worth failing a design load over.
    return { version: 1, undo: [], redo: [] };
  }
}

export function saveHistory(designId: string, raw: unknown): HistoryFile {
  const file = normalizeHistory(raw);
  atomicWrite(historyFile(designId), JSON.stringify(file));
  return file;
}

export function deleteHistory(designId: string): void {
  rmSync(historyFile(designId), { force: true });
}
