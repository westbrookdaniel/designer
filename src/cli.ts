import { writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadDesign, saveDesign, uid, BOARDS_DIR, nextBoardFile, writeBoardTemplate } from "./lib";
import { serve } from "./server";

const [, , cmd, ...rest] = process.argv;

function parseFlags(args: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

const HELP = `designer — an infinite canvas of iframed HTML artboards + sticky notes.
A local design tool for collaborating with AI agents on UI mockups.

# mental model

- a "design" is just a folder containing design.json + boards/*.html
- each artboard is ONE self-contained HTML file rendered as an iframe on a shared canvas
- design.json stores canvas layout (x/y/w/h per board) and all sticky notes
- if the server is running, edits to board files hot-reload in the browser instantly
- coordinates: x grows right, y grows down. the canvas is infinite; boards never clip
- run commands from the directory containing design.json (one is scaffolded on serve)

# typical agent workflow

1. bun cli.ts state              # read current boards, notes, and positions
2. edit boards/<file>.html       # write full standalone HTML (inline <style> is fine)
3. bun cli.ts new "Pricing" --w 1200 --h 800   # add an artboard when needed
4. bun cli.ts note "CTA should feel calmer" --x 1600 --y 40
5. bun cli.ts list               # verify your changes landed

the user usually keeps 'bun cli.ts serve --open' running in another terminal;
everything you do to the files appears live on their canvas.

# commands

serve [--open] [--port N]     start the canvas server at http://localhost:4517
                              (--open launches the browser). scaffolds a sample
                              project if the folder has no design.json yet.

new <name> [--w N] [--h N]    create boards/<slug>.html and register it as an
                              artboard (default 1440x900). safe to re-run:
                              existing file content is kept, size updated.

note "<text>" [--x N --y N]   leave a sticky note visible on the canvas next to
                              the artboards. without --x/--y it stacks to the
                              right of the topmost board.

list                          compact summary of boards + notes
state                         print the full design.json (source of truth)

# rules

- board files must be complete HTML documents: doctype, <style>/<script> inline,
  no external build step. system fonts or CDN links are fine.
- you may edit design.json directly (move/resize boards, add/remove notes) but
  keep the exact schema shown by 'state'. prefer the CLI where possible.
- note text preserves newlines. use them for multi-point feedback.
- deleting a board from design.json does NOT delete its html file.

# schema

{
  "version": 1,
  "boards": [{ "id": "...", "name": "Hero", "file": "hero.html",
               "x": 0, "y": 0, "w": 1440, "h": 900 }],
  "notes":  [{ "id": "...", "x": -400, "y": 100, "w": 240,
               "text": "...", "color": "#fde047" }]
}

note colors: #fde047 yellow | #86efac green | #93c5fd blue | #f9a8d4 pink | #fdba74 orange`;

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
    serve(flags.open === true || flags.o === true);
    break;
  }

  case "new": {
    const name = rest.find((a) => !a.startsWith("--"));
    if (!name) {
      console.error("usage: bun cli.ts new <name> [--w N] [--h N]");
      process.exit(1);
    }
    const flags = parseFlags(rest);
    const w = Number(flags.w) || 1440;
    const h = Number(flags.h) || 900;
    mkdirSync(BOARDS_DIR, { recursive: true });
    const doc = loadDesign();
    const existing = doc.boards.find((b) => b.name === name);
    if (existing) {
      existing.w = w;
      existing.h = h;
      saveDesign(doc);
      console.log(`board "${name}" updated (${w}×${h})`);
      break;
    }
    const file = nextBoardFile(doc, name);
    writeBoardTemplate(name, file);
    const maxY = doc.boards.reduce((m, b) => Math.max(m, b.y + b.h), 0);
    doc.boards.push({ id: uid("board"), name, file, x: 0, y: maxY + 120, w, h });
    saveDesign(doc);
    console.log(`board "${name}" → boards/${file} (${w}×${h})`);
    break;
  }

  case "note": {
    const textStart = rest.findIndex((a) => !a.startsWith("--"));
    const textParts: string[] = [];
    let i = textStart < 0 ? rest.length : textStart;
    while (i < rest.length && !(rest[i].startsWith("--") && i > textStart)) {
      if (!rest[i].startsWith("--")) textParts.push(rest[i]);
      i++;
    }
    const text = textParts.join(" ");
    if (!text) {
      console.error('usage: bun cli.ts note "text" [--x N --y N]');
      process.exit(1);
    }
    const flags = parseFlags(rest.filter((_, idx) => idx >= textStart));
    const doc = loadDesign();
    // default position: right of the topmost board, stacked below existing notes
    const maxX = doc.boards.reduce((m, b) => Math.max(m, b.x + b.w), 0);
    const noteCount = doc.notes.length;
    doc.notes.push({
      id: uid("note"),
      x: Number(flags.x) || maxX + 60,
      y: Number(flags.y) || 40 + noteCount * 160,
      w: 240,
      text,
    });
    saveDesign(doc);
    console.log(`note added: "${text}"`);
    break;
  }

  case "list": {
    const doc = loadDesign();
    for (const b of doc.boards) console.log(`board  ${b.name.padEnd(20)} boards/${b.file}  (${b.w}×${b.h} @ ${b.x},${b.y})`);
    for (const n of doc.notes) console.log(`note   ${JSON.stringify(n.text.slice(0, 50)).padEnd(52)} @ ${n.x},${n.y}`);
    if (!doc.boards.length && !doc.notes.length) console.log("(empty)");
    break;
  }

  case "state": {
    console.log(JSON.stringify(loadDesign(), null, 2));
    break;
  }

  default:
    console.error(`unknown command: ${cmd}\n\n${HELP}`);
    process.exit(1);
}
