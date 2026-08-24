# Port plan: React + shadcn on Bun native fullstack

Reference while working. Source docs: https://bun.com/docs/bundler/fullstack

## Decisions

- **Tooling**: Bun fullstack dev server (no Vite). `import index from "./frontend/index.html"` +
  `routes: { "/": index }`; existing `handle()` stays as `fetch` fallback for `/api/*`, `/boards/*`, SSE.
- **shadcn**: manual setup (no CLI) — Tailwind v4 via `bun-plugin-tailwind` (bunfig.toml),
  hand-added Radix deps, component sources in `frontend/src/components/ui/`. Frontend imports stay
  relative because Bun's HMR resolver and TypeScript 5.9 disagree about deprecated `baseUrl` paths.
- **State flow** (the simplification):
  ```
  files on disk (source of truth)
     ↓ SSE = invalidation signals only
  React Query  ← registry + design reads; all mutations invalidate
  zustand      ← UI-only: view, selection, zoom mirror, prefs
  engine.ts    ← doc working-set + undo/redo + canvas DOM (imperative class)
  ```
- **Canvas**: React never touches iframes. `canvas/engine.ts` is a plain class (port of editor.js,
  frame-reuse logic verbatim); `CanvasView.tsx` mounts it via ref (~30 lines).
- **Browser routes**: `/` is the canvas list, `/canvas/:id` is an editor, and `/archive` is the archive.
- Deleted at cutover: `S` god-object, render orchestration, menu.js/dialog.js/ctxmenu.js,
  gen-assets.ts, assets.gen.ts, public/js/*.

## Phases

- [x] **0 — Spike (go/no-go)**: frontend-dev.ts proxy server (port 4518) serving React hello-world
      with HMR, proxying /api + /boards + SSE to :4517. Verify: HMR works, API proxy works incl.
      SSE streaming, `bun build --compile` embeds the bundled frontend.
      Fallback if compile-embed fails: keep gen-assets pointed at Bun's build output.
- [x] **1 — Foundation**: deps, tsconfig paths, globals.css theme tokens (existing palette →
      shadcn vars), typed api client, QueryClientProvider, useSSE() hook (origin filter lives here),
      zustand store, useLocalPref.
- [x] **2 — shadcn primitives (manual)**: button, input, separator, dropdown-menu, dialog,
      alert-dialog, tooltip, toggle-group, scroll-area, command (cmdk).
- [x] **3 — CRUD views**: App view switch, HomeView (grid/list, sort, favourite, kebab menus),
      ArchiveView, Toolbar (canvas-name dropdown, note btn, undo/redo, zoom, fit),
      New/Rename/Delete dialogs, SSE invalidation wiring. Delete vanilla equivalents.
- [x] **4 — Palette**: Command-based ⌘K palette (canvases + actions).
- [x] **5 — Canvas**: port editor.js → canvas/engine.ts (class), CanvasView.tsx adapter,
      layers panel in React. Frame-reuse + origin-tag logic ported verbatim.
- [x] **6 — Cutover**: server.ts routes: {"/": index} + fetch fallback; delete public/js/,
      gen-assets, assets.gen, vanilla entry; binary rebuild; dev-browser regression trio
      (iframe flash markers, undo-through-echo, menu keyboard nav); 27 tests green;
      README/help updates; commit + push; `designer upgrade`.

## Rules

- API/CLI/tests untouched throughout — only the browser layer swaps.
- Engine owns `#world`; React owns chrome. Violations reintroduce the flash-bug class.
- SSE origin filter (x-designer-origin) must survive: clients ignore their own echoes.
- Undo history resets only on genuinely external changes.
