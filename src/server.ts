import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import index from "../frontend/index.html";
import {
  designsDir,
  loadLayoutSnapshot,
  readBoard,
  boardExists,
  setProjectRoot,
  replaceLayout,
  mutateLayoutWithRevision,
  runExclusive,
  writeBoardFile,
  StaleLayoutError,
  CorruptJsonError,
} from "./store";
import * as designs from "./designs";
import { scaffoldIfMissing } from "./scaffold";
import { startWatcher, type WatchEvent, type WatchHandle } from "./watch";
import { isValidLayoutBody, normalizeLayout } from "./schema";
import { loadHistory, saveHistory } from "./history";
import {
  applyLayoutOperations,
  InvalidLayoutOperationError,
  parseLayoutOperations,
} from "./layout-ops";

const DEFAULT_PORT = 4517;

// ---- SSE ----
const sseClients = new Set<ReadableStreamDefaultController>();
let sseHeartbeat: ReturnType<typeof setInterval> | null = null;
let allowedOrigins = new Set<string>();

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
    return !allowedOrigins.has(new URL(origin).origin);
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

function closeSseClients(): void {
  for (const client of sseClients) {
    try { client.close(); } catch { /* already closed */ }
  }
  sseClients.clear();
}

// ---- helpers ----
const json = (data: unknown, status = 200, headers?: HeadersInit): Response =>
  Response.json(data, { status, headers });
const err = (status: number, message: string): Response =>
  json({ error: message }, status);

async function body(req: Request): Promise<unknown | null> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

type RequiredDesign = { id: string } | { response: Response };

/** Design param is mandatory on mutating routes. An invalid supplied id is a
 *  not-found error, not a request missing its required parameter. */
function requireDesign(url: URL): RequiredDesign {
  if (!url.searchParams.has("design")) return { response: err(400, "explicit ?design= required") };
  const id = url.searchParams.get("design");
  if (!id || !designs.designExists(id)) return { response: err(404, "no such design") };
  return { id };
}

/** Reads may fall back to the first non-archived design. */
function resolveDesign(url: URL): string | null {
  if (url.searchParams.has("design")) {
    const explicit = url.searchParams.get("design");
    return explicit && designs.designExists(explicit) ? explicit : null;
  }
  return designs.defaultDesignId();
}

function etag(revision: string): string {
  return `"${revision}"`;
}

function revisionHeaders(revision: string): HeadersInit {
  return { etag: etag(revision), "x-designer-revision": revision };
}

function etagTokens(header: string): string[] {
  return header.split(",").map((value) => value.trim()).filter(Boolean);
}

