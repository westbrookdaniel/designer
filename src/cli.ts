import { writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  loadRegistry,
  loadDesign,
  saveDesign,
  uid,
  canvasDir,
  nextBoardFile,
  writeBoardTemplate,
} from "./lib";
import { serve } from "./server";

export const INSTALL_DIR = process.env.DESIGNER_HOME ?? join(homedir(), ".designer");

const [, , cmd, ...rest] = process.argv;

function parseFlags(args: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-c" || (a.startsWith("--") && a !== "--")) {
      const key = a.replace(/^-+/, "");
      const next = args[i + 1];
      if (next && !next.startsWith("-")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

function resolveCanvas(flags: Record<string, string | boolean>): string {
  const reg = loadRegistry();
  const target = flags.c ?? flags.canvas;
  if (typeof target === "string" && target) {
    const found = reg.canvases.find(
      (x) => x.id === target || x.name.toLowerCase() === target.toLowerCase()
    );
    if (!found) {
      console.error(`no such canvas: ${target}`);
      console.error(`available: ${reg.canvases.map((c) => c.id).join(", ") || "(none)"}`);
      process.exit(1);
    }
    return found.id;
  }
  const first = reg.canvases.filter((c) => !c.archived).sort((a, b) => a.order - b.order)[0];
  if (!first) {
    console.error("no canvases yet — run `bun cli.ts serve` once to scaffold, or create one in the app");
    process.exit(1);
  }
  return first.id;
}

const UPGRADE_INSTRUCTIONS = `designer upgrade — manual steps

1. cd ~/.designer
2. git pull --ff-only origin main
   (if it fails: git fetch origin && git reset --hard origin/main)
3. bun install
4. bun run build
5. verify: ~/.designer/designer --help
6. make sure ~/.designer is on your PATH (install.sh does this automatically)`;

const HELP = `designer — infinite canvases of iframed HTML artboards + sticky notes.
A local design tool for collaborating with AI agents on UI mockups.

# mental model

- a project is a folder containing registry.json + canvases/<id>/{design.json, boards/*.html}
- each canvas is an infinite board of artboards (self-contained HTML files rendered as iframes)
- design.json stores canvas layout (x/y/w/h per board) and all sticky notes
- if the server is running, edits to board files hot-reload instantly in the browser
- coordinates: x grows right, y grows down. the canvas is infinite
- run commands from the project directory (a sample canvas is scaffolded on first serve)

# typical agent workflow

1. designer canvases               # see what canvases exist
2. designer state -c <canvas>      # read boards, notes, and positions
3. edit canvases/<id>/boards/<file>.html    # full standalone HTML
4. designer new "Pricing" --w 1200 --h 800 -c <canvas>
5. designer note "CTA should feel calmer" -c <canvas>
6. designer list                   # verify your changes landed

the user usually keeps 'designer serve --open' running in another terminal;
everything you do to the files appears live on their canvas.

# commands

serve [--open] [--port N]        start the app at http://localhost:4517.
                                 ⌘K = command palette, My Designs = manage canvases.

canvases                         list all canvases (pinned/archived status)

new <name> [--w N] [--h N]       create an artboard in the target canvas
note "<text>" [--x N --y N]      leave a sticky note in the target canvas
list                             compact summary of boards + notes
state                            print the full design.json of the target canvas

all file commands accept -c <canvas-id-or-name> to pick the canvas
(defaults to the first non-archived canvas).

upgrade                          pull latest from origin into ~/.designer and rebuild.
                                 on failure prints exact instructions an agent can run.

# install

curl -fsSL https://raw.githubusercontent.com/westbrookdaniel/designer/main/install.sh | bash
installs to ~/.designer and puts the binary on your PATH.

# rules

- board files must be complete HTML documents: doctype, <style>/<script> inline,
  no external build step. system fonts or CDN links are fine.
- you may edit design.json directly (move/resize boards, add/remove notes) but
  keep the exact schema shown by 'state'. prefer the CLI where possible.
- note text preserves newlines. use them for multi-point feedback.
- deleting a board from design.json does NOT delete its html file.`;

switch (cmd) {
  case undefined:
  case "help":
  case "--help":
  case "-h": {
    console.log(HELP);
    break;
  }

  case "serve": {
    const flags = parseFlags(rest);
    if (flags.port) process.env.PORT = String(flags.port);
    serve(flags.open === true || flags.o === true, typeof flags.port === "string" ? Number(flags.port) : undefined);
    break;
  }

  case "canvases": {
    const reg = loadRegistry();
    for (const c of [...reg.canvases].sort((a, b) => a.order - b.order)) {
      const tags = [c.pinned ? "★ pinned" : "", c.archived ? "archived" : ""].filter(Boolean).join(", ");
      console.log(`${c.id.padEnd(18)} ${c.name.padEnd(24)} ${tags}`);
    }
    if (!reg.canvases.length) console.log("(no canvases)");
    break;
  }

  case "new": {
    const name = rest.find((a) => !a.startsWith("-"));
    if (!name) {
      console.error("usage: bun cli.ts new <name> [--w N] [--h N] [-c canvas]");
      process.exit(1);
    }
    const flags = parseFlags(rest);
    const w = Number(flags.w) || 1440;
    const h = Number(flags.h) || 900;
    const cid = resolveCanvas(flags);
    mkdirSync(join(canvasDir(cid), "boards"), { recursive: true });
    const doc = loadDesign(cid);
    const existing = doc.boards.find((b) => b.name === name);
    if (existing) {
      existing.w = w;
      existing.h = h;
      saveDesign(cid, doc);
      console.log(`board "${name}" updated (${w}×${h})`);
      break;
    }
    const file = nextBoardFile(doc, name);
    writeBoardTemplate(cid, name, file);
    const maxY = doc.boards.reduce((m, b) => Math.max(m, b.y + b.h), 0);
    doc.boards.push({ id: uid("board"), name, file, x: 0, y: maxY + 120, w, h });
    saveDesign(cid, doc);
    console.log(`board "${name}" → canvases/${cid}/boards/${file} (${w}×${h})`);
    break;
  }

  case "note": {
    const textStart = rest.findIndex((a) => !a.startsWith("-"));
    const textParts: string[] = [];
    let i = textStart < 0 ? rest.length : textStart;
    while (i < rest.length && !(rest[i].startsWith("-") && i > textStart)) {
      if (!rest[i].startsWith("-")) textParts.push(rest[i]);
      i++;
    }
    const text = textParts.join(" ");
    if (!text) {
      console.error('usage: bun cli.ts note "text" [--x N --y N] [-c canvas]');
      process.exit(1);
    }
    const flags = parseFlags(rest.filter((_, idx) => idx >= textStart));
    const cid = resolveCanvas(flags);
    const doc = loadDesign(cid);
    const maxX = doc.boards.reduce((m, b) => Math.max(m, b.x + b.w), 0);
    const noteCount = doc.notes.length;
    doc.notes.push({
      id: uid("note"),
      x: Number(flags.x) || maxX + 60,
      y: Number(flags.y) || 40 + noteCount * 160,
      w: 240,
      text,
    });
    saveDesign(cid, doc);
    console.log(`note added to ${cid}: "${text}"`);
    break;
  }

  case "list": {
    const flags = parseFlags(rest);
    const cid = resolveCanvas(flags);
    const doc = loadDesign(cid);
    console.log(`canvas: ${cid}`);
    for (const b of doc.boards)
      console.log(`board  ${b.name.padEnd(20)} boards/${b.file}  (${b.w}×${b.h} @ ${b.x},${b.y})`);
    for (const n of doc.notes)
      console.log(`note   ${JSON.stringify(n.text.slice(0, 50)).padEnd(52)} @ ${n.x},${n.y}`);
    if (!doc.boards.length && !doc.notes.length) console.log("(empty)");
    break;
  }

  case "state": {
    const flags = parseFlags(rest);
    console.log(JSON.stringify(loadDesign(resolveCanvas(flags)), null, 2));
    break;
  }

  case "upgrade": {
    const flags = parseFlags(rest);
    if (flags.instructions || flags.i) {
      console.log(UPGRADE_INSTRUCTIONS);
      break;
    }
    const isRepo = existsSync(join(INSTALL_DIR, ".git"));
    if (!isRepo) {
      console.error(`no designer installation found at ${INSTALL_DIR}`);
      console.error(`install first:\n  curl -fsSL https://raw.githubusercontent.com/westbrookdaniel/designer/main/install.sh | bash\n`);
      console.log(UPGRADE_INSTRUCTIONS);
      process.exit(1);
    }
    const steps: Array<[string, string[], string | null]> = [
      ["git", ["-C", INSTALL_DIR, "pull", "--ff-only"], "pulling latest"],
      ["bun", ["install", "--cwd", INSTALL_DIR], "installing deps"],
      ["bun", ["run", "build", "--cwd", INSTALL_DIR], "compiling binary"],
    ];
    let failed: string | null = null;
    for (const [cmd2, args, label] of steps) {
      console.log(`→ ${label}…`);
      const proc = Bun.spawnSync([cmd2, ...args], { cwd: INSTALL_DIR, stdout: "inherit", stderr: "inherit" });
      if (proc.exitCode !== 0) { failed = `${cmd2} ${args.join(" ")}`; break; }
    }
    if (failed) {
      console.error(`\n✗ upgrade failed at: ${failed}`);
      console.log("\nhand these instructions to your agent:\n");
      console.log(UPGRADE_INSTRUCTIONS);
      process.exit(1);
    }
    console.log(`\n✓ upgraded. restart any running server; binary at ${join(INSTALL_DIR, "designer")}`);
    break;
  }

  default:
    console.error(`unknown command: ${cmd}\n\n${HELP}`);
    process.exit(1);
}
