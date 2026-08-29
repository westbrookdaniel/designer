# designer

Figma-like infinite canvases of iframed HTML artboards + sticky notes, served locally by Bun. The server owns structured layout mutations; board HTML remains directly editable source.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/westbrookdaniel/designer/main/install.sh | bash
```

Clones to `~/.designer`, compiles a standalone binary, and adds it to your PATH.
Requires [bun](https://bun.sh).

## Run

```sh
designer serve --open   # serves cwd at http://localhost:4517
designer upgrade        # pull latest + rebuild (~/.designer)
```

From source instead: `bun run dev`.

## Layout

```
registry.json              # design registry: id/name/color/pinned/archived/order
designs/
  main/
    layout.json            # boards (x/y/w/h) + notes for this design
    boards/
      hero.html            # one self-contained HTML file per artboard
  pricing/
    ...
```

Legacy single-design projects (`layout.json` + `boards/` at root) are migrated automatically.

## App

- **Editor**: pan (scroll / space-drag / hand tool), zoom (⌘-scroll), drag boards by their title bar, dbl-click empty canvas for a sticky note, Backspace deletes selection, ⌘Z / ⇧⌘Z undo-redo. Wheel events over artboards are forwarded so navigation works everywhere.
- **My Designs** (at `/`): grid of designs — thumbnails, inline rename, pin to top, duplicate, drag to reorder, archive.
- **Design URLs**: each editor is addressable at `/design/<design-id>` and the archive is at `/archive`, so refresh and browser back/forward preserve the current view.
- **Archive**: restore, delete forever, empty archive. Archived designs are kept until deleted.
- **⌘K**: command palette — search designs and run design actions. **⇧⌘A** opens the archive.

## Skill

`skills/designer/` holds the single-file variant of the tool, packaged as a Claude Code skill: a design is one self-contained HTML file (`template.html`) that is the canvas, the editor and the save format at once — no server, no CLI, no project directory. Install it by copying the folder to `~/.claude/skills/designer`.

## CLI

```sh
designer serve [--open] [--port N]
designer designs                        # list designs
designer new "Pricing" --w 1200 --h 800 # create an artboard through the server
designer note "make CTA bigger"         # leave a sticky note through the server
designer list                           # boards + notes summary
designer state                          # full layout.json of target design
```

Mutating CLI commands require `designer serve` and accept `-d <design-id-or-name>` (default: first non-archived design). Set `DESIGNER_URL` or pass `--url` when the server is not on port 4517. Read-only commands can run directly from the project directory.

`designer help` prints the full agent-oriented guide.

## API

| Route | Description |
| --- | --- |
| `GET /api/registry` | designs + per-design board summaries |
| `POST /api/designs` | `{name}` → create |
| `PATCH /api/design/:id` | `{name?, pinned?, archived?, order?}` |
| `DELETE /api/design/:id` | delete forever |
| `POST /api/design/:id/duplicate` | copy design + boards |
| `POST /api/archive/empty` | permanently delete all archived |
| `GET /api/layout?design=` | layout doc read with `ETag`/revision |
| `PUT /api/layout?design=` | conflict-safe full replacement; requires `If-Match` |
| `POST /api/layout/operations?design=` | apply typed incremental layout operations |
| `POST /api/board?design=` | `{name,w,h}` → create artboard |
| `GET /boards/:file?design=` | serve board html (wheel-forwarding injected) |
| `GET /api/history?design=` | editor undo/redo stacks for this design |
|  `PUT /api/history?design=` | replace them (capped, never broadcast) |
| `GET /api/events` | SSE: `layout`, `board`, `registry` events |

The server binds to loopback and treats board HTML as trusted executable content. Do not expose it to a network or load untrusted board files without adding authentication and iframe isolation.

## License

MIT
