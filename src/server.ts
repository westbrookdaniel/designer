import { watch, existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { join, extname } from "node:path";
import {
  ROOT,
  CANVASES_DIR,
  loadRegistry,
  loadDesign,
  saveDesign,
  saveRegistry,
  createCanvas,
  deleteCanvasForever,
  emptyArchive,
  isSuppressed,
  scaffoldIfMissing,
  canvasDir,
  designFile,
  uid,
  slug,
  nextBoardFile,
  writeBoardTemplate,
  type DesignDoc,
} from "./lib";
import { ASSETS } from "./assets";

const DEFAULT_PORT = 4517;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
};

// ---- SSE clients ----
const sseClients = new Set<ReadableStreamDefaultController>();

function broadcast(event: object) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const c of sseClients) {
    try {
      c.enqueue(payload);
    } catch {
      sseClients.delete(c);
    }
  }
}

// ---- board serving with injected wheel forwarder ----
const REPORTER_JS = `(function () {
  var BOARD_FILE = __BOARD_FILE__;
  window.addEventListener("wheel", function (e) {
    e.preventDefault();
    parent.postMessage({
      source: "designer-board",
      type: "wheel",
      boardFile: BOARD_FILE,
      x: e.pageX,
      y: e.pageY,
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      mod: e.ctrlKey || e.metaKey
    }, "*");
  }, { passive: false });
})();`;

