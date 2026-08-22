import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const ROOT = process.cwd();
export const CANVASES_DIR = join(ROOT, "canvases");
export const REGISTRY_FILE = join(ROOT, "registry.json");
export const PUBLIC_DIR = join(import.meta.dir, "..", "public");

export interface Board {
  id: string;
  name: string;
  file: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Note {
  id: string;
  x: number;
  y: number;
  w?: number;
  text: string;
  color?: string;
}

export interface DesignDoc {
  version: 1;
  boards: Board[];
  notes: Note[];
}

export interface CanvasMeta {
  id: string;
  name: string;
  color: string;
  pinned: boolean;
  archived: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface Registry {
  version: 1;
  canvases: CanvasMeta[];
}

export const NOTE_COLORS = ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"];
export const CANVAS_COLORS = ["#4a9eff", "#7ee787", "#e8a33d", "#c678dd", "#ff8fa3", "#5fd4d0"];

export function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

export function slug(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || "board";
}

// ---- canvas paths ----
export function canvasDir(id: string): string {
  return join(CANVASES_DIR, id);
}

export function designFile(id: string): string {
  return join(canvasDir(id), "design.json");
}

// ---- registry ----
export function loadRegistry(): Registry {
  try {
    const reg = JSON.parse(readFileSync(REGISTRY_FILE, "utf8"));
    return { version: 1, canvases: Array.isArray(reg.canvases) ? reg.canvases : [] };
  } catch {
    return { version: 1, canvases: [] };
  }
}

let suppressWatch = false;
export function isSuppressed() {
  return suppressWatch;
}

function suppress<T>(fn: () => T): T {
  suppressWatch = true;
  try {
    return fn();
  } finally {
    setTimeout(() => (suppressWatch = false), 300);
  }
}

export function saveRegistry(reg: Registry) {
  suppress(() => writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2) + "\n"));
}

// ---- design doc per canvas ----
export function loadDesign(canvasId: string): DesignDoc {
  try {
    const doc = JSON.parse(readFileSync(designFile(canvasId), "utf8"));
    return {
      version: 1,
      boards: Array.isArray(doc.boards) ? doc.boards : [],
      notes: Array.isArray(doc.notes) ? doc.notes : [],
    };
  } catch {
    return { version: 1, boards: [], notes: [] };
  }
}

export function saveDesign(canvasId: string, doc: DesignDoc) {
  suppress(() => {
    writeFileSync(designFile(canvasId), JSON.stringify(doc, null, 2) + "\n");
    touchCanvas(canvasId);
  });
}

export function touchCanvas(id: string) {
  const reg = loadRegistry();
  const c = reg.canvases.find((x) => x.id === id);
  if (c) c.updatedAt = Date.now();
  saveRegistryRaw(reg);
}

// save without touching updatedAt again
export function saveRegistryRaw(reg: Registry) {
  suppress(() => writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2) + "\n"));
}

