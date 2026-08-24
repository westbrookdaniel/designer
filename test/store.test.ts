import { describe, test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// store.ts resolves paths lazily via setProjectRoot — safe to import once.
import {
  setProjectRoot,
  loadRegistry,
  loadLayout,
  saveLayout,
  mutateLayout,
  mutateRegistry,
  registryFile,
  layoutFile,
  changedExternally,
  boardExists,
  writeBoardFile,
} from "../src/store";

function newProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "designer-store-"));
  mkdirSync(join(dir, "designs", "main"), { recursive: true });
  writeFileSync(
    join(dir, "registry.json"),
    JSON.stringify({
      version: 1,
      designs: [
        { id: "main", name: "Main", color: "#4a9eff", pinned: false, archived: false, order: 0, createdAt: 1, updatedAt: 1 },
      ],
    })
  );
  writeFileSync(
    join(dir, "designs", "main", "layout.json"),
    JSON.stringify({ version: 1, boards: [{ id: "b1", name: "A", file: "a.html", x: 0, y: 0, w: 100, h: 100 }], notes: [] })
  );
  setProjectRoot(dir);
  return dir;
}

describe("store", () => {
  beforeEach(() => newProject());

  test("loadLayout rejects corrupt json instead of returning empty data", () => {
    writeFileSync(layoutFile("main"), "{not json!!");
    expect(() => loadLayout("main")).toThrow();
    expect(readFileSync(layoutFile("main"), "utf8")).toBe("{not json!!");
  });

  test("loadLayout rejects valid JSON with the wrong document shape", () => {
    writeFileSync(layoutFile("main"), "null");
    expect(() => loadLayout("main")).toThrow();
    writeFileSync(layoutFile("main"), JSON.stringify({ boards: [], notes: "wrong" }));
    expect(() => loadLayout("main")).toThrow();
    writeFileSync(layoutFile("main"), JSON.stringify({ boards: [{ file: "a.html" }], notes: [] }));
    expect(() => loadLayout("main")).toThrow();
  });

  test("loadRegistry rejects valid JSON with the wrong registry shape", () => {
    writeFileSync(registryFile(), "{}");
    expect(() => loadRegistry()).toThrow();
  });

  test("saveLayout writes atomically and leaves no tmp files behind", async () => {
    await saveLayout("main", { version: 1, boards: [], notes: [] });
    const raw = readFileSync(layoutFile("main"), "utf8");
    expect(JSON.parse(raw).boards).toEqual([]);
    expect(existsSync(layoutFile("main") + ".tmp-" + process.pid)).toBe(false);
  });

  test("mutateLayout serializes read-modify-write (no lost updates)", async () => {
    // fire 50 concurrent appends; every mutation must see the previous one
    await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        mutateLayout("main", (doc) => {
          doc.notes.push({ id: `n${i}`, x: i, y: 0, text: String(i) });
        })
      )
    );
    const doc = loadLayout("main");
    expect(doc.notes).toHaveLength(50);
    expect(new Set(doc.notes.map((n) => n.id)).size).toBe(50);
  });

  test("mutateRegistry serializes concurrent mutations", async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        mutateRegistry((reg) => {
          reg.designs.push({
            id: `c${i}`, name: `C${i}`, color: "#fff", pinned: false, archived: false,
            order: i, createdAt: 1, updatedAt: 1,
          });
        })
      )
    );
    expect(loadRegistry().designs).toHaveLength(21);
  });

  test("changedExternally distinguishes self-writes from external edits", async () => {
    const path = layoutFile("main");
    await saveLayout("main", { version: 1, boards: [], notes: [] });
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
