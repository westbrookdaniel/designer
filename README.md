# designer

Figma-like infinite canvases of iframed HTML artboards + sticky notes, served locally by Bun. The server owns structured canvas mutations; board HTML remains directly editable source.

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
- **⌘K**: command palette — search canvases and run canvas actions. **⇧⌘A** opens the archive.

## CLI

```sh
designer serve [--open] [--port N]
designer canvases                       # list canvases
designer new "Pricing" --w 1200 --h 800 # create an artboard through the server
designer note "make CTA bigger"         # leave a sticky note through the server
designer list                           # boards + notes summary
designer state                          # full design.json of target canvas
```

Mutating CLI commands require `designer serve` and accept `-c <canvas-id-or-name>` (default: first non-archived canvas). Set `DESIGNER_URL` or pass `--url` when the server is not on port 4517. Read-only commands can run directly from the project directory.

`designer help` prints the full agent-oriented guide.

## API

| Route | Description |
| --- | --- |
| `GET /api/registry` | canvases + per-canvas board summaries |
| `POST /api/canvases` | `{name}` → create |
| `PATCH /api/canvas/:id` | `{name?, pinned?, archived?, order?}` |
| `DELETE /api/canvas/:id` | delete forever |
| `POST /api/canvas/:id/duplicate` | copy canvas + boards |
| `POST /api/archive/empty` | permanently delete all archived |
| `GET /api/design?canvas=` | design doc read with `ETag`/revision |
| `PUT /api/design?canvas=` | conflict-safe full replacement; requires `If-Match` |
| `POST /api/design/operations?canvas=` | apply typed incremental design operations |
| `POST /api/board?canvas=` | `{name,w,h}` → create artboard |
| `GET /boards/:file?canvas=` | serve board html (wheel-forwarding injected) |
| `GET /api/events` | SSE: `design`, `board`, `registry` events |

The server binds to loopback and treats board HTML as trusted executable content. Do not expose it to a network or load untrusted board files without adding authentication and iframe isolation.

## License

MIT
