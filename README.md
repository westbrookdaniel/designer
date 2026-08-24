# designer

Figma-like infinite canvases of iframed HTML artboards + sticky notes, served locally by Bun. The filesystem is the API: agents edit `design.json` and board HTML directly — no tool protocol needed.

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
registry.json              # canvas registry: id/name/color/pinned/archived/order
canvases/
  main/
    design.json            # boards (x/y/w/h) + notes for this canvas
    boards/
      hero.html            # one self-contained HTML file per artboard
  pricing/
    ...
```

Legacy single-canvas projects (`design.json` + `boards/` at root) are migrated automatically.

## App

- **Editor**: pan (scroll / space-drag / hand tool), zoom (⌘-scroll), drag boards by their title bar, dbl-click empty canvas for a sticky note, Backspace deletes selection, ⌘Z / ⇧⌘Z undo-redo. Wheel events over artboards are forwarded so navigation works everywhere.
- **My Designs** (at `/`): grid of canvases — thumbnails, inline rename, pin to top, duplicate, drag to reorder, archive.
- **Canvas URLs**: each editor is addressable at `/canvas/<canvas-id>` and the archive is at `/archive`, so refresh and browser back/forward preserve the current view.
- **Archive**: restore, delete forever, empty archive. Archived canvases are kept until deleted.
- **⌘K**: command palette — search canvases, new canvas (⇧⌘N), open archive (⇧⇧A... ⇧⌘A).

## CLI

```sh
designer serve [--open] [--port N]
designer canvases                       # list canvases
designer new "Pricing" --w 1200 --h 800 # create an artboard
designer note "make CTA bigger"         # leave a sticky note
designer list                           # boards + notes summary
designer state                          # full design.json of target canvas
```

All file commands accept `-c <canvas-id-or-name>` (default: first non-archived canvas). Run from the project directory.

`designer help` prints the full agent-oriented guide.

## API

| Route | Description |
| --- | --- |
| `GET /api/registry` | canvases + per-canvas board summaries |
| `POST /api/canvases` | `{name}` → create |
| `PATCH /api/canvas/:id` | `{name?, pinned?, archived?, order?}` |
| `DELETE /api/canvas/:id` | delete forever |
| `POST /api/canvas/:id/duplicate` | copy canvas + boards |
| `POST /api/canvas/x/empty-archive` | permanently delete all archived |
| `GET/PUT /api/design?canvas=` | design doc read/write |
| `POST /api/board?canvas=` | `{name,w,h}` → create artboard |
| `GET /boards/:file?canvas=` | serve board html (wheel-forwarding injected) |
| `GET /api/events` | SSE: `design`, `board`, `registry` events |

## License

MIT
