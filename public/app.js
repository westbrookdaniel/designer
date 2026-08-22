// designer canvas — vanilla JS, no build step

const world = document.getElementById("world");
const viewport = document.getElementById("viewport");
const layers = document.getElementById("layers");
const zoomLabel = document.getElementById("zoom-label");

let doc = { version: 1, boards: [], notes: [] };
let zoom = 1;
let panX = 0;
let panY = 0;
let selectedId = null; // board or note id
let editingNoteId = null;

// ---------- helpers ----------
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function applyTransform() {
  world.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  zoomLabel.textContent = Math.round(zoom * 100) + "%";
}

function screenToWorld(sx, sy) {
  return { x: (sx - panX) / zoom, y: (sy - panY) / zoom };
}

async function save() {
  await fetch("/api/design", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(doc),
  });
}

// ---------- undo / redo ----------
let undoStack = [];
let redoStack = [];

function pushUndo() {
  undoStack.push(JSON.stringify(doc));
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
}

async function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(doc));
  doc = JSON.parse(undoStack.pop());
  selectedId = null;
  editingNoteId = null;
  await save();
  render();
}

async function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(doc));
  doc = JSON.parse(redoStack.pop());
  selectedId = null;
  editingNoteId = null;
  await save();
  render();
}

// ---------- render ----------
function render() {
  const wasEditing = editingNoteId;
  world.textContent = "";

  for (const b of doc.boards) {
    const frame = el("div", "frame");
    frame.dataset.id = b.id;
    frame.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
    if (selectedId === b.id) frame.classList.add("selected");

    const label = el("div", "frame-label", b.name);
    label.draggable = false;
    frame.append(label);

    const iframe = el("iframe");
    iframe.src = `/boards/${encodeURIComponent(b.file)}?v=${Date.now()}`;
    frame.append(iframe);

    bindFrameDrag(frame, label, b);
    world.append(frame);
  }

  for (const n of doc.notes) {
    const note = el("div", "note");
    note.dataset.id = n.id;
    note.style.left = n.x + "px";
    note.style.top = n.y + "px";
    note.style.width = (n.w || 240) + "px";
    note.style.background = n.color || "#fde047";
    if (selectedId === n.id) note.classList.add("selected");

    const del = el("span", "note-del", "×");
    del.title = "Delete note";
    del.addEventListener("pointerdown", (e) => e.stopPropagation());
    del.addEventListener("click", () => {
      pushUndo();
      doc.notes = doc.notes.filter((x) => x.id !== n.id);
      selectedId = null;
      save();
      render();
    });
    note.append(del);

    if (wasEditing === n.id) {
      note.classList.add("editing");
      note.contentEditable = "true";
      note.innerText = n.text;
      note.focus();
      note.addEventListener("blur", () => {
        n.text = note.innerText.trim();
        editingNoteId = null;
        save();
        render();
      });
      note.addEventListener("keydown", (e) => {
        if (e.key === "Escape") note.blur();
        e.stopPropagation();
      });
    } else {
      note.innerText = n.text;
      note.addEventListener("dblclick", () => {
        pushUndo();
        editingNoteId = n.id;
        render();
      });
    }

    bindNoteDrag(note, n);
    world.append(note);
  }

  renderLayers();
}

function renderLayers() {
  layers.textContent = "";
  const mkItem = (id, name, color, isNote) => {
    const item = el("div", "layer-item" + (isNote ? " dot-note" : ""));
    if (selectedId === id) item.classList.add("selected");
    item.append(el("span", "dot"));
    item.lastChild.style.background = color;
    item.append(el("span", null, name));
    item.addEventListener("click", () => {
      select(id);
      centerOn(id);
    });
    return item;
  };
  for (const b of doc.boards) layers.append(mkItem(b.id, b.name, "#e2e8f0", false));
  for (const n of doc.notes)
    layers.append(mkItem(n.id, n.text.split("\n")[0].slice(0, 24) || "(empty)", n.color || "#fde047", true));
}

