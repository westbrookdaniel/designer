// Editor view: infinite canvas, artboards, notes, pan/zoom, undo/redo.

import { S, $, el, icons } from "./util.js";
import { api, jsonOpts, currentCanvasMeta } from "./data.js";

const world = $("#world");
const viewport = $("#viewport");
const layersEl = $("#layers");
const zoomLabel = $("#zoom-label");

// ---------- transforms ----------
export function applyTransform() {
  world.style.transform = `translate(${S.panX}px, ${S.panY}px) scale(${S.zoom})`;
  zoomLabel.textContent = Math.round(S.zoom * 100) + "%";
}

export function screenToWorld(sx, sy) {
  return { x: (sx - S.panX) / S.zoom, y: (sy - S.panY) / S.zoom };
}

export function wheelZoomPan(sx, sy, deltaX, deltaY, modifier) {
  if (modifier) zoomAt(sx, sy, Math.exp(-deltaY * 0.005));
  else {
    S.panX -= deltaX;
    S.panY -= deltaY;
    applyTransform();
  }
}

export function zoomAt(sx, sy, factor) {
  const next = Math.min(Math.max(S.zoom * factor, 0.05), 4);
  const k = next / S.zoom;
  S.panX = sx - (sx - S.panX) * k;
  S.panY = sy - (sy - S.panY) * k;
  S.zoom = next;
  applyTransform();
}

// ---------- persistence + history ----------
export async function save() {
  await api(`/api/design?canvas=${S.canvasId}`, jsonOpts("PUT", S.doc));
}

export function pushUndo() {
  S.undoStack.push(JSON.stringify(S.doc));
  if (S.undoStack.length > 100) S.undoStack.shift();
  S.redoStack.length = 0;
}

function resetHistory() {
  S.undoStack.length = 0;
  S.redoStack.length = 0;
}

export async function undo() {
  if (!S.undoStack.length) return;
  S.redoStack.push(JSON.stringify(S.doc));
  S.doc = JSON.parse(S.undoStack.pop());
  S.selectedId = null;
  S.editingNoteId = null;
  await save();
  renderEditor();
}

export async function redo() {
  if (!S.redoStack.length) return;
  S.undoStack.push(JSON.stringify(S.doc));
  S.doc = JSON.parse(S.redoStack.pop());
  S.selectedId = null;
  S.editingNoteId = null;
  await save();
  renderEditor();
}

// ---------- rendering ----------
export function renderEditor() {
  const wasEditing = S.editingNoteId;

  // ---- boards: reuse frame elements so iframes never reload on layout edits ----
  const existingFrames = new Map();
  for (const f of [...world.querySelectorAll(".frame")]) existingFrames.set(f.dataset.id, f);

  for (const b of S.doc.boards) {
    let frame = existingFrames.get(b.id);
    existingFrames.delete(b.id);

    if (!frame) {
      frame = el("div", "frame");
      frame.dataset.id = b.id;
      const iframe = el("iframe");
      iframe.addEventListener("pointerdown", (e) => {
        if (e.target.tagName === "IFRAME") select(frame.dataset.id);
      });
      frame.append(iframe);
      world.append(frame);
    }

    // geometry + selection in place
    frame.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
    frame.classList.toggle("selected", S.selectedId === b.id);

    // label is cheap — rebuild so its drag closure binds to the CURRENT board object
    frame.querySelectorAll(".frame-label").forEach((l) => l.remove());
    const label = el("div", "frame-label", b.name);
    label.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      pushUndo();
      select(b.id);
      const ox = b.x, oy = b.y;
      startDrag(e, (dx, dy) => {
        b.x = ox + dx / S.zoom;
        b.y = oy + dy / S.zoom;
        frame.style.left = b.x + "px";
        frame.style.top = b.y + "px";
      });
    });
    frame.prepend(label);

    // only touch src when the file actually changed — this is what kills the flash
    const iframe = frame.querySelector("iframe");
    if (iframe.dataset.file !== b.file || iframe.dataset.canvas !== S.canvasId) {
      iframe.dataset.file = b.file;
      iframe.dataset.canvas = S.canvasId;
      iframe.src = `/boards/${encodeURIComponent(b.file)}?canvas=${S.canvasId}&v=${Date.now()}`;
    }
  }

  // boards removed since last render
  for (const f of existingFrames.values()) f.remove();

  // ---- notes: rebuilt (cheap, no iframes); preserve in-flight edits ----
  world.querySelectorAll(".note").forEach((n) => n.remove());

  for (const n of S.doc.notes) {
    const note = el("div", "note");
    note.dataset.id = n.id;
    note.style.left = n.x + "px";
    note.style.top = n.y + "px";
    note.style.width = (n.w || 240) + "px";
    note.style.background = n.color || "#fde047";
    if (S.selectedId === n.id) note.classList.add("selected");

    const del = el("span", "note-del", "×");
    del.title = "Delete note";
    del.addEventListener("pointerdown", (e) => e.stopPropagation());
    del.addEventListener("click", () => {
      pushUndo();
      S.doc.notes = S.doc.notes.filter((x) => x.id !== n.id);
      S.selectedId = null;
      save();
      renderEditor();
    });
    note.append(del);

    if (wasEditing === n.id) {
      note.classList.add("editing");
      note.contentEditable = "true";
      note.innerText = n.text;
      note.focus();
      note.addEventListener("blur", () => {
        n.text = note.innerText.trim();
        S.editingNoteId = null;
        save();
        renderEditor();
      });
      note.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") note.blur();
      });
    } else {
      note.innerText = n.text;
      note.addEventListener("dblclick", () => {
        pushUndo();
        S.editingNoteId = n.id;
        renderEditor();
      });
    }

    note.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || note.isContentEditable) return;
      pushUndo();
      select(n.id);
      const ox = n.x, oy = n.y;
      startDrag(e, (dx, dy) => {
        n.x = ox + dx / S.zoom;
        n.y = oy + dy / S.zoom;
        note.style.left = n.x + "px";
        note.style.top = n.y + "px";
      });
    });
    world.append(note);
  }

  renderLayers();
  updateChrome();
}