// ---- canvas CRUD ----
export function createCanvas(name: string): CanvasMeta {
  const reg = loadRegistry();
  let id = slug(name);
  while (existsSync(canvasDir(id))) id = `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`;
  mkdirSync(join(canvasDir(id), "boards"), { recursive: true });
  const meta: CanvasMeta = {
    id,
    name,
    color: CANVAS_COLORS[reg.canvases.filter((c) => !c.archived).length % CANVAS_COLORS.length],
    pinned: false,
    archived: false,
    order: reg.canvases.length,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  reg.canvases.push(meta);
  saveRegistry(reg);
  return meta;
}

export function deleteCanvasForever(id: string) {
  suppress(() => {
    if (existsSync(canvasDir(id))) rmSync(canvasDir(id), { recursive: true, force: true });
    const reg = loadRegistry();
    reg.canvases = reg.canvases.filter((c) => c.id !== id);
    saveRegistryRaw(reg);
  });
}

export function emptyArchive(): number {
  const reg = loadRegistry();
  const doomed = reg.canvases.filter((c) => c.archived);
  for (const c of doomed) {
    if (existsSync(canvasDir(c.id))) rmSync(canvasDir(c.id), { recursive: true, force: true });
  }
  reg.canvases = reg.canvases.filter((c) => !c.archived);
  saveRegistryRaw(reg);
  return doomed.length;
}

// pick a non-colliding board file for a new board name within a canvas
export function nextBoardFile(doc: DesignDoc, name: string): string {
  const base = slug(name);
  let file = `${base}.html`;
  let n = 2;
  while (doc.boards.some((b) => b.file === file)) file = `${base}-${n++}.html`;
  return file;
}

export function writeBoardTemplate(canvasId: string, name: string, file: string): boolean {
  const full = join(canvasDir(canvasId), "boards", file);
  if (existsSync(full)) return false;
  mkdirSync(join(canvasDir(canvasId), "boards"), { recursive: true });
  writeFileSync(
    full,
    `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<style>\n  * { margin: 0; box-sizing: border-box; }\n  body { font-family: ui-sans-serif, system-ui, sans-serif; padding: 48px; color: #111; }\n</style>\n</head>\n<body>\n  <h1>${name}</h1>\n  <p>Edit this artboard's HTML to design it.</p>\n</body>\n</html>\n`
  );
  return true;
}

// ---- first-run scaffold + legacy migration ----
const WELCOME_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin: 0; box-sizing: border-box; }
  body {
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    min-height: 100vh; display: grid; place-items: center;
    background: linear-gradient(135deg, #0f172a, #1e293b);
    color: #e2e8f0; text-align: center; padding: 48px;
  }
  h1 { font-size: 56px; letter-spacing: -0.03em; margin-bottom: 16px; }
  p { font-size: 20px; color: #94a3b8; max-width: 520px; line-height: 1.6; }
  code { font-family: ui-monospace, Menlo, monospace; background:#0b1222; border:1px solid #24344d; border-radius:6px; padding:2px 8px; font-size: 17px;}
  .cta {
    display: inline-block; margin-top: 32px; padding: 14px 32px;
    background: #38bdf8; color: #0f172a; border-radius: 999px;
    font-weight: 600; text-decoration: none; font-size: 18px;
  }
</style>
</head>
<body>
  <div class="hero">
    <h1>Welcome to Designer</h1>
    <p>Press <code>⌘K</code> for the command palette, or open <code>My Designs</code> from the top-left to manage your canvases.</p>
    <a class="cta" href="#">Get Started</a>
  </div>
</body>
</html>`;

function legacyScaffoldInto(canvasId: string) {
  mkdirSync(join(canvasDir(canvasId), "boards"), { recursive: true });
  writeFileSync(join(canvasDir(canvasId), "boards", "welcome.html"), WELCOME_HTML);
  const doc: DesignDoc = {
    version: 1,
    boards: [{ id: "welcome", name: "Welcome", file: "welcome.html", x: 0, y: 0, w: 1440, h: 900 }],
    notes: [
      {
        id: uid("note"),
        x: 1560,
        y: 40,
        w: 260,
        color: "#fde047",
        text: "Agent notes live here.\n\nRun:\nbun cli.ts new \"Pricing\"\nbun cli.ts note \"make CTA bigger\"\n\n⌘K anywhere opens the palette.",
      },
    ],
  };
  writeFileSync(designFile(canvasId), JSON.stringify(doc, null, 2) + "\n");
}

export function scaffoldIfMissing(): boolean {
  // migrate legacy single-canvas layout (design.json + boards/ at root)
  if (existsSync(join(ROOT, "design.json")) && !existsSync(REGISTRY_FILE)) {
    mkdirSync(CANVASES_DIR, { recursive: true });
    renameSync(join(ROOT, "design.json"), join(CANVASES_DIR, "default-design.json.tmp"));
    mkdirSync(join(CANVASES_DIR, "main", "boards"), { recursive: true });
    if (existsSync(join(ROOT, "boards"))) {
      renameSync(join(ROOT, "boards"), join(CANVASES_DIR, "main", "boards"));
    }
    renameSync(join(CANVASES_DIR, "default-design.json.tmp"), designFile("main"));
    const reg: Registry = {
      version: 1,
      canvases: [
        {
          id: "main",
          name: "Main",
          color: CANVAS_COLORS[0],
          pinned: false,
          archived: false,
          order: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
    };
    saveRegistry(reg);
    console.log("migrated legacy project into canvases/main");
    return true;
  }

  if (existsSync(REGISTRY_FILE)) return false;

  mkdirSync(CANVASES_DIR, { recursive: true });
  const reg: Registry = { version: 1, canvases: [] };
  writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2) + "\n");
  const meta = createCanvas("Getting started");
  legacyScaffoldInto(meta.id);
  console.log(`scaffolded sample canvas "${meta.name}" in ${ROOT}`);
  return true;
}