function select(id) {
  selectedId = id;
  for (const f of world.querySelectorAll(".frame")) f.classList.toggle("selected", f.dataset.id === id);
  for (const n of world.querySelectorAll(".note")) n.classList.toggle("selected", n.dataset.id === id);
  renderLayers();
}

function findSelected() {
  return (
    doc.boards.find((b) => b.id === selectedId) ||
    doc.notes.find((n) => n.id === selectedId) ||
    null
  );
}

// ---------- dragging ----------
function startDrag(e, onMove) {
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX;
  const startY = e.clientY;
  world.classList.add("dragging");
  function move(ev) {
    onMove(ev.clientX - startX, ev.clientY - startY);
  }
  function up() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    world.classList.remove("dragging");
    save();
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function bindFrameDrag(frame, label, board) {
  // drag by the label bar
  label.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    pushUndo();
    select(board.id);
    const ox = board.x;
    const oy = board.y;
    startDrag(e, (dx, dy) => {
      board.x = ox + dx / zoom;
      board.y = oy + dy / zoom;
      frame.style.left = board.x + "px";
      frame.style.top = board.y + "px";
    });
  });
  frame.addEventListener("pointerdown", (e) => {
    if (e.target === iframeOf(frame)) select(board.id);
  });
}

const iframeOf = (frame) => frame.querySelector("iframe");

function bindNoteDrag(note, n) {
  note.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || note.isContentEditable) return;
    pushUndo();
    select(n.id);
    const ox = n.x;
    const oy = n.y;
    startDrag(e, (dx, dy) => {
      n.x = ox + dx / zoom;
      n.y = oy + dy / zoom;
      note.style.left = n.x + "px";
      note.style.top = n.y + "px";
    });
  });
}

// ---------- pan & zoom ----------
function wheelZoomPan(sx, sy, deltaX, deltaY, modifier) {
  if (modifier) {
    zoomAt(sx, sy, Math.exp(-deltaY * 0.005));
  } else {
    panX -= deltaX;
    panY -= deltaY;
    applyTransform();
  }
}

viewport.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    wheelZoomPan(e.clientX, e.clientY, e.deltaX, e.deltaY, e.ctrlKey || e.metaKey);
  },
  { passive: false }
);

function zoomAt(sx, sy, factor) {
  const next = Math.min(Math.max(zoom * factor, 0.05), 4);
  const k = next / zoom;
  panX = sx - (sx - panX) * k;
  panY = sy - (sy - panY) * k;
  zoom = next;
  applyTransform();
}

document.getElementById("btn-undo").addEventListener("click", undo);
document.getElementById("btn-redo").addEventListener("click", redo);
document.getElementById("btn-zoom-in").addEventListener("click", () =>
  zoomAt(innerWidth / 2, innerHeight / 2, 1.25)
);
document.getElementById("btn-zoom-out").addEventListener("click", () =>
  zoomAt(innerWidth / 2, innerHeight / 2, 0.8)
);

