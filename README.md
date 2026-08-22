# designer

Figma-like infinite canvas of iframed HTML artboards + sticky notes, served locally by Bun. The filesystem is the API: agents edit `design.json` and `boards/*.html` directly — no tool protocol needed.

## Run

```sh
bun run dev          # serves cwd at http://localhost:4517 (scaffolds a sample project if empty)
```

Open the URL in a browser (or let `--open` do it).

## Layout

```
design.json      # boards (id/name/file/x/y/w/h) + notes (x/y/text/color)
boards/
  hero.html      # one self-contained HTML file per artboard
  pricing.html
```

## CLI

```sh
bun cli.ts serve [--open] [--port N]
bun cli.ts new "Pricing" --w 1200 --h 800
bun cli.ts note "make CTA bigger" --x 1600 --y 40
bun cli.ts list        # boards + notes summary
bun cli.ts state       # full design.json
```

All commands operate on `./` (the dir containing `design.json`).

## Canvas

- **Pan**: scroll / space+drag / middle-drag · **Zoom**: ⌘/ctrl+scroll, or toolbar
- **Move a board**: drag its title bar · **Sticky note**: dbl-click empty canvas, drag to place, dbl-click to edit text
- **Delete**: select board/note, press Backspace
- Editing a board file hot-reloads it; moving things writes back to `design.json`

Click any element inside an artboard: a highlight is drawn and the inspector bar shows the CSS selector path + text — this same info is what makes selection shareable with agents later.
