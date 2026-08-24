import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";
import {
  canvasesDir,
  loadDesign,
  readBoard,
  boardExists,
  setProjectRoot,
  replaceDesign,
} from "./store";
import * as canvases from "./canvases";
import { scaffoldIfMissing } from "./scaffold";
import { startWatcher, type WatchEvent } from "./watch";
import { ASSETS, DISK_PUBLIC_DIR } from "./assets.gen";
import { isValidDesignBody, normalizeDesign } from "./schema";

const DEFAULT_PORT = 4517;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
};

// ---- SSE ----
const sseClients = new Set<ReadableStreamDefaultController>();

const ORIGIN_HEADER = "x-designer-origin";

function requestOrigin(req: Request): string | undefined {
  return req.headers.get(ORIGIN_HEADER) ?? undefined;
}

/** Local tool: reject cross-origin browser mutations (CSRF). Non-browser
 *  clients (agents, curl) send no Origin header and are unaffected. */
function csrfBlocked(req: Request): boolean {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return false;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    const u = new URL(origin);
    return !["localhost", "127.0.0.1"].includes(u.hostname);
  } catch {
    return true;
  }
}

function broadcast(event: WatchEvent): void {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const c of sseClients) {
    try {
      c.enqueue(payload);
    } catch {
      sseClients.delete(c);
    }
  }
}

// ---- helpers ----
const json = (data: unknown, status = 200): Response =>
  Response.json(data as any, { status });
const err = (status: number, message: string): Response =>
  json({ error: message }, status);

async function body(req: Request): Promise<any | null> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/** Canvas param is mandatory on mutating routes so writes can never land on
 *  an implicit default the client didn't intend. */
function requireCanvas(url: URL): string | null {
  const id = url.searchParams.get("canvas");
  return id && canvases.canvasExists(id) ? id : null;
}

/** Reads may fall back to the first non-archived canvas. */
function resolveCanvas(url: URL): string | null {
  const explicit = requireCanvas(url);
  if (explicit) return explicit;
  return canvases.defaultCanvasId();
}

// ---- board serving ----
const WHEEL_FORWARDER = `(function () {
  var BOARD_FILE = __BOARD_FILE__;
  window.addEventListener("wheel", function (e) {
    e.preventDefault();
    parent.postMessage({
      source: "designer-board",
      type: "wheel",
      boardFile: BOARD_FILE,
      x: e.pageX, y: e.pageY,
      deltaX: e.deltaX, deltaY: e.deltaY,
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
<style>
  * { margin:0; box-sizing:border-box; }
  body {
    background:#1f1f1f; color:#e5e5e5;
    font-family:ui-sans-serif, system-ui, sans-serif;
    min-height:100vh; display:grid; place-items:center;
  }
  .inner { text-align:center; max-width:420px; padding:24px; }
  h1 { font-size:17px; font-weight:500; margin-bottom:10px; }
  p { font-size:13px; color:#8f8f8f; line-height:1.6; }
  code {
    font-family:ui-monospace, Menlo, monospace; font-size:11.5px;
    background:#111; border:1px solid #2e2e2e; border-radius:6px; padding:2px 7px; color:#9ecbff;
  }
</style>
</head>
<body>
  <div class="inner">
    <h1>Board not found</h1>
    <p><code>${safePath}</code> doesn't exist yet.<br>Create it, and this artboard will render it live.</p>
  </div>
</body>
</html>`;
  return new Response(html, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
}

