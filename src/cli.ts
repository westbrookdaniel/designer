import { setProjectRoot, loadRegistry, loadDesign } from "./store";
import { defaultCanvasId } from "./canvases";
import { uid, type DesignDoc } from "./schema";
import { serve } from "./server";

setProjectRoot(process.cwd());

const [, , cmd, ...rest] = process.argv;

const VALUE_FLAGS = new Set(["w", "h", "x", "y", "c", "canvas", "port", "url"]);
type Flags = Record<string, string | boolean>;

function parseArgs(args: string[]): { flags: Flags; positionals: string[] } {
  const flags: Flags = {};
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!a.startsWith("-") || a === "-") {
      positionals.push(a);
      continue;
    }
    const raw = a.replace(/^-+/, "");
    const equals = raw.indexOf("=");
    const key = equals >= 0 ? raw.slice(0, equals) : raw;
    if (equals >= 0) {
      flags[key] = raw.slice(equals + 1);
      continue;
    }
    const next = args[i + 1];
    const numeric = next !== undefined && /^-?(?:\d+\.?\d*|\.\d+)$/.test(next);
    if (VALUE_FLAGS.has(key) && next !== undefined && (!next.startsWith("-") || numeric)) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { flags, positionals };
}

function parseFlags(args: string[]): Flags {
  return parseArgs(args).flags;
}

function resolveCanvas(flags: Flags): string {
  const target = flags.c ?? flags.canvas;
  if (typeof target === "string" && target) {
    const canvases = loadRegistry().canvases;
    const matches = canvases.filter((canvas) => canvas.id === target || canvas.name === target);
    if (matches.length !== 1) {
      console.error(`no such canvas: ${target}`);
      console.error(`available: ${canvases.map((c) => `${c.id} (${c.name})`).join(", ") || "(none)"}`);
      process.exit(1);
    }
    return matches[0].id;
  }
  const id = defaultCanvasId();
  if (!id) {
    console.error("no canvases yet — run `designer serve` once to scaffold");
    process.exit(1);
  }
  return id;
}

function serverBase(flags: Flags): string {
  const value = flags.url ?? process.env.DESIGNER_URL ?? "http://localhost:4517";
  return typeof value === "string" ? value.replace(/\/$/, "") : "http://localhost:4517";
}

async function serverRequest<T>(flags: Flags, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${serverBase(flags)}${path}`, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(1200),
    });
  } catch {
    throw new Error(`designer serve is required for mutations; start it at ${serverBase(flags)}`);
  }
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return await response.json() as T;
}

async function resolveServerCanvas(flags: Flags): Promise<string> {
  const registry = await serverRequest<{ canvases: Array<{ id: string; name: string; archived: boolean; order: number }> }>(flags, "/api/registry");
  const target = flags.c ?? flags.canvas;
  if (typeof target === "string" && target) {
    const matches = registry.canvases.filter((canvas) => canvas.id === target || canvas.name === target);
    if (matches.length !== 1) throw new Error(`no such canvas: ${target}`);
    return matches[0].id;
  }
  const canvas = registry.canvases.filter((item) => !item.archived).sort((a, b) => a.order - b.order)[0];
  if (!canvas) throw new Error("no canvases yet — run `designer serve` once to scaffold");
  return canvas.id;
}

function numberFlag(flags: Flags, key: string, fallback: number): number {
  const value = flags[key];
  if (value === undefined || value === true) return fallback;
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error(`--${key} must be a number`);
  return result;
}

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
structured mutations go through that server and board-file edits appear live on the canvas.

# commands

serve [--open] [--port N]        start the app at http://localhost:4517.
                                  ⌘K = command palette, My Designs = manage canvases.
                                  / = canvas list, /canvas/<id> = editor, /archive = archive.

canvases                         list all canvases (pinned/archived status)

new <name> [--w N] [--h N]       create an artboard through the running server
note "<text>" [--x N --y N]      leave a sticky note in the target canvas
list                             compact summary of boards + notes
state                            print the full design.json of the target canvas

all commands accept -c <canvas-id-or-name> to pick the canvas
(defaults to the first non-archived canvas); mutations require the server.
mutating commands accept --url URL or DESIGNER_URL when the server uses a custom port.

upgrade                          pull latest from origin into ~/.designer and rebuild.
                                 on failure prints exact instructions an agent can run.

# install

curl -fsSL https://raw.githubusercontent.com/westbrookdaniel/designer/main/install.sh | bash
installs to ~/.designer and puts the binary on your PATH.

# rules

- board files must be complete HTML documents: doctype, <style>/<script> inline,
  no external build step. system fonts or CDN links are fine.
- structured canvas mutations go through the running server or the CLI; do not
  edit design.json directly while the server is running.
- note text preserves newlines. use them for multi-point feedback.
- deleting a board from design.json does NOT delete its html file.`;

const UPGRADE_INSTRUCTIONS = `designer upgrade — manual steps

1. cd ~/.designer
2. git pull --ff-only origin main
   (if it fails: git fetch origin && git reset --hard origin/main)
3. bun install
4. bun run build
5. verify: ~/.designer/designer --help
6. make sure ~/.designer is on your PATH (install.sh does this automatically)`;

async function main(): Promise<void> {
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
      const handle = serve(flags.open === true || flags.o === true, typeof flags.port === "string" ? Number(flags.port) : undefined);
      const shutdown = () => {
        handle.stop();
        process.exit(0);
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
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
      const { flags, positionals } = parseArgs(rest);
      const name = positionals.join(" ");
      if (!name) {
        console.error("usage: designer new <name> [--w N] [--h N] [-c canvas]");
        process.exit(1);
      }
      const cid = await resolveServerCanvas(flags);
      const result = await serverRequest<{ file: string; board?: { w: number; h: number; name: string } }>(flags, `/api/board?canvas=${encodeURIComponent(cid)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, w: numberFlag(flags, "w", 1440), h: numberFlag(flags, "h", 900) }),
      });
      const width = result.board?.w ?? numberFlag(flags, "w", 1440);
      const height = result.board?.h ?? numberFlag(flags, "h", 900);
      console.log(`board "${result.board?.name ?? name}" → canvases/${cid}/boards/${result.file} (${width}×${height})`);
      break;
    }

    case "note": {
      const { flags, positionals } = parseArgs(rest);
      const text = positionals.join(" ");
      if (!text) {
        console.error('usage: designer note "text" [--x N --y N] [-c canvas]');
        process.exit(1);
      }
      const cid = await resolveServerCanvas(flags);
      const doc = await serverRequest<DesignDoc>(flags, `/api/design?canvas=${encodeURIComponent(cid)}`);
      const maxX = doc.boards.reduce((m, b) => Math.max(m, b.x + b.w), 0);
      const note = {
        id: uid("note"),
        x: numberFlag(flags, "x", maxX + 60),
        y: numberFlag(flags, "y", 40 + doc.notes.length * 160),
        w: 240,
        text,
      };
      await serverRequest(flags, `/api/design/operations?canvas=${encodeURIComponent(cid)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ operations: [{ type: "add-note", note }] }),
      });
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
      const { runUpgrade } = await import("./upgrade");
      const ok = await runUpgrade();
      if (!ok) {
        console.log("\nhand these instructions to your agent:\n");
        console.log(UPGRADE_INSTRUCTIONS);
        process.exit(1);
      }
      break;
    }

    default:
      console.error(`unknown command: ${cmd}\n\n${HELP}`);
      process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