function startDrag(e, onMove) {
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX, startY = e.clientY;
  world.classList.add("dragging");
  const move = (ev) => onMove(ev.clientX - startX, ev.clientY - startY);
  function up() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    world.classList.remove("dragging");
    save();
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

export function select(id) {
  S.selectedId = id;
  for (const f of world.querySelectorAll(".frame")) f.classList.toggle("selected", f.dataset.id === id);
  for (const n of world.querySelectorAll(".note")) n.classList.toggle("selected", n.dataset.id === id);
  renderLayers();
}

export function findSelected() {
  return (
    S.doc.boards.find((b) => b.id === S.selectedId) ||
    S.doc.notes.find((n) => n.id === S.selectedId) ||
    null
  );
}

function renderLayers() {
  layersEl.textContent = "";
  const mkItem = (id, name, color, isNote) => {
    const item = el("div", "layer-item" + (isNote ? " dot-note" : ""));
    if (S.selectedId === id) item.classList.add("selected");
    const dot = el("span", "dot");
    dot.style.background = color;
    item.append(dot, el("span", null, name));
    item.addEventListener("click", () => {
      select(id);
      centerOn(id);
    });
    return item;
  };
  for (const b of S.doc.boards) layersEl.append(mkItem(b.id, b.name, "#e2e8f0", false));
  for (const n of S.doc.notes)
    layersEl.append(mkItem(n.id, n.text.split("\n")[0].slice(0, 24) || "(empty)", n.color || "#fde047", true));
}

export function updateChrome() {
  const meta = currentCanvasMeta();
  $("#canvas-name").textContent = meta ? meta.name : "no canvas";
}

// ---------- fit / center ----------
export function fit() {
  const items = [...S.doc.boards, ...S.doc.notes.map((n) => ({ x: n.x, y: n.y, w: n.w || 240, h: 140 }))];
  if (!items.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x);
    minY = Math.min(minY, it.y);
    maxX = Math.max(maxX, it.x + it.w);
    maxY = Math.max(maxY, it.y + it.h);
  }
  const pad = 80;
  S.zoom = Math.min((innerWidth - pad * 2) / (maxX - minX), (innerHeight - pad * 2) / (maxY - minY), 1.5);
  S.panX = (innerWidth - (maxX - minX) * S.zoom) / 2 - minX * S.zoom;
  S.panY = (innerHeight - (maxY - minY) * S.zoom) / 2 - minY * S.zoom;
  applyTransform();
}

