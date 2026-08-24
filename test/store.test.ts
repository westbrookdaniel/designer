import { describe, test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// store.ts resolves paths lazily via setProjectRoot — safe to import once.
import {
  setProjectRoot,
  loadRegistry,
  loadDesign,
  saveDesign,
  mutateDesign,
  mutateRegistry,
  registryFile,
  designFile,
  changedExternally,
  boardExists,
  writeBoardFile,
} from "../src/store";

function newProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "designer-store-"));
  mkdirSync(join(dir, "canvases", "main"), { recursive: true });
  writeFileSync(
    join(dir, "registry.json"),
    JSON.stringify({
      version: 1,
      canvases: [
        { id: "main", name: "Main", color: "#4a9eff", pinned: false, archived: false, order: 0, createdAt: 1, updatedAt: 1 },
      ],
    })
  );
  writeFileSync(
    join(dir, "canvases", "main", "design.json"),
    JSON.stringify({ version: 1, boards: [{ id: "b1", name: "A", file: "a.html", x: 0, y: 0, w: 100, h: 100 }], notes: [] })
  );
  setProjectRoot(dir);
  return dir;
}

describe("store", () => {
  beforeEach(() => newProject());

  test("loadDesign rejects corrupt json instead of returning empty data", () => {
    writeFileSync(designFile("main"), "{not json!!");
    expect(() => loadDesign("main")).toThrow();
    expect(readFileSync(designFile("main"), "utf8")).toBe("{not json!!");
  });

  test("loadDesign rejects valid JSON with the wrong document shape", () => {
    writeFileSync(designFile("main"), "null");
    expect(() => loadDesign("main")).toThrow();
    writeFileSync(designFile("main"), JSON.stringify({ boards: [], notes: "wrong" }));
    expect(() => loadDesign("main")).toThrow();
    writeFileSync(designFile("main"), JSON.stringify({ boards: [{ file: "a.html" }], notes: [] }));
    expect(() => loadDesign("main")).toThrow();
  });

  test("loadRegistry rejects valid JSON with the wrong registry shape", () => {
    writeFileSync(registryFile(), "{}");
    expect(() => loadRegistry()).toThrow();
  });

  test("saveDesign writes atomically and leaves no tmp files behind", async () => {
    await saveDesign("main", { version: 1, boards: [], notes: [] });
    const raw = readFileSync(designFile("main"), "utf8");
    expect(JSON.parse(raw).boards).toEqual([]);
    expect(existsSync(designFile("main") + ".tmp-" + process.pid)).toBe(false);
  });

  test("mutateDesign serializes read-modify-write (no lost updates)", async () => {
    // fire 50 concurrent appends; every mutation must see the previous one
    await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        mutateDesign("main", (doc) => {
          doc.notes.push({ id: `n${i}`, x: i, y: 0, text: String(i) });
        })
      )
    );
    const doc = loadDesign("main");
    expect(doc.notes).toHaveLength(50);
    expect(new Set(doc.notes.map((n) => n.id)).size).toBe(50);
  });

  test("mutateRegistry serializes concurrent mutations", async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        mutateRegistry((reg) => {
          reg.canvases.push({
            id: `c${i}`, name: `C${i}`, color: "#fff", pinned: false, archived: false,
            order: i, createdAt: 1, updatedAt: 1,
          });
        })
      )
    );
    expect(loadRegistry().canvases).toHaveLength(21);
  });

  test("changedExternally distinguishes self-writes from external edits", async () => {
    const path = designFile("main");
    await saveDesign("main", { version: 1, boards: [], notes: [] });
    expect(changedExternally(path)).toBe(false); // we wrote it

    // external touch with identical bytes → not a real change
    writeFileSync(path, readFileSync(path, "utf8"));
    expect(changedExternally(path)).toBe(false);

    writeFileSync(path, '{"version":1,"boards":[],"notes":[{"id":"x","x":0,"y":0,"text":"hi"}]}');
    expect(changedExternally(path)).toBe(true);
  });

  test("board files round-trip and existence checks work", () => {
    expect(boardExists("main", "a.html")).toBe(false);
    writeBoardFile("main", "a.html", "<h1>hello</h1>");
    expect(boardExists("main", "a.html")).toBe(true);
    expect(boardExists("main", "..\\..\\evil")).toBe(false);
  });
});