function notFoundBoardPage(missingPath: string): Response {
  const safePath = missingPath.replace(/[<>&"]/g, "");
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<script src="https://unpkg.com/lucide@latest"></script>
<style>
  :root { --bg:#191919; --border:#2e2e2e; --text:#e5e5e5; --dim:#8f8f8f; --dimmer:#5c5c5c; }
  * { margin:0; box-sizing:border-box; }
  body {
    background:
      radial-gradient(circle, #242424 1px, transparent 1px) 0 0/24px 24px,
      var(--bg);
    color:var(--text);
    font-family:ui-sans-serif, system-ui, sans-serif;
    min-height:100vh; display:grid; place-items:center;
  }
  .card {
    text-align:center; padding:44px 56px;
    background:#1f1f1f; border:1px dashed #3a3a3a; border-radius:16px;
  }
  .icon {
    width:52px; height:52px; margin:0 auto 18px; border-radius:14px;
    display:grid; place-items:center;
    background:#262626; color:var(--dim);
  }
  h1 { font-size:17px; font-weight:500; margin-bottom:8px; }
  p { font-size:13px; color:var(--dim); line-height:1.6; max-width:340px; }
  code {
    font-family:ui-monospace, Menlo, monospace; font-size:11.5px;
    background:#111; border:1px solid var(--border); border-radius:6px; padding:2px 7px; color:#9ecbff;
  }
  .hint { margin-top:18px; font-size:11.5px; color:var(--dimmer); }
</style>
</head>
<body>
  <div class="card">
    <div class="icon"><i data-lucide="file-question"></i></div>
    <h1>Board not found</h1>
    <p><code>${safePath}</code> doesn't exist yet.<br>Create it, and this artboard will render it live.</p>
    <div class="hint">bun cli.ts new — or write the file directly</div>
  </div>
<script>lucide.createIcons();</script>
</body>
</html>`;
  return new Response(html, {
    status: 404,
    headers: { "content-type": MIME[".html"] },
  });
}

function serveBoard(canvasId: string, file: string): Response {
  const safe = file.replace(/[\/\\]/g, "");
  const full = join(canvasDir(canvasId), "boards", safe);
  if (!existsSync(full)) return notFoundBoardPage(`boards/${safe}`);
  let html = readFileSync(full, "utf8");
  const reporter = `<script data-designer>${REPORTER_JS.replace("__BOARD_FILE__", JSON.stringify(safe))}</script>`;
  html = html.includes("</body>")
    ? html.replace(/<\/body>/i, reporter + "</body>")
    : html + reporter;
  return new Response(html, { headers: { "content-type": MIME[".html"] } });
}

function serveStatic(pathname: string): Response | null {
  if (pathname.includes("..")) return null;
  const asset = ASSETS[pathname === "/" ? "/" : pathname];
  if (!asset) return null;
  return new Response(asset.body, { headers: { "content-type": asset.type } });
}

// ---- watcher ----
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
const pending = new Set<string>();

function startWatcher() {
  try {
    watch(ROOT, { recursive: true }, (_e, filename) => {
      if (!filename || isSuppressed()) return;
      pending.add(filename);
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        for (const f of pending) {
          // paths look like canvases/<id>/... or registry.json
          const m = f.match(/^canvases\/([^\/]+)\/(.+)$/);
          if (m && m[2] !== "design.json") {
            broadcast({ type: "board", canvas: m[1], file: m[2].replace(/^boards\//, "") });
          } else if (m) {
            broadcast({ type: "design", canvas: m[1] });
          }
        }
        broadcast({ type: "registry" });
        pending.clear();
      }, 120);
    });
  } catch (err) {
    console.error("watcher failed:", err);
  }
}

// ---- helpers ----
function resolveCanvas(url: URL): string | null {
  const param = url.searchParams.get("canvas");
  const reg = loadRegistry();
  if (param) {
    return reg.canvases.some((c) => c.id === param) ? param : null;
  }
  // default: first non-archived by order
  const first = reg.canvases
    .filter((c) => !c.archived)
    .sort((a, b) => a.order - b.order)[0];
  return first?.id ?? null;
}

async function readJson<T>(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

// ---- http ----
async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);

  // SSE
  if (url.pathname === "/api/events") {
    let controller!: ReadableStreamDefaultController;
    const stream = new ReadableStream({
      start(c) {
        controller = c;
        sseClients.add(c);
      },
      cancel() {
        sseClients.delete(controller);
      },
    });
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      },
    });
  }

  // registry (includes per-canvas board summaries for thumbnails)
  if (url.pathname === "/api/registry" && req.method === "GET") {
    const reg = loadRegistry();
    const canvases = reg.canvases.map((c) => ({
      ...c,
      boards: loadDesign(c.id).boards.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
      notesCount: loadDesign(c.id).notes.length,
    }));
    return Response.json({ version: 1, canvases });
  }

  if (url.pathname === "/api/canvases" && req.method === "POST") {
    const body = await readJson(req);
    const name = String(body?.name || "").trim().slice(0, 60) || "Untitled";
    if (!name) return new Response("invalid name", { status: 400 });
    const meta = createCanvas(name);
    broadcast({ type: "registry" });
    return Response.json({ ok: true, canvas: meta });
  }

  const canvasMatch = url.pathname.match(/^\/api\/canvas\/([^\/]+)(\/.*)?$/);
  if (canvasMatch) {
    const id = canvasMatch[1];
    const action = canvasMatch[2] || "";
    const reg = loadRegistry();
    const meta = reg.canvases.find((c) => c.id === id);

    if (req.method === "PATCH") {
      if (!meta) return new Response("no such canvas", { status: 404 });
      const body = await readJson(req);
      if (typeof body.name === "string" && body.name.trim()) meta.name = body.name.trim().slice(0, 60);
      if (typeof body.pinned === "boolean") meta.pinned = body.pinned;
      if (typeof body.archived === "boolean") {
        meta.archived = body.archived;
        if (body.archived) meta.pinned = false;
      }
      if (typeof body.order === "number" && Number.isFinite(body.order)) meta.order = body.order;
      if (Array.isArray(body.order)) {
        for (let i = 0; i < body.order.length; i++) {
          const c = reg.canvases.find((x) => x.id === body.order[i]);
          if (c) c.order = i;
        }
      }
      saveRegistry(reg);
      broadcast({ type: "registry" });
      return Response.json({ ok: true, canvas: meta });
    }

    if (req.method === "DELETE") {
      deleteCanvasForever(id);
      broadcast({ type: "registry" });
      return Response.json({ ok: true });
    }

    if (action === "/duplicate" && req.method === "POST") {
      if (!meta) return new Response("no such canvas", { status: 404 });
      const src = meta;
      const copy = createCanvas(`${src.name} copy`);
      const srcDir = join(canvasDir(src.id), "boards");
      const dstDir = join(canvasDir(copy.id), "boards");
      mkdirSync(dstDir, { recursive: true });
      if (existsSync(srcDir)) {
        for (const f of readdirSync(srcDir)) {
          writeFileSync(join(dstDir, f), readFileSync(join(srcDir, f)));
        }
      }
      const docCopy = loadDesign(src.id);
      for (const b of docCopy.boards) b.id = uid("board");
      for (const n of docCopy.notes) n.id = uid("note");
      writeFileSync(designFile(copy.id), JSON.stringify(docCopy, null, 2) + "\n");
      broadcast({ type: "registry" });
      return Response.json({ ok: true, canvas: copy });
    }

    if (action === "/empty-archive" && req.method === "POST") {
      const n = emptyArchive();
      broadcast({ type: "registry" });
      return Response.json({ ok: true, deleted: n });
    }
  }

  if (url.pathname === "/api/design") {
    const canvasId = resolveCanvas(url);
    if (!canvasId) return new Response("no canvas", { status: 404 });
    if (req.method === "GET") {
      return Response.json(loadDesign(canvasId));
    }
    if (req.method === "PUT") {
      const body = await readJson<DesignDoc>(req);
      if (!body || !Array.isArray(body.boards) || !Array.isArray(body.notes)) {
        return new Response("invalid design doc", { status: 400 });
      }
      saveDesign(canvasId, { version: 1, boards: body.boards, notes: body.notes });
      return Response.json({ ok: true });
    }
  }

  if (url.pathname === "/api/board" && req.method === "POST") {
    const canvasId = resolveCanvas(url);
    if (!canvasId) return new Response("no canvas", { status: 404 });
    const body = await readJson(req);
    const w = Math.min(Math.max(Number(body?.w) || 1440, 40), 8000);
    const h = Math.min(Math.max(Number(body?.h) || 900, 40), 8000);
    const name = String(body?.name || "Untitled").trim().slice(0, 60);
    const doc = loadDesign(canvasId);
    let board = doc.boards.find((b) => b.name === name);
    if (board) {
      board.w = w;
      board.h = h;
    } else {
      const file = nextBoardFile(doc, name);
      writeBoardTemplate(canvasId, name, file);
      const maxY = doc.boards.reduce((m, b) => Math.max(m, b.y + b.h), 0);
      board = { id: uid("board"), name, file, x: 0, y: maxY + 120, w, h };
      doc.boards.push(board);
    }
    saveDesign(canvasId, doc);
    broadcast({ type: "design", canvas: canvasId });
    broadcast({ type: "registry" });
    return Response.json({ ok: true, file: board.file });
  }

  if (url.pathname.startsWith("/boards/")) {
    const canvasId = resolveCanvas(url);
    if (!canvasId) return notFoundBoardPage("boards/?");
    return serveBoard(canvasId, decodeURIComponent(url.pathname.slice(8)));
  }

  return serveStatic(url.pathname) ?? new Response("not found", { status: 404 });
}

export function serve(openBrowser: boolean, port?: number) {
  if (scaffoldIfMissing()) console.log(`scaffolded project in ${ROOT}`);
  startWatcher();
  mkdirSync(CANVASES_DIR, { recursive: true });
  const actualPort = port ?? (Number(process.env.PORT) || DEFAULT_PORT);
  Bun.serve({
    port: actualPort,
    fetch: (req) => handle(req),
  });
  const url = `http://localhost:${actualPort}`;
  console.log(`designer running at ${url}`);
  console.log(`project root: ${ROOT}`);
  if (openBrowser) Bun.spawn(["open", url]);
}
