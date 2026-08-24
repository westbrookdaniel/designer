// Entry point: boot, toolbar wiring, keyboard, SSE.

import { S, $, SESSION } from "./js/util.js";
import { api, fetchRegistry, pickDefaultCanvas } from "./js/data.js";
import { loadDoc, undo, redo, updateChrome, fit, findSelected, pushUndo, save, renderEditor } from "./js/editor.js";
import { setView } from "./js/router.js";
import { togglePalette, isPaletteOpen } from "./js/palette.js";
import { renderGrid } from "./js/home.js";
import { renderArchive } from "./js/archive.js";

// ---------- toolbar ----------
$("#btn-open-archive").addEventListener("click", () => setView("archive"));
$("#btn-back-home").addEventListener("click", () => setView("home"));

// toolbar canvas name → switch-canvas menu
$("#btn-canvas-list").addEventListener("click", (e) => {
  import("./js/menu.js").then(({ openMenu }) => {
    import("./js/data.js").then(({ sortedCanvases, createCanvas }) => {
      openMenu(e.currentTarget, [
        ...sortedCanvases().map((c) => ({
          label: c.name,
          checked: c.id === S.canvasId,
          run: () => openCanvas(c.id),
        })),
        "-",
        { label: "All canvases…", run: () => setView("home") },
        { label: "Open archive…", run: () => setView("archive") },
        {
          label: "New canvas…",
          run: async () => {
            const { showPrompt } = await import("./js/dialog.js");
            const name = await showPrompt({ title: "New canvas", placeholder: "Canvas name", confirm: "Create" });
            if (!name) return;
            const c = await createCanvas(name);
            openCanvas(c.id);
          },
        },
      ]);
    });
  });
});
$("#home-search").addEventListener("click", () => togglePalette(true));

// ---------- keyboard ----------
window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    togglePalette();
    return;
  }
  if (isPaletteOpen()) return;

  const typing = e.target.isContentEditable || ["INPUT", "TEXTAREA"].includes(e.target.tagName);

  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !typing) {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
  }
  if (!typing && S.view === "editor") {
    if (e.shiftKey && (e.key === "!" || e.key === "1")) fit();
    if (e.key === "Backspace" || e.key === "Delete") deleteSelected();
  }
});

async function deleteSelected() {
  const s = findSelected();
  if (!s) return;
  pushUndo();
  S.doc.boards = S.doc.boards.filter((b) => b.id !== s.id);
  S.doc.notes = S.doc.notes.filter((n) => n.id !== s.id);
  S.selectedId = null;
  await save();
  renderEditor();
}

window.addEventListener("keydown", (e) => {
  if (!((e.metaKey || e.ctrlKey) && e.shiftKey)) return;
  const k = e.key.toLowerCase();
  if (k === "n") {
    e.preventDefault();
    import("./js/data.js").then(async ({ createCanvas }) => {
      const name = prompt("Canvas name:", "Untitled");
      if (name) document.dispatchEvent(new CustomEvent("designer:open-canvas", { detail: (await createCanvas(name)).id }));
    });
  }
  if (k === "a") {
    e.preventDefault();
    setView("archive");
  }
});

// ---------- SSE ----------
const es = new EventSource("/api/events");
es.onmessage = async (ev) => {
  let msg;
  try {
    msg = JSON.parse(ev.data);
  } catch {
    return;
  }
  if (msg.type === "board" && msg.canvas === S.canvasId) {
    const board = S.doc.boards.find((b) => b.file === msg.file);
    if (!board) return;
    const frame = $("#world")?.querySelector(`.frame[data-id="${board.id}"]`);
    const iframe = frame?.querySelector("iframe");
    if (iframe) iframe.src = `/boards/${encodeURIComponent(msg.file)}?canvas=${S.canvasId}&v=${Date.now()}`;
  } else if (msg.type === "design" && msg.canvas === S.canvasId && msg.origin !== SESSION) {
    // change came from outside this client; unchanged content is skipped so
    // echoes can't wipe undo history or rebuild iframes mid-edit
    await loadDoc({ keepViewport: true, resetHistory: true, skipIfUnchanged: true });
  } else if (msg.type === "registry") {
    await fetchRegistry();
    updateChrome();
    void 0;
    if (S.view === "home") renderGrid();
    if (S.view === "archive") renderArchive();
  }
};

// ---------- boot ----------
(async function boot() {
  await fetchRegistry();
  S.canvasId = pickDefaultCanvas();
  if (S.canvasId) localStorage.setItem("designer.canvas", S.canvasId);
  await loadDoc();
  setView("editor");
})();
