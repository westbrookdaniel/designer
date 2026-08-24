import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let base: string;
let stop: () => void;

const j = (path: string, opts?: any) => fetch(`${base}${path}`, opts);
const post = (path: string, body?: any) =>
  j(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
const put = (path: string, body?: any) =>
  j(path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
const patch = (path: string, body: any) =>
  j(path, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  process.chdir(mkdtempSync(join(tmpdir(), "designer-api-")));
  const { serve } = await import("../src/server");
  const handle = serve(false, 0);
  base = handle.url;
  stop = handle.stop;
});

afterAll(() => stop());

describe("api", () => {
  test("scaffold creates a registry with one sample canvas", async () => {
    const res = await j("/api/registry");
    const reg = await res.json();
    expect(reg.canvases.length).toBe(1);
    expect(reg.canvases[0].boards.length).toBe(0); // canvases start empty
  });

  test("static assets are served", async () => {
    expect((await j("/")).status).toBe(200);
    expect((await j("/main.js")).status).toBe(200);
    expect((await j("/vendor/lucide.min.js")).status).toBe(200);
  });

  test("mutations require an explicit canvas param", async () => {
    expect((await put("/api/design", { boards: [], notes: [] })).status).toBe(400);
    expect((await post("/api/board", { name: "X" })).status).toBe(400);
    // reads may fall back to default
    expect((await j("/api/design")).status).toBe(200);
  });

  test("canvas CRUD round-trip", async () => {
    const created = await (await post("/api/canvases", { name: "Pricing" })).json();
    const id = created.canvas.id;
    expect(id).toBe("pricing");

    let reg = await (await j("/api/registry")).json();
    expect(reg.canvases.some((c: any) => c.id === id)).toBe(true);

    const pinned = await (await patch(`/api/canvas/${id}`, { pinned: true, name: "Pricing v2" })).json();
    expect(pinned.canvas.pinned).toBe(true);
    expect(pinned.canvas.name).toBe("Pricing v2");

    expect((await patch("/api/canvas/nope", { pinned: true })).status).toBe(404);
  });

  test("duplicate copies design + board files", async () => {
    await post("/api/board?canvas=pricing", { name: "Hero", w: 800, h: 600 }); // creates hero.html
    await put("/api/design?canvas=pricing", {
      version: 1,
      boards: [{ id: "b1", name: "Hero", file: "hero.html", x: 0, y: 0, w: 800, h: 600 }],
      notes: [{ id: "n1", x: 0, y: 0, text: "note" }],
    });

    const dup = await (await post("/api/canvas/pricing/duplicate")).json();
    expect(dup.ok).toBe(true);

    const doc = await (await j("/api/design?canvas=" + dup.canvas.id)).json();
    expect(doc.boards).toHaveLength(1);
    expect(doc.boards[0].id).not.toBe("b1"); // ids regenerated
    expect(doc.notes).toHaveLength(1);

    const html = await j(`/boards/hero.html?canvas=${dup.canvas.id}`);
    expect(await html.text()).toContain("<h1>Hero</h1>");
  });

  test("board upsert is idempotent by name and clamps sizes", async () => {
    const r1 = await (await post("/api/board?canvas=pricing", { name: "Hero", w: 500, h: 400 })).json();
    const r2 = await (await post("/api/board?canvas=pricing", { name: "Hero", w: 900, h: 700 })).json();
    expect(r1.file).toBe(r2.file);

    const doc = await (await j("/api/design?canvas=pricing")).json();
    expect(doc.boards.filter((b: any) => b.name === "Hero")).toHaveLength(1);
    expect(doc.boards.find((b: any) => b.name === "Hero").w).toBe(900);
  });

  test("invalid design bodies are rejected without touching disk", async () => {
    expect((await put("/api/design?canvas=pricing", { hello: 1 })).status).toBe(400);
    expect((await put("/api/design?canvas=pricing", null)).status).toBe(400);
    const doc = await (await j("/api/design?canvas=pricing")).json();
    expect(doc.boards.length).toBeGreaterThan(0); // unchanged
  });

  test("missing boards render the styled not-found page", async () => {
    const res = await j("/boards/ghost.html?canvas=pricing");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Board not found");
  });

  test("archive + empty archive delete permanently", async () => {
    const created = await (await post("/api/canvases", { name: "Doomed" })).json();
    const id = created.canvas.id;
    await patch(`/api/canvas/${id}`, { archived: true });

    let reg = await (await j("/api/registry")).json();
    expect(reg.canvases.find((c: any) => c.id === id)?.archived).toBe(true);

    const emptied = await (await post("/api/archive/empty")).json();
    expect(emptied.deleted).toBeGreaterThanOrEqual(1);

    reg = await (await j("/api/registry")).json();
    expect(reg.canvases.find((c: any) => c.id === id)).toBeUndefined();

    const docRes = await j(`/api/design?canvas=${id}`);
    expect(docRes.status).toBe(200); // falls back to default canvas — fine for a read
  });

  test("DELETE only removes registered canvases (protects hand-made dirs)", async () => {
    mkdirSync(join(process.cwd(), "canvases", "draft", "boards"), { recursive: true });
    writeFileSync(join(process.cwd(), "canvases", "draft", "boards", "wip.html"), "<h1>wip</h1>");

    expect((await j("/api/canvas/draft", { method: "DELETE" })).status).toBe(404);
    expect(existsSync(join(process.cwd(), "canvases", "draft"))).toBe(true);

    // registered canvases still delete cleanly
    const c = await (await post("/api/canvases", { name: "Doomed Two" })).json();
    expect((await j(`/api/canvas/${c.canvas.id}`, { method: "DELETE" })).status).toBe(200);
  });

  test("cross-origin mutations are rejected (CSRF), agents unaffected", async () => {
    const evil = await j("/api/canvases", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ name: "evil" }),
    });
    expect(evil.status).toBe(403);

    const local = await j("/api/canvases", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:4517" },
      body: JSON.stringify({ name: "local" }),
    });
    expect(local.status).toBe(200);
  });

  test("unknown routes return json errors", async () => {
    const res = await j("/api/nope");
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBeTruthy();
  });
});
