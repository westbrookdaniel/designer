import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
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

  test("react entry is served", async () => {
    const res = await j("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('id="root"');
  });

  test("SPA routes accept trailing slashes", async () => {
    expect((await j("/archive/")).status).toBe(200);
    expect((await j("/canvas/getting-started/")).status).toBe(200);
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
    const current = await j("/api/design?canvas=pricing");
    await j("/api/design?canvas=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": current.headers.get("etag")! },
      body: JSON.stringify({
        version: 1,
        boards: [{ id: "b1", name: "Hero", file: "hero.html", x: 0, y: 0, w: 800, h: 600 }],
        notes: [{ id: "n1", x: 0, y: 0, text: "note" }],
      }),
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

  test("GET and PUT expose revisions and reject stale replacements", async () => {
    const first = await j("/api/design?canvas=pricing");
    const firstEtag = first.headers.get("etag");
    expect(firstEtag).toMatch(/^"[a-f0-9]{64}"$/);
    const design = await first.json();
    design.notes.push({ id: "revision-note", x: 1, y: 2, text: "fresh" });

    const replaced = await j("/api/design?canvas=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": firstEtag! },
      body: JSON.stringify(design),
    });
    expect(replaced.status).toBe(200);
    const nextEtag = replaced.headers.get("etag");
    expect(nextEtag).not.toBe(firstEtag);

    const stale = await j("/api/design?canvas=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": firstEtag! },
      body: JSON.stringify(design),
    });
    expect(stale.status).toBe(409);
    expect(stale.headers.get("etag")).toBe(nextEtag);
    expect((await (await j("/api/design?canvas=pricing")).json()).notes).toHaveLength(2);
    const weak = await j("/api/design?canvas=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": `W/${nextEtag}` },
      body: JSON.stringify(design),
    });
    expect(weak.status).toBe(409);
    const multi = await j("/api/design?canvas=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": `"stale", ${nextEtag}` },
      body: JSON.stringify(design),
    });
    expect(multi.status).toBe(200);
    const unchanged = await j("/api/design?canvas=pricing", { headers: { "if-none-match": `W/${multi.headers.get("etag")}` } });
    expect(unchanged.status).toBe(304);
  });

  test("typed design operations apply to the latest document", async () => {
    const moved = post("/api/design/operations?canvas=pricing", {
      operations: [{ type: "move", id: "b1", x: 120, y: 240 }],
    });
    const added = post("/api/design/ops?canvas=pricing", {
      operations: [{
        type: "add-note",
        note: { id: "latest-note", x: 4, y: 5, w: 240, text: "latest" },
      }],
    });
    expect((await moved).status).toBe(200);
    expect((await added).status).toBe(200);

    const doc = await (await j("/api/design?canvas=pricing")).json();
    expect(doc.boards.find((board: any) => board.id === "b1").x).toBe(120);
    expect(doc.notes.find((note: any) => note.id === "latest-note").text).toBe("latest");

    const updated = await post("/api/design/operations?canvas=pricing", {
      ops: [{ type: "update-note", id: "latest-note", patch: { text: "updated" } }],
    });
    expect(updated.status).toBe(200);
    const deleted = await post("/api/design/operations?canvas=pricing", {
      operations: [{ type: "delete", id: "latest-note" }],
    });
    expect(deleted.status).toBe(200);
    expect((await (await j("/api/design?canvas=pricing")).json()).notes).toHaveLength(2);
  });

  test("missing boards render the styled not-found page", async () => {
    const res = await j("/boards/ghost.html?canvas=pricing");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Board not found");
  });

  test("board routes require regular files and escape generated HTML", async () => {
    mkdirSync(join(process.cwd(), "canvases", "pricing", "boards", "folder.html"), { recursive: true });
    expect((await j("/boards/folder.html?canvas=pricing")).status).toBe(404);

    const created = await (await post("/api/canvases", { name: "Escaped" })).json();
    const id = created.canvas.id;
    await post(`/api/board?canvas=${id}`, { name: "<img src=x>", w: 500, h: 400 });
    const board = await j(`/boards/img-src-x.html?canvas=${id}`);
    expect(await board.text()).toContain("&lt;img src=x&gt;");
    expect((await j(`/boards/img-src-x.html?canvas=${id}`)).status).toBe(200);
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
    expect(docRes.status).toBe(404);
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

    const wrongLocalPort = await j("/api/canvases", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:1" },
      body: JSON.stringify({ name: "wrong-port" }),
    });
    expect(wrongLocalPort.status).toBe(403);

    const local = await j("/api/canvases", {
      method: "POST",
      headers: { "content-type": "application/json", origin: new URL(base).origin },
      body: JSON.stringify({ name: "local" }),
    });
    expect(local.status).toBe(200);
  });

  test("supplied invalid canvas ids never fall back", async () => {
    expect((await j("/api/design?canvas=missing")).status).toBe(404);
    expect((await j("/boards/ghost.html?canvas=missing")).status).toBe(404);
    expect((await put("/api/design?canvas=missing", { boards: [], notes: [] })).status).toBe(404);
    expect((await post("/api/board?canvas=missing", { name: "X" })).status).toBe(404);
  });

  test("corrupt persisted design data is reported instead of emptied", async () => {
    const path = join(process.cwd(), "canvases", "pricing", "design.json");
    writeFileSync(path, "{broken");
    expect((await j("/api/design?canvas=pricing")).status).toBe(500);
    expect(readFileSync(path, "utf8")).toBe("{broken");
  });

  test("only one server owns a project", async () => {
    const { serve } = await import("../src/server");
    expect(() => serve(false, 0)).toThrow(/already owns/);
  });

  test("unknown routes return json errors", async () => {
    const res = await j("/api/nope");
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBeTruthy();
  });
});
