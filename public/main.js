// Entry point: boot, toolbar wiring, keyboard, SSE.

import { S, $ } from "./js/util.js";
import { api, fetchRegistry, pickDefaultCanvas } from "./js/data.js";
import { loadDoc, undo, redo, updateChrome } from "./js/editor.js";
import { setView } from "./js/router.js";
import { togglePalette, isPaletteOpen } from "./js/palette.js";
import { renderGrid } from "./js/home.js";
import { renderArchive } from "./js/archive.js";

// ---------- toolbar ----------
$("#btn-home").addEventListener("click", () => setView("home"));
$("#btn-canvas-list").addEventListener("click", () => setView("home"));
$("#btn-open-archive").addEventListener("click", () => setView("archive"));
$("#btn-back-home").addEventListener("click", () => setView("home"));
$("#home-search").addEventListener("click", () => togglePalette(true));

for (const btn of document.querySelectorAll(".tool")) {
  btn.addEventListener("click", () => {
    S.currentTool = btn.dataset.tool;
    document.querySelectorAll(".tool").forEach((b) => b.classList.toggle("active", b === btn));
    $("#viewport").style.cursor = S.currentTool === "pan" ? "grab" : "default";
  });
}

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
    if (e.key === "v") document.querySelector('.tool[data-tool="select"]').click();
    if (e.key === "h") document.querySelector('.tool[data-tool="pan"]').click();
    if (e.shiftKey && (e.key === "!" || e.key === "1")) {
      import("./js/editor.js").then((m) => m.fit());
    }
    if (e.key === "Backspace" || e.key === "Delete") deleteSelected();
  }
});

async function deleteSelected() {
  const { findSelected, pushUndo, save, renderEditor } = await import("./js/editor.js");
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
  const editor = await import("./js/editor.js");

  if (msg.type === "board" && msg.canvas === S.canvasId) {
    const board = S.doc.boards.find((b) => b.file === msg.file);
    if (!board) return;
    const frame = $("#world")?.querySelector(`.frame[data-id="${board.id}"]`);
    const iframe = frame?.querySelector("iframe");
    if (iframe) iframe.src = `/boards/${encodeURIComponent(msg.file)}?canvas=${S.canvasId}&v=${Date.now()}`;
  } else if (msg.type === "design" && msg.canvas === S.canvasId) {
    // change came from outside this client — history can't time-travel past it
    await editor.loadDoc({ keepViewport: true, resetHistory: true });
  } else if (msg.type === "registry") {
    await fetchRegistry();
    updateChrome();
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
