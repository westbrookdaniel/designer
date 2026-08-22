import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const ROOT = process.cwd();
export const DESIGN_FILE = join(ROOT, "design.json");
export const BOARDS_DIR = join(ROOT, "boards");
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

export const NOTE_COLORS = ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"];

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

export function loadDesign(): DesignDoc {
  try {
    const doc = JSON.parse(readFileSync(DESIGN_FILE, "utf8"));
    return {
      version: 1,
      boards: Array.isArray(doc.boards) ? doc.boards : [],
      notes: Array.isArray(doc.notes) ? doc.notes : [],
    };
  } catch {
    return { version: 1, boards: [], notes: [] };
  }
}

let suppressWatch = false;
export function isSuppressed() {
  return suppressWatch;
}
export function saveDesign(doc: DesignDoc) {
  suppressWatch = true;
  writeFileSync(DESIGN_FILE, JSON.stringify(doc, null, 2) + "\n");
  setTimeout(() => (suppressWatch = false), 300);
}

// pick a non-colliding board file for a new board name
export function nextBoardFile(doc: DesignDoc, name: string): string {
  const base = slug(name);
  let file = `${base}.html`;
  let n = 2;
  while (doc.boards.some((b) => b.file === file)) file = `${base}-${n++}.html`;
  return file;
}

export function writeBoardTemplate(name: string, file: string): boolean {
  const full = join(BOARDS_DIR, file);
  if (existsSync(full)) return false;
  mkdirSync(BOARDS_DIR, { recursive: true });
  writeFileSync(
    full,
    `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<style>\n  * { margin: 0; box-sizing: border-box; }\n  body { font-family: ui-sans-serif, system-ui, sans-serif; padding: 48px; color: #111; }\n</style>\n</head>\n<body>\n  <h1>${name}</h1>\n  <p>Edit <code>boards/${file}</code> to design this artboard.</p>\n</body>\n</html>\n`
  );
  return true;
}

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
  p { font-size: 20px; color: #94a3b8; max-width: 480px; line-height: 1.6; }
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
    <p>Each artboard is a plain HTML file in <code>boards/</code>. Edit it and this board hot-reloads. Click any element in the canvas to inspect what the agent sees.</p>
    <a class="cta" href="#">Get Started</a>
  </div>
</body>
</html>`;

export function scaffoldIfMissing(): boolean {
  if (existsSync(DESIGN_FILE)) return false;
  mkdirSync(BOARDS_DIR, { recursive: true });
  const welcome = "welcome.html";
  writeFileSync(join(BOARDS_DIR, welcome), WELCOME_HTML);
  const doc: DesignDoc = {
    version: 1,
    boards: [{ id: "welcome", name: "Welcome", file: welcome, x: 0, y: 0, w: 1440, h: 900 }],
    notes: [
      {
        id: uid("note"),
        x: 1560,
        y: 40,
        w: 260,
        color: "#fde047",
        text: "Agent notes live here.\n\nRun:\nbun cli.ts new \"Pricing\"\nbun cli.ts note \"make CTA bigger\"",
      },
    ],
  };
  saveDesign(doc);
  return true;
}