function serveBoard(canvasId: string, file: string): Response {
  if (!boardExists(canvasId, file)) return notFoundBoardPage(`boards/${file}`);
  let html = readBoard(canvasId, file) ?? "";
  const script = `<script data-designer>${WHEEL_FORWARDER.replace("__BOARD_FILE__", JSON.stringify(file.replace(/[\/\\]/g, "")))}</script>`;
  html = html.includes("</body>") ? html.replace(/<\/body>/i, script + "</body>") : html + script;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

/** Disk-first so dev edits show after a refresh; embedded assets for binaries. */
function serveStatic(pathname: string): Response | null {
  if (pathname.includes("..")) return null;
  const key = pathname === "/" ? "/" : pathname;
  try {
    const rel = key === "/" ? "index.html" : key.slice(1);
    const full = join(DISK_PUBLIC_DIR, rel);
    if (existsSync(full)) {
      const type = MIME[extname(full)] || "application/octet-stream";
      return new Response(readFileSync(full), { headers: { "content-type": type } });
    }
  } catch {
    // compiled binary — fall through to embedded assets
  }
  const asset = ASSETS[key];
  if (!asset) return null;
  return new Response(asset.body, { headers: { "content-type": asset.type } });
}

// ---- routes ----
type Ctx = { req: Request; url: URL; params: string[] };
type Route = [method: string, pattern: RegExp, handler: (ctx: Ctx) => Promise<Response> | Response];

const routes: Route[] = [
  ["GET", /^\/api\/events$/, ({ req }) => {
    let controller!: ReadableStreamDefaultController;
    const stream = new ReadableStream({
      start(c) { controller = c; sseClients.add(c); },
      cancel() { sseClients.delete(controller); },
    });
    return new Response(stream, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" },
    });
  }],

  ["GET", /^\/api\/registry$/, () => json({ version: 1, canvases: canvases.getRegistryWithSummaries() })],

  ["POST", /^\/api\/canvases$/, async ({ req }) => {
    const b = await body(req);
    const name = String(b?.name || "").trim().slice(0, 60);
    if (!name) return err(400, "name required");
    const canvas = await canvases.createCanvas(name);
    return json({ ok: true, canvas });
  }],

  ["PATCH", /^\/api\/canvas\/([^\/]+)$/, async ({ req, params }) => {
    const b = await body(req);
    if (!b) return err(400, "invalid body");
    const meta = await canvases.patchCanvas(params[0], b);
    if (!meta) return err(404, "no such canvas");
    return json({ ok: true, canvas: meta });
  }],

  ["DELETE", /^\/api\/canvas\/([^\/]+)$/, async ({ params }) => {
    const deleted = await canvases.deleteCanvasForever(params[0]);
    if (!deleted) return err(404, "no such canvas");
    return json({ ok: true });
  }],

  ["POST", /^\/api\/canvas\/([^\/]+)\/duplicate$/, async ({ params }) => {
    const copy = await canvases.duplicateCanvas(params[0]);
    if (!copy) return err(404, "no such canvas");
    return json({ ok: true, canvas: copy });
  }],

  ["POST", /^\/api\/archive\/empty$/, async () => {
    const deleted = await canvases.emptyArchive();
    return json({ ok: true, deleted });
  }],

  ["GET", /^\/api\/design$/, ({ url }) => {
    const id = resolveCanvas(url);
    if (!id) return err(404, "no canvas");
    return json(loadDesign(id));
  }],

  ["PUT", /^\/api\/design$/, async ({ req, url }) => {
    const id = requireCanvas(url);
    if (!id) return err(400, "explicit ?canvas= required");
    const b = await body(req);
    if (!isValidDesignBody(b)) return err(400, "invalid design doc");
    await replaceDesign(id, normalizeDesign(b));
    broadcast({ type: "design", canvas: id, origin: requestOrigin(req) });
    return json({ ok: true });
  }],

  ["POST", /^\/api\/board$/, async ({ req, url }) => {
    const id = requireCanvas(url);
    if (!id) return err(400, "explicit ?canvas= required");
    const b = await body(req);
    const board = await canvases.upsertBoard(
      id,
      String(b?.name || ""),
      Number(b?.w),
      Number(b?.h),
      requestOrigin(req)
    );
    return json({ ok: true, file: board?.file });
  }],

  ["GET", /^\/boards\/([^\/]+)$/, ({ url, params }) => {
    const id = resolveCanvas(url);
    if (!id) return notFoundBoardPage(`boards/${params[0]}`);
    let file = params[0];
    try { file = decodeURIComponent(file); } catch { /* keep raw */ }
    return serveBoard(id, file);
  }],
];

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  try {
    if (csrfBlocked(req)) return err(403, "cross-origin requests not allowed");
    for (const [method, pattern, handler] of routes) {
      if (req.method !== method) continue;
      const m = url.pathname.match(pattern);
      if (!m) continue;
      return await handler({ req, url, params: m.slice(1) });
    }
    const res = serveStatic(url.pathname);
    if (res) return res;
    return err(404, "not found");
  } catch (e) {
    console.error("[designer]", e);
    return err(500, "internal error");
  }
}

export function serve(openBrowser = false, port?: number): { url: string; stop(): void } {
  setProjectRoot(process.cwd());
  scaffoldIfMissing();
  mkdirSyncCanvases();

  canvases.setEvents({
    registryChanged: (origin) => broadcast({ type: "registry", origin }),
    designChanged: (id, origin) => broadcast({ type: "design", canvas: id, origin }),
  });
  startWatcher(broadcast);

  const actualPort = port ?? (Number(process.env.PORT) || DEFAULT_PORT);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: actualPort,
    fetch: handle,
  });
  const url = `http://localhost:${server.port}`;
  console.log(`designer running at ${url}`);
  console.log(`project root: ${process.cwd()}`);
  if (openBrowser) Bun.spawn(["open", url]);
  return { url, stop: () => server.stop(true) };
}

function mkdirSyncCanvases(): void {
  mkdirSync(canvasesDir(), { recursive: true });
}