export function centerOn(id) {
  const s = findSelected();
  if (!s) return;
  S.panX = innerWidth / 2 - (s.x + (s.w || 240) / 2) * S.zoom;
  S.panY = innerHeight / 2 - (s.y + (s.h || 140) / 2) * S.zoom;
  applyTransform();
}

// ---------- interactions ----------
viewport.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    wheelZoomPan(e.clientX, e.clientY, e.deltaX, e.deltaY, e.ctrlKey || e.metaKey);
  },
  { passive: false }
);

$("#btn-zoom-in").addEventListener("click", () => zoomAt(innerWidth / 2, innerHeight / 2, 1.25));
$("#btn-zoom-out").addEventListener("click", () => zoomAt(innerWidth / 2, innerHeight / 2, 0.8));
$("#btn-fit").addEventListener("click", fit);
$("#btn-undo").addEventListener("click", undo);
$("#btn-redo").addEventListener("click", redo);

let spaceDown = false;
window.addEventListener("keydown", (e) => {
  if (
    e.code === "Space" &&
    !e.repeat &&
    !e.target.isContentEditable &&
    e.target.tagName !== "INPUT"
  ) {
    spaceDown = true;
    viewport.style.cursor = "grab";
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") {
    spaceDown = false;
    viewport.style.cursor = "default";
  }
});
const panning = () => spaceDown; // hold space to pan — no tool switching

viewport.addEventListener("pointerdown", (e) => {
  const pannable = e.button === 1 || panning() || e.target === viewport || e.target === world;
  if (!pannable) return;
  if (e.button === 0 && !panning()) select(null);
  const startX = e.clientX - S.panX, startY = e.clientY - S.panY;
  viewport.classList.add("panning");
  const move = (ev) => {
    S.panX = ev.clientX - startX;
    S.panY = ev.clientY - startY;
    applyTransform();
  };
  function up() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    viewport.classList.remove("panning");
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
});

viewport.addEventListener("dblclick", (e) => {
  if (e.target !== viewport && e.target !== world) return;
  const colors = ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"];
  pushUndo();
  const p = screenToWorld(e.clientX, e.clientY);
  S.doc.notes.push({
    id: "note_" + Math.random().toString(36).slice(2, 8),
    x: p.x,
    y: p.y,
    w: 240,
    text: "",
    color: colors[S.doc.notes.length % colors.length],
  });
  save();
  S.selectedId = S.doc.notes[S.doc.notes.length - 1].id;
  S.editingNoteId = S.selectedId;
  renderEditor();
});

$("#btn-add-note").addEventListener("click", () => {
  const p = screenToWorld(innerWidth / 2, innerHeight / 2);
  pushUndo();
  S.doc.notes.push({
    id: "note_" + Math.random().toString(36).slice(2, 8),
    x: p.x - 120,
    y: p.y - 60,
    w: 240,
    text: "",
  });
  save();
  renderEditor();
});

// wheel events forwarded from board iframes
window.addEventListener("message", (e) => {
  const m = e.data;
  if (!m || m.source !== "designer-board" || m.type !== "wheel") return;
  const board = S.doc.boards.find((b) => b.file === m.boardFile);
  if (!board) return;
  const sx = (board.x + m.x) * S.zoom + S.panX;
  const sy = (board.y + m.y) * S.zoom + S.panY;
  wheelZoomPan(sx, sy, m.deltaX, m.deltaY, m.mod);
});

/** Reload doc from server. resetHistory clears undo/redo — used when the
 *  change came from outside this client so snapshots can't time-travel. */
export async function loadDoc(opts = {}) {
  const pz = S.zoom, px = S.panX, py = S.panY;
  if (!S.canvasId) {
    S.doc = { version: 1, boards: [], notes: [] };
    renderEditor();
    applyTransform();
    return;
  }
  const fresh = await api(`/api/design?canvas=${S.canvasId}`);
  if (opts.skipIfUnchanged && JSON.stringify(fresh) === JSON.stringify(S.doc)) return;
  S.doc = fresh;
  if (opts.resetHistory) resetHistory();
  if (opts.keepViewport) {
    S.zoom = pz; S.panX = px; S.panY = py;
    applyTransform();
  }
  renderEditor();
  if (!opts.keepViewport && !S.bootFitted) {
    S.bootFitted = true;
    fit();
  }
}
