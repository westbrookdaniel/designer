import { describe, test, expect, beforeEach } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { setProjectRoot } from "../src/store";
import {
  MAX_ENTRIES,
  deleteHistory,
  historyFile,
  loadHistory,
  normalizeHistory,
  saveHistory,
  trimHistory,
  type HistoryEntry,
} from "../src/history";

function newProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "designer-history-"));
  mkdirSync(join(dir, "designs", "main"), { recursive: true });
  setProjectRoot(dir);
  return dir;
}

const doc = (n: number): HistoryEntry => ({ kind: "doc", doc: `{"n":${n}}` });
const board = (html: string): HistoryEntry => ({ kind: "board", boardId: "b1", file: "hero.html", html });

beforeEach(() => { newProject(); });

describe("storage", () => {
  test("a design with no history reads as empty rather than failing", () => {
    expect(loadHistory("main")).toEqual({ version: 1, undo: [], redo: [] });
  });

  test("round-trips both stacks", () => {
    saveHistory("main", { undo: [doc(1), board("<p>a</p>")], redo: [doc(2)] });
    const loaded = loadHistory("main");
    expect(loaded.undo).toEqual([doc(1), board("<p>a</p>")]);
    expect(loaded.redo).toEqual([doc(2)]);
  });

  test("lives outside the designs tree so the watcher never sees it", () => {
    saveHistory("main", { undo: [doc(1)], redo: [] });
    expect(historyFile("main")).toContain(join(".designer", "history"));
    expect(historyFile("main")).not.toContain(join("designs", "main"));
  });

  test("a corrupt file degrades to empty history", () => {
    saveHistory("main", { undo: [doc(1)], redo: [] });
    writeFileSync(historyFile("main"), "{ not json");
    expect(loadHistory("main")).toEqual({ version: 1, undo: [], redo: [] });
  });

  test("deleting a design takes its history with it", () => {
    saveHistory("main", { undo: [doc(1)], redo: [] });
    expect(existsSync(historyFile("main"))).toBe(true);
    deleteHistory("main");
    expect(existsSync(historyFile("main"))).toBe(false);
  });
});

describe("validation", () => {
  test("discards entries that are not usable history", () => {
    const result = normalizeHistory({
      undo: [doc(1), { kind: "doc" }, { kind: "board", boardId: "b", file: "x.html" }, "nope", null],
      redo: "not an array",
    });
    expect(result.undo).toEqual([doc(1)]);
    expect(result.redo).toEqual([]);
  });

  test("rejects board entries whose file tries to escape the design", () => {
    const escaped = { kind: "board", boardId: "b", file: "../../etc/passwd", html: "<p>x</p>" };
    expect(normalizeHistory({ undo: [escaped], redo: [] }).undo).toEqual([]);
  });
});

describe("caps", () => {
  test("keeps the newest entries once past the count cap", () => {
    const undo = Array.from({ length: MAX_ENTRIES + 25 }, (_, i) => doc(i));
    const trimmed = trimHistory({ version: 1, undo, redo: [] });
    expect(trimmed.undo).toHaveLength(MAX_ENTRIES);
    expect(trimmed.undo[0]).toEqual(doc(25));
    expect(trimmed.undo.at(-1)).toEqual(doc(MAX_ENTRIES + 24));
  });

  test("gives up redo before undo when board snapshots blow the byte cap", () => {
    const heavy = () => board("x".repeat(120_000));
    const trimmed = trimHistory({
      version: 1,
      undo: Array.from({ length: 20 }, heavy),
      redo: Array.from({ length: 20 }, heavy),
    });
    expect(trimmed.undo).toHaveLength(20); // undo is untouched while redo can still pay
    expect(trimmed.redo.length).toBeLessThan(20);
    expect(JSON.stringify(trimmed).length).toBeLessThanOrEqual(4_000_000);
  });

  test("falls back to dropping the oldest undo once redo is exhausted", () => {
    const heavy = () => board("x".repeat(120_000));
    const trimmed = trimHistory({
      version: 1,
      undo: Array.from({ length: 60 }, heavy),
      redo: Array.from({ length: 40 }, heavy),
    });
    expect(trimmed.redo).toHaveLength(0);
    expect(trimmed.undo.length).toBeGreaterThan(0);
    expect(trimmed.undo.length).toBeLessThan(60);
    expect(JSON.stringify(trimmed).length).toBeLessThanOrEqual(4_000_000);
  });

  test("the cap is applied on the way to disk, not just in memory", () => {
    const undo = Array.from({ length: MAX_ENTRIES + 10 }, (_, i) => doc(i));
    expect(saveHistory("main", { undo, redo: [] }).undo).toHaveLength(MAX_ENTRIES);
    expect(loadHistory("main").undo).toHaveLength(MAX_ENTRIES);
  });
});
