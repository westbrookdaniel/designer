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
  test("scaffold creates a registry with one sample design", async () => {
    const res = await j("/api/registry");
    const reg = await res.json();
    expect(reg.designs.length).toBe(1);
    expect(reg.designs[0].boards.length).toBe(0); // designs start empty
  });

  test("react entry is served", async () => {
    const res = await j("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('id="root"');
  });

  test("SPA routes accept trailing slashes", async () => {
    expect((await j("/archive/")).status).toBe(200);
    expect((await j("/design/getting-started/")).status).toBe(200);
  });

  test("mutations require an explicit design param", async () => {
    expect((await put("/api/layout", { boards: [], notes: [] })).status).toBe(400);
    expect((await post("/api/board", { name: "X" })).status).toBe(400);
    // reads may fall back to default
    expect((await j("/api/layout")).status).toBe(200);
  });

  test("design CRUD round-trip", async () => {
    const created = await (await post("/api/designs", { name: "Pricing" })).json();
    const id = created.design.id;
    expect(id).toBe("pricing");

    let reg = await (await j("/api/registry")).json();
    expect(reg.designs.some((c: any) => c.id === id)).toBe(true);

    const pinned = await (await patch(`/api/design/${id}`, { pinned: true, name: "Pricing v2", color: "#123456" })).json();
    expect(pinned.design.pinned).toBe(true);
    expect(pinned.design.name).toBe("Pricing v2");
    expect(pinned.design.color).toBe("#123456");

    const board = await (await post(`/api/board?design=${id}`, { name: "Editable", w: 800, h: 600 })).json();
    expect(board.board.file).toBeTruthy();
    const html = "<!doctype html><html><body><h1 id=\"title\">Editable</h1></body></html>";
    expect((await put(`/api/board?design=${id}`, { file: board.board.file, html })).status).toBe(200);
    expect(await (await j(`/boards/${encodeURIComponent(board.board.file)}?design=${id}`)).text()).toContain('id="title"');

    expect((await patch("/api/design/nope", { pinned: true })).status).toBe(404);
  });

  test("duplicate copies design + board files", async () => {
    await post("/api/board?design=pricing", { name: "Hero", w: 800, h: 600 }); // creates hero.html
    const current = await j("/api/layout?design=pricing");
    await j("/api/layout?design=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": current.headers.get("etag")! },
      body: JSON.stringify({
        version: 1,
        boards: [{ id: "b1", name: "Hero", file: "hero.html", x: 0, y: 0, w: 800, h: 600 }],
        notes: [{ id: "n1", x: 0, y: 0, text: "note" }],
      }),
    });

    const dup = await (await post("/api/design/pricing/duplicate")).json();
    expect(dup.ok).toBe(true);

    const doc = await (await j("/api/layout?design=" + dup.design.id)).json();
    expect(doc.boards).toHaveLength(1);
    expect(doc.boards[0].id).not.toBe("b1"); // ids regenerated
    expect(doc.notes).toHaveLength(1);

    const html = await j(`/boards/hero.html?design=${dup.design.id}`);
    expect(await html.text()).toContain("<h1>Hero</h1>");
  });

  test("board upsert is idempotent by name and clamps sizes", async () => {
    const r1 = await (await post("/api/board?design=pricing", { name: "Hero", w: 500, h: 400 })).json();
    const r2 = await (await post("/api/board?design=pricing", { name: "Hero", w: 900, h: 700 })).json();
    expect(r1.file).toBe(r2.file);

    const doc = await (await j("/api/layout?design=pricing")).json();
    expect(doc.boards.filter((b: any) => b.name === "Hero")).toHaveLength(1);
    expect(doc.boards.find((b: any) => b.name === "Hero").w).toBe(900);
  });

  test("invalid design bodies are rejected without touching disk", async () => {
    expect((await put("/api/layout?design=pricing", { hello: 1 })).status).toBe(400);
    expect((await put("/api/layout?design=pricing", null)).status).toBe(400);
    const doc = await (await j("/api/layout?design=pricing")).json();
    expect(doc.boards.length).toBeGreaterThan(0); // unchanged
  });

  test("GET and PUT expose revisions and reject stale replacements", async () => {
    const first = await j("/api/layout?design=pricing");
    const firstEtag = first.headers.get("etag");
    expect(firstEtag).toMatch(/^"[a-f0-9]{64}"$/);
    const design = await first.json();
    design.notes.push({ id: "revision-note", x: 1, y: 2, text: "fresh" });

    const replaced = await j("/api/layout?design=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": firstEtag! },
      body: JSON.stringify(design),
    });
    expect(replaced.status).toBe(200);
    const nextEtag = replaced.headers.get("etag");
    expect(nextEtag).not.toBe(firstEtag);

    const stale = await j("/api/layout?design=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": firstEtag! },
      body: JSON.stringify(design),
    });
    expect(stale.status).toBe(409);
    expect(stale.headers.get("etag")).toBe(nextEtag);
    expect((await (await j("/api/layout?design=pricing")).json()).notes).toHaveLength(2);
    const weak = await j("/api/layout?design=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": `W/${nextEtag}` },
      body: JSON.stringify(design),
    });
    expect(weak.status).toBe(409);
    const multi = await j("/api/layout?design=pricing", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": `"stale", ${nextEtag}` },
      body: JSON.stringify(design),
    });
    expect(multi.status).toBe(200);
    const unchanged = await j("/api/layout?design=pricing", { headers: { "if-none-match": `W/${multi.headers.get("etag")}` } });
    expect(unchanged.status).toBe(304);
  });

  test("typed design operations apply to the latest document", async () => {
    const moved = post("/api/layout/operations?design=pricing", {
      operations: [{ type: "move", id: "b1", x: 120, y: 240 }],
    });
    const added = post("/api/layout/ops?design=pricing", {
      operations: [{
        type: "add-note",
        note: { id: "latest-note", x: 4, y: 5, w: 240, text: "latest" },
      }],
    });
    expect((await moved).status).toBe(200);
    expect((await added).status).toBe(200);

    const doc = await (await j("/api/layout?design=pricing")).json();
    expect(doc.boards.find((board: any) => board.id === "b1").x).toBe(120);
    expect(doc.notes.find((note: any) => note.id === "latest-note").text).toBe("latest");

    const updated = await post("/api/layout/operations?design=pricing", {
      ops: [{ type: "update-note", id: "latest-note", patch: { text: "updated" } }],
    });
    expect(updated.status).toBe(200);
    const deleted = await post("/api/layout/operations?design=pricing", {
      operations: [{ type: "delete", id: "latest-note" }],
    });
    expect(deleted.status).toBe(200);
    expect((await (await j("/api/layout?design=pricing")).json()).notes).toHaveLength(2);
  });

  test("missing boards render the styled not-found page", async () => {
    const res = await j("/boards/ghost.html?design=pricing");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Board not found");
  });

  test("board routes require regular files and escape generated HTML", async () => {
    mkdirSync(join(process.cwd(), "designs", "pricing", "boards", "folder.html"), { recursive: true });
    expect((await j("/boards/folder.html?design=pricing")).status).toBe(404);

    const created = await (await post("/api/designs", { name: "Escaped" })).json();
    const id = created.design.id;
    await post(`/api/board?design=${id}`, { name: "<img src=x>", w: 500, h: 400 });
    const board = await j(`/boards/img-src-x.html?design=${id}`);
    expect(await board.text()).toContain("&lt;img src=x&gt;");
    expect((await j(`/boards/img-src-x.html?design=${id}`)).status).toBe(200);
  });

  test("archive + empty archive delete permanently", async () => {
    const created = await (await post("/api/designs", { name: "Doomed" })).json();
    const id = created.design.id;
    await patch(`/api/design/${id}`, { archived: true });

    let reg = await (await j("/api/registry")).json();
    expect(reg.designs.find((c: any) => c.id === id)?.archived).toBe(true);

    const emptied = await (await post("/api/archive/empty")).json();
    expect(emptied.deleted).toBeGreaterThanOrEqual(1);

    reg = await (await j("/api/registry")).json();
    expect(reg.designs.find((c: any) => c.id === id)).toBeUndefined();

    const docRes = await j(`/api/layout?design=${id}`);
    expect(docRes.status).toBe(404);
  });

  test("DELETE only removes registered designs (protects hand-made dirs)", async () => {
    mkdirSync(join(process.cwd(), "designs", "draft", "boards"), { recursive: true });
    writeFileSync(join(process.cwd(), "designs", "draft", "boards", "wip.html"), "<h1>wip</h1>");

    expect((await j("/api/design/draft", { method: "DELETE" })).status).toBe(404);
    expect(existsSync(join(process.cwd(), "designs", "draft"))).toBe(true);

    // registered designs still delete cleanly
    const c = await (await post("/api/designs", { name: "Doomed Two" })).json();
    expect((await j(`/api/design/${c.design.id}`, { method: "DELETE" })).status).toBe(200);
  });

  test("cross-origin mutations are rejected (CSRF), agents unaffected", async () => {
    const evil = await j("/api/designs", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ name: "evil" }),
    });
    expect(evil.status).toBe(403);

    const wrongLocalPort = await j("/api/designs", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:1" },
      body: JSON.stringify({ name: "wrong-port" }),
    });
    expect(wrongLocalPort.status).toBe(403);

    const local = await j("/api/designs", {
      method: "POST",
      headers: { "content-type": "application/json", origin: new URL(base).origin },
      body: JSON.stringify({ name: "local" }),
    });
    expect(local.status).toBe(200);
  });

  test("supplied invalid design ids never fall back", async () => {
    expect((await j("/api/layout?design=missing")).status).toBe(404);
    expect((await j("/boards/ghost.html?design=missing")).status).toBe(404);
    expect((await put("/api/layout?design=missing", { boards: [], notes: [] })).status).toBe(404);
    expect((await post("/api/board?design=missing", { name: "X" })).status).toBe(404);
  });

  test("corrupt persisted design data is reported instead of emptied", async () => {
    const path = join(process.cwd(), "designs", "pricing", "layout.json");
    writeFileSync(path, "{broken");
    expect((await j("/api/layout?design=pricing")).status).toBe(500);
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

describe("history", () => {
  test("round-trips a design's undo stacks and reports what it kept", async () => {
    const created = await (await post("/api/designs", { name: "History design" })).json();
    const id = created.design.id;

    expect(await (await j(`/api/history?design=${id}`)).json()).toEqual({ version: 1, undo: [], redo: [] });

    const saved = await put(`/api/history?design=${id}`, {
      undo: [{ kind: "doc", doc: "{}" }, { kind: "board", boardId: "b", file: "hero.html", html: "<p>x</p>" }],
      redo: [{ kind: "bogus" }],
    });
    expect(await saved.json()).toEqual({ ok: true, undo: 2, redo: 0 });

    const body = await (await j(`/api/history?design=${id}`)).json();
    expect(body.undo).toHaveLength(2);
    expect(body.redo).toHaveLength(0);
  });

  test("rejects a history body that is not an object", async () => {
    const created = await (await post("/api/designs", { name: "History reject" })).json();
    const res = await put(`/api/history?design=${created.design.id}`, [1, 2, 3]);
    expect(res.status).toBe(400);
  });

  test("404s for a design that does not exist", async () => {
    expect((await j("/api/history?design=nope")).status).toBe(404);
  });
});
