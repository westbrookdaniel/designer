import { watch, existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, extname } from "node:path";
import {
  ROOT,
  BOARDS_DIR,
  PUBLIC_DIR,
  loadDesign,
  saveDesign,
  isSuppressed,
  scaffoldIfMissing,
  uid,
  slug,
  nextBoardFile,
  writeBoardTemplate,
  type DesignDoc,
} from "./lib";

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

function serveBoard(file: string): Response {
  const safe = file.replace(/[\/\\]/g, "");
  const full = join(BOARDS_DIR, safe);
  if (!existsSync(full)) return new Response("board not found", { status: 404 });
  let html = readFileSync(full, "utf8");
  const reporter = `<script data-designer>${REPORTER_JS.replace("__BOARD_FILE__", JSON.stringify(safe))}</script>`;
  html = html.includes("</body>")
    ? html.replace(/<\/body>/i, reporter + "</body>")
    : html + reporter;
  return new Response(html, { headers: { "content-type": MIME[".html"] } });
}

function serveStatic(pathname: string): Response | null {
  const rel = pathname === "/" ? "/index.html" : pathname;
  if (rel.includes("..")) return null;
  const full = join(PUBLIC_DIR, rel);
  if (!existsSync(full)) return null;
  const type = MIME[extname(full)] || "application/octet-stream";
  return new Response(readFileSync(full), { headers: { "content-type": type } });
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
          if (f === "design.json") continue; // emitted once below
          if (f.startsWith("boards/")) broadcast({ type: "board", file: f.slice(7) });
        }
        broadcast({ type: "design" });
        pending.clear();
      }, 120);
    });
  } catch (err) {
    console.error("watcher failed:", err);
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

  if (url.pathname === "/api/design") {
    if (req.method === "GET") {
      return Response.json(loadDesign());
    }
    if (req.method === "PUT") {
      const body = (await req.json()) as DesignDoc;
      if (!Array.isArray(body.boards) || !Array.isArray(body.notes)) {
        return new Response("invalid design doc", { status: 400 });
      }
      saveDesign({ version: 1, boards: body.boards, notes: body.notes });
      return Response.json({ ok: true });
    }
  }

  if (url.pathname === "/api/board" && req.method === "POST") {
    const { name: rawName, w, h } = (await req.json()) as { name?: string; w?: number; h?: number };
    const width = Math.min(Math.max(Number(w) || 1440, 40), 8000);
    const height = Math.min(Math.max(Number(h) || 900, 40), 8000);
    const name = String(rawName || "Untitled").trim().slice(0, 60);
    const doc = loadDesign();
    let board = doc.boards.find((b) => b.name === name);
    if (board) {
      board.w = width;
      board.h = height;
    } else {
      const file = nextBoardFile(doc, name);
      writeBoardTemplate(name, file);
      const maxY = doc.boards.reduce((m, b) => Math.max(m, b.y + b.h), 0);
      board = { id: uid("board"), name, file, x: 0, y: maxY + 120, w: width, h: height };
      doc.boards.push(board);
    }
    saveDesign(doc);
    broadcast({ type: "design" });
    return Response.json({ ok: true, file: board.file });
  }

  if (url.pathname.startsWith("/boards/")) {
    return serveBoard(decodeURIComponent(url.pathname.slice(8)));
  }

  return serveStatic(url.pathname) ?? new Response("not found", { status: 404 });
}

export function serve(openBrowser: boolean, port?: number) {
  if (scaffoldIfMissing()) console.log(`scaffolded sample project in ${ROOT}`);
  startWatcher();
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
