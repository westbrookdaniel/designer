// One-time project bootstrap: migrates the legacy single-canvas layout
// (design.json + boards/ at root) into canvases/main, or scaffolds a fresh
// sample canvas. Runs before the server starts; nothing else is running.

import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canvasesDir, designFile, loadRegistry, registryFile, saveRegistryRaw } from "./store";
import { createCanvas } from "./canvases";
import { CANVAS_COLORS, uid, type DesignDoc, type Registry } from "./schema";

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

/** Returns true when something was created/migrated. */
export function scaffoldIfMissing(): boolean {
  // legacy layout → migrate into canvases/main
  if (existsSync(join(process.cwd(), "design.json")) && !existsSync(registryFile())) {
    mkdirSync(canvasesDir(), { recursive: true });
    mkdirSync(join(canvasesDir(), "main", "boards"), { recursive: true });
    renameSync(join(process.cwd(), "design.json"), designFile("main"));
    if (existsSync(join(process.cwd(), "boards"))) {
      renameSync(join(process.cwd(), "boards"), join(canvasesDir(), "main", "boards"));
    }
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
    saveRegistryRaw(reg);
    console.log("migrated legacy project into canvases/main");
    return true;
  }

  if (existsSync(registryFile())) return false;

  writeFileSync(registryFile(), JSON.stringify({ version: 1, canvases: [] }, null, 2) + "\n");
  const meta = createCanvasSync("Getting started");
  writeWelcomeBoard(meta.id);
  console.log(`scaffolded sample canvas "${meta.name}" in ${process.cwd()}`);
  return true;
}

// sync variant for startup — no queue contention exists yet
function createCanvasSync(name: string) {
  const reg = loadRegistry();
  let id = slugId(name);
  const meta = {
    id,
    name,
    color: CANVAS_COLORS[reg.canvases.length % CANVAS_COLORS.length],
    pinned: false,
    archived: false,
    order: reg.canvases.length,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  reg.canvases.push(meta);
  saveRegistryRaw(reg);
  return meta;
}

function slugId(name: string): string {
  return (
    name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "canvas"
  );
}

function writeWelcomeBoard(canvasId: string): void {
  mkdirSync(join(canvasesDir(), canvasId, "boards"), { recursive: true });
  writeFileSync(join(canvasesDir(), canvasId, "boards", "welcome.html"), WELCOME_HTML);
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
        text: 'Agent notes live here.\n\ndesigner new "Pricing"\ndesigner note "make CTA bigger"\n\n⌘K anywhere opens the palette.',
      },
    ],
  };
  writeFileSync(designFile(canvasId), JSON.stringify(doc, null, 2) + "\n");
}
