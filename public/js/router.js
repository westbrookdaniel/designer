// View router: editor | home | archive, plus canvas opening.

import { S, $ } from "./util.js";
import { fetchRegistry, pickDefaultCanvas } from "./data.js";
import { renderEditor, loadDoc } from "./editor.js";
import { renderGrid } from "./home.js";
import { renderArchive } from "./archive.js";
import { syncPaletteView, togglePalette } from "./palette.js";
import { closeCtxMenu } from "./ctxmenu.js";

const bar = $("#bar");
const layersEl = $("#layers");

export function setView(v) {
  S.view = v;
  syncPaletteView(v);
  $("#home-view").hidden = v !== "home";
  $("#archive-view").hidden = v !== "archive";
  bar.style.display = v === "editor" ? "" : "none";
  layersEl.style.display = v === "editor" ? "" : "none";
  closeCtxMenu();
  if (v === "editor") import("./util.js").then((u) => u.icons());
  if (v === "home") renderGrid();
  if (v === "archive") renderArchive();
}

export async function openCanvas(id) {
  if (!id) {
    // current canvas was deleted — fall back to a default
    await fetchRegistry();
    id = pickDefaultCanvas();
  }
  S.canvasId = id;
  localStorage.setItem("designer.canvas", id ?? "");
  S.undoStack.length = 0;
  S.redoStack.length = 0;
  S.selectedId = null;
  S.editingNoteId = null;
  S.bootFitted = false;
  await loadDoc();
  setView("editor");
}

document.addEventListener("designer:open-canvas", (e) => openCanvas(e.detail));
