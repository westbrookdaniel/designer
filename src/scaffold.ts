// One-time project bootstrap: migrates the legacy single-design project
// (layout.json + boards/ at root) into designs/main, or scaffolds a fresh
// sample design. Runs before the server starts; nothing else is running.

import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { designsDir, layoutFile, loadRegistry, registryFile, saveRegistryRaw } from "./store";
import { createDesign } from "./designs";
import { DESIGN_COLORS, uid, type LayoutDoc, type Registry } from "./schema";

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
    <p>Press <code>⌘K</code> for the command palette, or open <code>My Designs</code> from the top-left to manage your designs.</p>
    <a class="cta" href="#">Get Started</a>
  </div>
</body>
</html>`;

/** Returns true when something was created/migrated. */
export function scaffoldIfMissing(): boolean {
  // legacy layout → migrate into designs/main
  if (existsSync(join(process.cwd(), "layout.json")) && !existsSync(registryFile())) {
    mkdirSync(designsDir(), { recursive: true });
    mkdirSync(join(designsDir(), "main", "boards"), { recursive: true });
    renameSync(join(process.cwd(), "layout.json"), layoutFile("main"));
    if (existsSync(join(process.cwd(), "boards"))) {
      renameSync(join(process.cwd(), "boards"), join(designsDir(), "main", "boards"));
    }
    const reg: Registry = {
      version: 1,
      designs: [
        {
          id: "main",
          name: "Main",
          color: DESIGN_COLORS[0],
          pinned: false,
          archived: false,
          order: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
    };
    saveRegistryRaw(reg);
    console.log("migrated legacy project into designs/main");
    return true;
  }

  if (existsSync(registryFile())) return false;

  writeFileSync(registryFile(), JSON.stringify({ version: 1, designs: [] }, null, 2) + "\n");
  const meta = createDesignSync("Getting started");
  writeWelcomeBoard(meta.id);
  const reg = loadRegistry();
  reg.designs.push(meta);
  saveRegistryRaw(reg);
  console.log(`scaffolded sample design "${meta.name}" in ${process.cwd()}`);
  return true;
}

// sync variant for startup — no queue contention exists yet
function createDesignSync(name: string) {
  const reg = loadRegistry();
  let id = slugId(name);
  const meta = {
    id,
    name,
    color: DESIGN_COLORS[reg.designs.length % DESIGN_COLORS.length],
    pinned: false,
    archived: false,
    order: reg.designs.length,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  return meta;
}

function slugId(name: string): string {
  return (
    name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "design"
  );
}

function writeWelcomeBoard(designId: string): void {
  mkdirSync(join(designsDir(), designId, "boards"), { recursive: true });
  // designs start empty — the agent fills them
  const doc: LayoutDoc = { version: 1, boards: [], notes: [] };
  writeFileSync(layoutFile(designId), JSON.stringify(doc, null, 2) + "\n");
}