// space+drag or middle-mouse pan
let spaceDown = false;
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat && !e.target.isContentEditable) {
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

viewport.addEventListener("pointerdown", (e) => {
  const pannable = spaceDown || e.button === 1 || e.target === viewport || e.target === world;
  if (!pannable) return;
  if (e.button === 0 && !spaceDown) select(null); // click empty canvas deselects
  const startX = e.clientX - panX;
  const startY = e.clientY - panY;
  viewport.classList.add("panning");
  function move(ev) {
    panX = ev.clientX - startX;
    panY = ev.clientY - startY;
    applyTransform();
  }
  function up() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    viewport.classList.remove("panning");
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
});

// dbl-click empty canvas → new note there
viewport.addEventListener("dblclick", (e) => {
  if (e.target !== viewport && e.target !== world) return;
  const p = screenToWorld(e.clientX, e.clientY);
  const colors = ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"];
  pushUndo();
  const n = {
    id: "note_" + Math.random().toString(36).slice(2, 8),
    x: p.x,
    y: p.y,
    w: 240,
    text: "",
    color: colors[doc.notes.length % colors.length],
  };
  doc.notes.push(n);
  save();
  selectedId = n.id;
  editingNoteId = n.id;
  render();
});

// delete key removes selected
window.addEventListener("keydown", (e) => {
  if (e.key !== "Backspace" && e.key !== "Delete") return;
  if (e.target.isContentEditable || ["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;
  const s = findSelected();
  if (!s) return;
  pushUndo();
  doc.boards = doc.boards.filter((b) => b.id !== s.id);
  doc.notes = doc.notes.filter((n) => n.id !== s.id);
  selectedId = null;
  save();
  render();
});

// cmd/ctrl+z undo, +shift redo
window.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
  if (e.target.isContentEditable || ["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;
  e.preventDefault();
  e.shiftKey ? redo() : undo();
});

// ---------- fit view ----------
function fit() {
  const items = [...doc.boards, ...doc.notes.map((n) => ({ x: n.x, y: n.y, w: n.w || 240, h: 120 }))];
  if (!items.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x);
    minY = Math.min(minY, it.y);
    maxX = Math.max(maxX, it.x + it.w);
    maxY = Math.max(maxY, it.y + (it.h ?? it.height));
  }
  const pad = 80;
  zoom = Math.min((innerWidth - pad * 2) / (maxX - minX), (innerHeight - pad * 2) / (maxY - minY), 1.5);
  panX = (innerWidth - (maxX - minX) * zoom) / 2 - minX * zoom;
  panY = (innerHeight - (maxY - minY) * zoom) / 2 - minY * zoom;
  applyTransform();
}
document.getElementById("btn-fit").addEventListener("click", fit);

function centerOn(id) {
  const s = findSelected();
  if (!s) return;
  const w = s.w || 240;
  const h = s.h || 140;
  panX = innerWidth / 2 - (s.x + w / 2) * zoom;
  panY = innerHeight / 2 - (s.y + h / 2) * zoom;
  applyTransform();
}

// ---------- toolbar actions ----------
document.getElementById("btn-add-note").addEventListener("click", () => {
  const p = screenToWorld(innerWidth / 2, innerHeight / 2);
  pushUndo();
  doc.notes.push({
    id: "note_" + Math.random().toString(36).slice(2, 8),
    x: p.x - 120,
    y: p.y - 60,
    w: 240,
    text: "",
  });
  save();
  render();
});

document.getElementById("btn-add-board").addEventListener("click", async () => {
  const name = prompt("Board name:", "Untitled");
  if (!name) return;
  await fetch("/api/board", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  load(); // server broadcasts design event anyway; this covers races
});

// ---------- wheel forwarding from boards ----------
window.addEventListener("message", (e) => {
  const m = e.data;
  if (!m || m.source !== "designer-board" || m.type !== "wheel") return;
  const board = doc.boards.find((b) => b.file === m.boardFile);
  if (!board) return;
  // map iframe-doc coords → canvas screen coords, then behave like a canvas wheel event
  const sx = (board.x + m.x) * zoom + panX;
  const sy = (board.y + m.y) * zoom + panY;
  wheelZoomPan(sx, sy, m.deltaX, m.deltaY, m.mod);
});

// ---------- live updates ----------
const es = new EventSource("/api/events");
es.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.type === "board") {
    const board = doc.boards.find((b) => b.file === msg.file);
    if (!board) return;
    const frame = world.querySelector(`.frame[data-id="${board.id}"]`);
    const iframe = frame && frame.querySelector("iframe");
    if (iframe) iframe.src = `/boards/${encodeURIComponent(msg.file)}?v=${Date.now()}`;
  } else if (msg.type === "design") {
    load({ keepViewport: true });
  }
};

// ---------- boot ----------
async function load(opts = {}) {
  const prevZoom = zoom, prevX = panX, prevY = panY;
  doc = await (await fetch("/api/design")).json();
  if (opts.keepViewport) {
    zoom = prevZoom; panX = prevX; panY = prevY;
  } else {
    applyTransform();
  }
  render();
  if (!opts.keepViewport && !bootFitted) {
    bootFitted = true;
    fit();
  }
}
let bootFitted = false;
load();