function matchesEtag(header: string | null, revision: string): boolean {
  if (!header) return false;
  return etagTokens(header).some((candidate) => candidate === "*" || candidate.replace(/^W\//, "") === etag(revision));
}

function strongIfMatch(header: string | null, revision: string): boolean {
  if (!header) return false;
  return etagTokens(header).some((candidate) => candidate === "*" || candidate === etag(revision));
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
  const safePath = escapeHtml(missingPath);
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

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function serveBoard(designId: string, file: string): Response {
  if (!boardExists(designId, file)) return notFoundBoardPage(`boards/${file}`);
  let html = readBoard(designId, file) ?? "";
  const safeFile = JSON.stringify(file.replace(/[\/\\]/g, "")).replace(/</g, "\\u003c");
  const script = `<script data-designer>${WHEEL_FORWARDER.replace("__BOARD_FILE__", safeFile)}</script>`;
  html = html.includes("</body>") ? html.replace(/<\/body>/i, script + "</body>") : html + script;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

// ---- routes ----
type Ctx = { req: Request; url: URL; params: string[] };
type Route = [method: string, pattern: RegExp, handler: (ctx: Ctx) => Promise<Response> | Response];

const routes: Route[] = [
  ["GET", /^\/api\/events$/, ({ req }) => {
    let controller!: ReadableStreamDefaultController;
    const stream = new ReadableStream({
      start(c) {
        controller = c;
        sseClients.add(c);
        c.enqueue(": connected\n\n");
      },
      cancel() { sseClients.delete(controller); },
    });
    return new Response(stream, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" },
    });
  }],

  ["GET", /^\/api\/registry$/, () => json({ version: 1, designs: designs.getRegistryWithSummaries() })],

  ["POST", /^\/api\/designs$/, async ({ req }) => {
    const b = await body(req);
    const requestBody: Record<string, unknown> = isRecord(b) ? b : {};
    const name = String(requestBody.name || "").trim().slice(0, 60);
    if (!name) return err(400, "name required");
    const design = await designs.createDesign(name, requestOrigin(req));
    return json({ ok: true, design });
  }],

  ["PATCH", /^\/api\/design\/([^\/]+)$/, async ({ req, params }) => {
    const b = await body(req);
    if (!isRecord(b)) return err(400, "invalid body");
    const meta = await designs.patchDesign(params[0], b, requestOrigin(req));
    if (!meta) return err(404, "no such design");
    return json({ ok: true, design: meta });
  }],

  ["DELETE", /^\/api\/design\/([^\/]+)$/, async ({ req, params }) => {
    const deleted = await designs.deleteDesignForever(params[0], requestOrigin(req));
    if (!deleted) return err(404, "no such design");
    return json({ ok: true });
  }],

  ["POST", /^\/api\/design\/([^\/]+)\/duplicate$/, async ({ req, params }) => {
    const copy = await designs.duplicateDesign(params[0], requestOrigin(req));
    if (!copy) return err(404, "no such design");
    return json({ ok: true, design: copy });
  }],

  ["POST", /^\/api\/archive\/empty$/, async ({ req }) => {
    const deleted = await designs.emptyArchive(requestOrigin(req));
    return json({ ok: true, deleted });
  }],

  ["GET", /^\/api\/layout$/, ({ req, url }) => {
    const id = resolveDesign(url);
    if (!id) return err(404, "no design");
    const snapshot = loadLayoutSnapshot(id);
    const headers = revisionHeaders(snapshot.revision);
    if (matchesEtag(req.headers.get("if-none-match"), snapshot.revision)) {
      return new Response(null, { status: 304, headers });
    }
    return json(snapshot.design, 200, headers);
  }],

  ["PUT", /^\/api\/layout$/, async ({ req, url }) => {
    const selected = requireDesign(url);
    if ("response" in selected) return selected.response;
    const b = await body(req);
    if (!isValidLayoutBody(b)) return err(400, "invalid design layout");
    if (!req.headers.has("if-match")) return err(428, "if-match required for design replacement");
    try {
      const current = loadLayoutSnapshot(selected.id);
      if (!strongIfMatch(req.headers.get("if-match"), current.revision)) {
        return json(
          { error: "design replacement is based on a stale revision", revision: current.revision, design: current.design },
          409,
          revisionHeaders(current.revision),
        );
      }
      const revision = await replaceLayout(selected.id, normalizeLayout(b), current.revision);
      const headers = revisionHeaders(revision);
      broadcast({ type: "layout", design: selected.id, origin: requestOrigin(req) });
      return json({ ok: true, revision }, 200, headers);
    } catch (error) {
      if (!(error instanceof StaleLayoutError)) throw error;
      const headers = revisionHeaders(error.currentRevision);
      return json(
        { error: error.message, revision: error.currentRevision, design: error.currentDesign },
        409,
        headers,
      );
    }
  }],

  ["POST", /^\/api\/layout\/(?:operations|ops)$/, async ({ req, url }) => {
    const selected = requireDesign(url);
    if ("response" in selected) return selected.response;
    const parsed = parseLayoutOperations(await body(req));
    if (!parsed) return err(400, "invalid design operations");
    if (parsed.length === 0) {
      const snapshot = loadLayoutSnapshot(selected.id);
      return json(
        { ok: true, design: snapshot.design, revision: snapshot.revision },
        200,
        revisionHeaders(snapshot.revision),
      );
    }
    try {
      const outcome = await mutateLayoutWithRevision(selected.id, (design) => {
        applyLayoutOperations(design, parsed);
        return design;
      });
      broadcast({ type: "layout", design: selected.id, origin: requestOrigin(req) });
      return json(
        { ok: true, design: outcome.result, revision: outcome.revision },
        200,
        revisionHeaders(outcome.revision),
      );
    } catch (error) {
      if (error instanceof InvalidLayoutOperationError) return err(400, error.message);
      throw error;
    }
  }],

  // Editor-local undo/redo. Not broadcast: history belongs to the person editing.
  ["GET", /^\/api\/history$/, ({ url }) => {
    const selected = requireDesign(url);
    if ("response" in selected) return selected.response;
    return json(loadHistory(selected.id));
  }],

  ["PUT", /^\/api\/history$/, async ({ req, url }) => {
    const selected = requireDesign(url);
    if ("response" in selected) return selected.response;
    const parsed = await body(req);
    // An array would normalize to empty and quietly wipe the stored stacks.
    if (!isRecord(parsed) || Array.isArray(parsed)) return err(400, "invalid history");
    const saved = await runExclusive(() => saveHistory(selected.id, parsed));
    return json({ ok: true, undo: saved.undo.length, redo: saved.redo.length });
  }],

  ["POST", /^\/api\/board$/, async ({ req, url }) => {
    const selected = requireDesign(url);
    if ("response" in selected) return selected.response;
    const b = await body(req);
    const requestBody: Record<string, unknown> = isRecord(b) ? b : {};
    const board = await designs.upsertBoard(
      selected.id,
      String(requestBody.name || ""),
      Number(requestBody.w),
      Number(requestBody.h),
      requestOrigin(req)
    );
    return json({ ok: true, file: board?.file, board });
  }],

  ["PUT", /^\/api\/board$/, async ({ req, url }) => {
    const selected = requireDesign(url);
    if ("response" in selected) return selected.response;
    const parsed = await body(req);
    if (!isRecord(parsed) || typeof parsed.file !== "string" || typeof parsed.html !== "string") {
      return err(400, "file and html required");
    }
    const file = parsed.file;
    const html = parsed.html;
    if (html.length > 2_000_000) return err(413, "board html too large");
    try {
      await runExclusive(() => {
        const design = loadLayoutSnapshot(selected.id).design;
        if (!design.boards.some((board) => board.file === file)) throw new Error("no such board");
        writeBoardFile(selected.id, file, html);
      });
    } catch (error) {
      if (error instanceof Error && error.message === "no such board") return err(404, "no such board");
      throw error;
    }
    broadcast({ type: "board", design: selected.id, file, origin: requestOrigin(req) });
    return json({ ok: true });
  }],

  ["GET", /^\/boards\/([^\/]+)$/, ({ url, params }) => {
    const id = resolveDesign(url);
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
    return err(404, "not found");
  } catch (e) {
    if (e instanceof CorruptJsonError) return err(500, e.message);
    console.error("[designer]", e);
    return err(500, "internal error");
  }
}

const SERVER_LOCK_FILE = ".designer-server.lock";

interface ProjectLock {
  path: string;
  released: boolean;
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH");
  }
}

function acquireProjectLock(): ProjectLock {
  const path = join(projectRootForLock(), SERVER_LOCK_FILE);
  for (;;) {
    try {
      mkdirSync(path, { mode: 0o700 });
      writeFileSync(join(path, "pid"), `${process.pid}\n`, { mode: 0o600 });
      return { path, released: false };
    } catch (error) {
      if (!(typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST")) throw error;
      let pid = 0;
      let legacyFile = false;
      try {
        legacyFile = lstatSync(path).isFile();
      } catch {
        // The owner may be replacing a stale lock between attempts.
      }
      try {
        pid = Number.parseInt(readFileSync(legacyFile ? path : join(path, "pid"), "utf8"), 10);
      } catch {
        // The directory exists before its pid is published. Treat it as owned.
      }
      if (pid > 0 && processIsAlive(pid)) {
        throw new Error(`a designer server already owns ${projectRootForLock()}`);
      }
      if (pid === 0 && !legacyFile) {
        const age = Date.now() - lstatSync(path).mtimeMs;
        if (age < 5_000) throw new Error(`a designer server is starting for ${projectRootForLock()}`);
      }
      rmSync(path, { recursive: true, force: true });
    }
  }
}

function projectRootForLock(): string {
  return process.cwd();
}

function releaseProjectLock(lock: ProjectLock): void {
  if (lock.released) return;
  lock.released = true;
  try {
    rmSync(lock.path, { recursive: true, force: true });
  } catch (error) {
    throw error;
  }
}

export function serve(openBrowser = false, port?: number): { url: string; stop(): void } {
  setProjectRoot(process.cwd());
  const lock = acquireProjectLock();
  let server: ReturnType<typeof Bun.serve> | null = null;
  let watcher: WatchHandle | null = null;
  try {
    scaffoldIfMissing();
    mkdirSyncDesigns();

    designs.setEvents({
      registryChanged: (origin) => broadcast({ type: "registry", origin }),
      layoutChanged: (id, origin) => broadcast({ type: "layout", design: id, origin }),
    });
    const actualPort = port ?? (Number(process.env.PORT) || DEFAULT_PORT);
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: actualPort,
      routes: {
        "/": index,
        "/archive": index,
        "/archive/": index,
        "/design/:id": index,
        "/design/:id/": index,
      },
      fetch: handle,
    });
    watcher = startWatcher(broadcast);
    allowedOrigins = new Set([
      `http://localhost:${server.port}`,
      `http://127.0.0.1:${server.port}`,
    ]);
    sseHeartbeat = setInterval(() => {
      for (const client of sseClients) {
        try { client.enqueue(": keep-alive\n\n"); } catch { sseClients.delete(client); }
      }
    }, 20_000);
    sseHeartbeat.unref?.();
    const url = `http://localhost:${server.port}`;
    console.log(`designer running at ${url}`);
    console.log(`project root: ${process.cwd()}`);
    if (openBrowser) Bun.spawn(["open", url]);
    let stopped = false;
    return {
      url,
      stop: () => {
        if (stopped) return;
        stopped = true;
        try {
          server?.stop(true);
        } finally {
          watcher?.close();
          if (sseHeartbeat) clearInterval(sseHeartbeat);
          sseHeartbeat = null;
          closeSseClients();
          releaseProjectLock(lock);
        }
      },
    };
  } catch (error) {
    watcher?.close();
    server?.stop(true);
    if (sseHeartbeat) clearInterval(sseHeartbeat);
    sseHeartbeat = null;
    closeSseClients();
    releaseProjectLock(lock);
    throw error;
  }
}

function mkdirSyncDesigns(): void {
  mkdirSync(designsDir(), { recursive: true });
}
