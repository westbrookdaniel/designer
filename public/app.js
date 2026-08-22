// designer — segmented toolbar, My Designs home grid, archive, ⌘K palette

const $ = (s) => document.querySelector(s);
const world = $("#world");
const viewport = $("#viewport");
const layersEl = $("#layers");
const zoomLabel = $("#zoom-label");
const bar = $("#bar");

// ---------- state ----------
let registry = []; // [{id,name,color,pinned,archived,order,updatedAt,boards[],notesCount}]
let canvasId = null;
let doc = { version: 1, boards: [], notes: [] };
let view = "editor"; // editor | home | archive
let zoom = 1, panX = 0, panY = 0;
let selectedId = null, editingNoteId = null;
let currentTool = "select";
let undoStack = [], redoStack = [];
let bootFitted = false;

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const icons = () => window.lucide && lucide.createIcons();
const timeAgo = (ts) => {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24); if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
};

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}
const jsonOpts = (method, body) => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// ---------- registry / canvas management ----------
async function fetchRegistry() {
  const r = await api("/api/registry");
  registry = r.canvases;
}

function currentCanvasMeta() {
  return registry.find((c) => c.id === canvasId) || null;
}

function pickDefaultCanvas() {
  const saved = localStorage.getItem("designer.canvas");
  if (saved && registry.some((c) => c.id === saved)) return saved;
  const first = registry.filter((c) => !c.archived).sort((a, b) => a.order - b.order)[0];
  return first?.id ?? null;
}

function sortedCanvases() {
  const live = registry.filter((c) => !c.archived);
  const pinned = live.filter((c) => c.pinned).sort((a, b) => a.order - b.order);
  const rest = live.filter((c) => !c.pinned).sort((a, b) => a.order - b.order);
  return [...pinned, ...rest];
}

async function createCanvas(name) {
  const r = await api("/api/canvases", jsonOpts("POST", { name }));
  await fetchRegistry();
  return r.canvas;
}

// ---------- views ----------
function setView(v) {
  view = v;
  $("#home-view").hidden = v !== "home";
  $("#archive-view").hidden = v !== "archive";
  bar.style.display = v === "editor" ? "" : "none";
  layersEl.style.display = v === "editor" ? "" : "none";
  closeCtxMenu();
  if (v === "editor") icons();
  if (v === "home") renderGrid();
  if (v === "archive") renderArchive();
}

// ---------- editor ----------
function applyTransform() {
  world.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  zoomLabel.textContent = Math.round(zoom * 100) + "%";
}
function screenToWorld(sx, sy) {
  return { x: (sx - panX) / zoom, y: (sy - panY) / zoom };
}

async function save() {
  await api(`/api/design?canvas=${canvasId}`, jsonOpts("PUT", doc));
}

function pushUndo() {
  undoStack.push(JSON.stringify(doc));
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
}
async function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(doc));
  doc = JSON.parse(undoStack.pop());
  selectedId = null; editingNoteId = null;
  await save(); renderEditor();
}
async function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(doc));
  doc = JSON.parse(redoStack.pop());
  selectedId = null; editingNoteId = null;
  await save(); renderEditor();
}

function renderEditor() {
  const wasEditing = editingNoteId;
  world.textContent = "";

  for (const b of doc.boards) {
    const frame = el("div", "frame");
    frame.dataset.id = b.id;
    frame.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
    if (selectedId === b.id) frame.classList.add("selected");

    const label = el("div", "frame-label", b.name);
    label.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || currentTool === "pan") return;
      pushUndo();
      select(b.id);
      const ox = b.x, oy = b.y;
      startDrag(e, (dx, dy) => {
        b.x = ox + dx / zoom; b.y = oy + dy / zoom;
        frame.style.left = b.x + "px"; frame.style.top = b.y + "px";
      });
    });
    frame.append(label);

    const iframe = el("iframe");
    iframe.src = `/boards/${encodeURIComponent(b.file)}?canvas=${canvasId}&v=${Date.now()}`;
    frame.append(iframe);
    frame.addEventListener("pointerdown", (e) => {
      if (currentTool === "pan") return;
      if (e.target.tagName === "IFRAME") select(b.id);
    });
    world.append(frame);
  }

  for (const n of doc.notes) {
    const note = el("div", "note");
    note.dataset.id = n.id;
    note.style.left = n.x + "px"; note.style.top = n.y + "px";
    note.style.width = (n.w || 240) + "px";
    note.style.background = n.color || "#fde047";
    if (selectedId === n.id) note.classList.add("selected");

    const del = el("span", "note-del", "×");
    del.title = "Delete note";
    del.addEventListener("pointerdown", (e) => e.stopPropagation());
    del.addEventListener("click", () => {
      pushUndo();
      doc.notes = doc.notes.filter((x) => x.id !== n.id);
      selectedId = null; save(); renderEditor();
    });
    note.append(del);

    if (wasEditing === n.id) {
      note.classList.add("editing");
      note.contentEditable = "true";
      note.innerText = n.text;
      note.focus();
      note.addEventListener("blur", () => {
        n.text = note.innerText.trim();
        editingNoteId = null; save(); renderEditor();
      });
      note.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") note.blur();
      });
    } else {
      note.innerText = n.text;
      note.addEventListener("dblclick", () => {
        pushUndo();
        editingNoteId = n.id; renderEditor();
      });
    }

    note.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || note.isContentEditable || currentTool === "pan") return;
      pushUndo();
      select(n.id);
      const ox = n.x, oy = n.y;
      startDrag(e, (dx, dy) => {
        n.x = ox + dx / zoom; n.y = oy + dy / zoom;
        note.style.left = n.x + "px"; note.style.top = n.y + "px";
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

function select(id) {
  selectedId = id;
  for (const f of world.querySelectorAll(".frame")) f.classList.toggle("selected", f.dataset.id === id);
  for (const n of world.querySelectorAll(".note")) n.classList.toggle("selected", n.dataset.id === id);
  renderLayers();
}

function findSelected() {
  return doc.boards.find((b) => b.id === selectedId) || doc.notes.find((n) => n.id === selectedId) || null;
}

function renderLayers() {
  layersEl.textContent = "";
  const mkItem = (id, name, color, isNote) => {
    const item = el("div", "layer-item" + (isNote ? " dot-note" : ""));
    if (selectedId === id) item.classList.add("selected");
    const dot = el("span", "dot"); dot.style.background = color;
    item.append(dot, el("span", null, name));
    item.addEventListener("click", () => { select(id); centerOn(id); });
    return item;
  };
  for (const b of doc.boards) layersEl.append(mkItem(b.id, b.name, "#e2e8f0", false));
  for (const n of doc.notes)
    layersEl.append(mkItem(n.id, n.text.split("\n")[0].slice(0, 24) || "(empty)", n.color || "#fde047", true));
}

function updateChrome() {
  const meta = currentCanvasMeta();
  $("#canvas-name").textContent = meta ? meta.name : "no canvas";
}

// ---------- pan & zoom ----------
function wheelZoomPan(sx, sy, deltaX, deltaY, modifier) {
  if (modifier) zoomAt(sx, sy, Math.exp(-deltaY * 0.005));
  else { panX -= deltaX; panY -= deltaY; applyTransform(); }
}

viewport.addEventListener("wheel", (e) => {
  e.preventDefault();
  wheelZoomPan(e.clientX, e.clientY, e.deltaX, e.deltaY, e.ctrlKey || e.metaKey);
}, { passive: false });

function zoomAt(sx, sy, factor) {
  const next = Math.min(Math.max(zoom * factor, 0.05), 4);
  const k = next / zoom;
  panX = sx - (sx - panX) * k;
  panY = sy - (sy - panY) * k;
  zoom = next;
  applyTransform();
}

$("#btn-zoom-in").addEventListener("click", () => zoomAt(innerWidth / 2, innerHeight / 2, 1.25));
$("#btn-zoom-out").addEventListener("click", () => zoomAt(innerWidth / 2, innerHeight / 2, 0.8));

let spaceDown = false;
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat && !e.target.isContentEditable && e.target.tagName !== "INPUT") {
    spaceDown = true; viewport.style.cursor = "grab";
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") { spaceDown = false; viewport.style.cursor = "default"; }
});
function panning() { return spaceDown || currentTool === "pan"; }

viewport.addEventListener("pointerdown", (e) => {
  const pannable = e.button === 1 || panning() || e.target === viewport || e.target === world;
  if (!pannable) return;
  if (e.button === 0 && !panning()) select(null);
  const startX = e.clientX - panX, startY = e.clientY - panY;
  viewport.classList.add("panning");
  const move = (ev) => { panX = ev.clientX - startX; panY = ev.clientY - startY; applyTransform(); };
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
  doc.notes.push({
    id: "note_" + Math.random().toString(36).slice(2, 8),
    x: p.x, y: p.y, w: 240, text: "",
    color: colors[doc.notes.length % colors.length],
  });
  save();
  selectedId = doc.notes[doc.notes.length - 1].id;
  editingNoteId = selectedId;
  renderEditor();
});

// ---------- fit / center ----------
function fit() {
  const items = [...doc.boards, ...doc.notes.map((n) => ({ x: n.x, y: n.y, w: n.w || 240, h: 140 }))];
  if (!items.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x); minY = Math.min(minY, it.y);
    maxX = Math.max(maxX, it.x + it.w); maxY = Math.max(maxY, it.y + it.h);
  }
  const pad = 80;
  zoom = Math.min((innerWidth - pad * 2) / (maxX - minX), (innerHeight - pad * 2) / (maxY - minY), 1.5);
  panX = (innerWidth - (maxX - minX) * zoom) / 2 - minX * zoom;
  panY = (innerHeight - (maxY - minY) * zoom) / 2 - minY * zoom;
  applyTransform();
}
function centerOn(id) {
  const s = findSelected();
  if (!s) return;
  panX = innerWidth / 2 - (s.x + (s.w || 240) / 2) * zoom;
  panY = innerHeight / 2 - (s.y + (s.h || 140) / 2) * zoom;
  applyTransform();
}

// ---------- toolbar ----------
$("#btn-home").addEventListener("click", () => setView("home"));
$("#btn-canvas-list").addEventListener("click", () => setView("home"));
$("#home-search").addEventListener("click", () => togglePalette(true));
$("#btn-open-archive").addEventListener("click", () => setView("archive"));
$("#btn-back-home").addEventListener("click", () => setView("home"));
$("#btn-undo").addEventListener("click", undo);
$("#btn-redo").addEventListener("click", redo);
$("#btn-fit").addEventListener("click", fit);
$("#btn-center").addEventListener("click", () => (findSelected() ? centerOn(selectedId) : fit()));

for (const btn of document.querySelectorAll(".tool")) {
  btn.addEventListener("click", () => {
    currentTool = btn.dataset.tool;
    document.querySelectorAll(".tool").forEach((b) => b.classList.toggle("active", b === btn));
    viewport.style.cursor = currentTool === "pan" ? "grab" : "default";
  });
}

$("#btn-add-note").addEventListener("click", () => {
  const p = screenToWorld(innerWidth / 2, innerHeight / 2);
  pushUndo();
  doc.notes.push({ id: "note_" + Math.random().toString(36).slice(2, 8), x: p.x - 120, y: p.y - 60, w: 240, text: "" });
  save(); renderEditor();
});

$("#btn-add-board").addEventListener("click", async () => {
  const name = prompt("Board name:", "Untitled");
  if (!name) return;
  await api(`/api/board?canvas=${canvasId}`, jsonOpts("POST", { name }));
  await loadDoc({ keepViewport: true });
});

// ---------- keyboard ----------
window.addEventListener("keydown", (e) => {
  // palette open? handled separately below
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    togglePalette();
    return;
  }
  if (paletteOpen) return;

  const typing = e.target.isContentEditable || ["INPUT", "TEXTAREA"].includes(e.target.tagName);

  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !typing) {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
  }
  if (!typing && view === "editor") {
    if (e.key === "v") document.querySelector('.tool[data-tool="select"]').click();
    if (e.key === "h") document.querySelector('.tool[data-tool="pan"]').click();
    if (e.key === "!" || (e.shiftKey && e.key === "1")) fit();
    if (e.key === "Backspace" || e.key === "Delete") {
      const s = findSelected();
      if (!s) return;
      pushUndo();
      doc.boards = doc.boards.filter((b) => b.id !== s.id);
      doc.notes = doc.notes.filter((n) => n.id !== s.id);
      selectedId = null; save(); renderEditor();
    }
  }
});

// ---------- home grid ----------
async function renderGrid() {
  await fetchRegistry();
  updateChrome();
  const grid = $("#canvas-grid");
  grid.textContent = "";
  const list = sortedCanvases();
  const archivedCount = registry.filter((c) => c.archived).length;
  $("#archive-count").textContent =
    archivedCount ? `${archivedCount} archived · kept until deleted` : "nothing archived";

  for (const c of list) grid.append(canvasCard(c));
  const newCard = el("div", "card newcard", "＋ New canvas");
  newCard.addEventListener("click", async () => {
    const name = prompt("Canvas name:", "Untitled");
    if (!name) return;
    await createCanvas(name);
    renderGrid();
  });
  grid.append(newCard);
  icons();
}

function canvasCard(c) {
  const card = el("div", "card");
  card.draggable = true;
  card.dataset.id = c.id;

  const thumb = el("div", "thumb");
  if (c.boards?.length) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of c.boards) {
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
    }
    const bw = maxX - minX || 1, bh = maxY - minY || 1;
    const scale = Math.min(220 / bw, 100 / bh);
    const offX = (260 - bw * scale) / 2, offY = (130 - bh * scale) / 2;
    for (const b of c.boards.slice(0, 12)) {
      const m = el("div", "miniboard");
      m.style.cssText = `left:${offX + (b.x - minX) * scale}px;top:${offY + (b.y - minY) * scale}px;width:${Math.max(b.w * scale, 4)}px;height:${Math.max(b.h * scale, 3)}px;`;
      thumb.append(m);
    }
  }
  card.append(thumb);

  const row = el("div", "cardrow");
  const dot = el("span", "cdot"); dot.style.background = c.archived ? "#555" : c.color;
  row.append(dot);

  const name = el("span", "cname");
  if (renamingId === c.id) {
    const input = el("input", "rename-input");
    input.value = c.name;
    const commit = async () => {
      renamingId = null;
      const v = input.value.trim();
      if (v && v !== c.name) await patchCanvas(c.id, { name: v });
      renderGrid();
    };
    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") input.blur();
      if (e.key === "Escape") { renamingId = null; renderGrid(); }
    });
    name.append(input);
    setTimeout(() => { input.focus(); input.select(); });
  } else {
    name.textContent = c.name;
    if (c.pinned) { const s = el("span", "pstar-inline", "★"); name.append(s); }
  }
  row.append(name);

  const star = el("button", "starbtn" + (c.pinned ? " pinned" : ""));
  star.innerHTML = '<i data-lucide="star"></i>';
  star.title = c.pinned ? "Unpin" : "Pin to top";
  star.addEventListener("click", async (e) => {
    e.stopPropagation();
    await patchCanvas(c.id, { pinned: !c.pinned });
    renderGrid();
  });
  row.append(star);

  row.append(el("span", "cmeta", `${c.boards?.length ?? 0} boards · ${timeAgo(c.updatedAt)}`));

  const kebab = el("button", "kebabbtn");
  kebab.innerHTML = '<i data-lucide="ellipsis"></i>';
  kebab.addEventListener("click", (e) => {
    e.stopPropagation();
    openCtxMenu(e.clientX, e.clientY, [
      { label: "Rename…", k: "⌘R", run: () => { renamingId = c.id; renderGrid(); } },
      ...(c.archived
        ? []
        : [{ label: c.pinned ? "Unpin ★" : "Pin to top", k: "⇧⌘P", run: async () => { await patchCanvas(c.id, { pinned: !c.pinned }); renderGrid(); } }]),
      ...(c.archived
        ? []
        : [{ label: "Duplicate", k: "⌘D", run: async () => { await api(`/api/canvas/${c.id}/duplicate`, { method: "POST" }); renderGrid(); } }]),
      c.archived
        ? { label: "Restore", k: "", run: async () => { await patchCanvas(c.id, { archived: false }); renderGrid(); } }
        : { label: "Archive", k: "⌫", run: async () => { await patchCanvas(c.id, { archived: true }); renderGrid(); } },
      ...(c.archived ? [{ label: "Delete forever…", danger: true, run: () => deleteForever(c) }] : []),
    ]);
  });
  row.append(kebab);

  card.append(row);

  card.addEventListener("click", () => {
    if (!c.archived && renamingId !== c.id) openCanvas(c.id);
  });

  // drag to reorder (non-archived only)
  if (!c.archived) {
    card.addEventListener("dragstart", () => { dragSrcId = c.id; card.classList.add("dragging"); });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));
    card.addEventListener("dragover", (e) => e.preventDefault());
    card.addEventListener("drop", async (e) => {
      e.preventDefault();
      if (!dragSrcId || dragSrcId === c.id) return;
      const ids = sortedCanvases().map((x) => x.id);
      const from = ids.indexOf(dragSrcId), to = ids.indexOf(c.id);
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      dragSrcId = null;
      // persist new order: index = order
      await Promise.all(ids.map((id, i) => patchCanvasSilent(id, i)));
      await fetchRegistry();
      renderGrid();
    });
  }
  return card;
}

let renamingId = null;
let dragSrcId = null;

async function patchCanvas(id, body) {
  await api(`/api/canvas/${id}`, jsonOpts("PATCH", body));
  await fetchRegistry();
  updateChrome();
}

// fallback ordering via individual patches
async function patchCanvasSilent(id, order) {
  try { await fetch(`/api/canvas/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ order }) }); } catch {}
}

async function deleteForever(c) {
  if (!confirm(`Delete "${c.name}" forever? This cannot be undone.`)) return;
  await api(`/api/canvas/${c.id}`, { method: "DELETE" });
  await fetchRegistry();
  if (canvasId === c.id) { canvasId = pickDefaultCanvas(); localStorage.setItem("designer.canvas", canvasId ?? ""); await loadDoc(); }
  renderArchive();
}

async function openCanvas(id) {
  canvasId = id;
  localStorage.setItem("designer.canvas", id);
  undoStack = []; redoStack = [];
  selectedId = null; editingNoteId = null; bootFitted = false;
  await loadDoc();
  setView("editor");
}

// ---------- archive ----------
async function renderArchive() {
  await fetchRegistry();
  updateChrome();
  const rows = $("#archive-rows");
  rows.textContent = "";
  const archived = registry.filter((c) => c.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!archived.length) {
    rows.append(el("div", "empty-note", "Nothing archived."));
  }
  for (const c of archived) {
    const row = el("div", "arow");
    const dot = el("span", "cdot"); dot.style.background = c.color;
    row.append(dot);
    row.append(el("span", "cname", c.name));
    row.append(el("span", "meta cmeta", `${c.boards?.length ?? 0} boards · archived ${timeAgo(c.updatedAt)}`));
    const restore = el("button", "rbtn", "Restore");
    restore.addEventListener("click", async () => { await patchCanvas(c.id, { archived: false }); renderArchive(); });
    const del = el("button", "dbtn", "Delete forever");
    del.addEventListener("click", () => deleteForever(c));
    row.append(restore, del);
    rows.append(row);
  }
}

$("#btn-empty-archive").addEventListener("click", async () => {
  const count = registry.filter((c) => c.archived).length;
  if (!count) return;
  if (!confirm(`Permanently delete ${count} archived canvas${count > 1 ? "es" : ""}?`)) return;
  await api("/api/canvas/x/empty-archive", { method: "POST" });
  renderArchive();
});

// ---------- context menu ----------
const ctxMenu = $("#ctxmenu");
function openCtxMenu(x, y, items) {
  ctxMenu.textContent = "";
  for (const it of items) {
    const row = el("div");
    if (it.label === "-") { row.innerHTML = "<span></span>"; row.style.borderTop = "1px solid #3c3c3c"; ctxMenu.append(row); continue; }
    row.className = it.danger ? "danger" : "";
    row.append(el("span", null, it.label));
    if (it.k) row.append(el("span", "k", it.k));
    row.addEventListener("click", () => { closeCtxMenu(); it.run(); });
    ctxMenu.append(row);
  }
  ctxMenu.classList.remove("hidden");
  const r = ctxMenu.getBoundingClientRect();
  ctxMenu.style.left = Math.min(x, innerWidth - r.width - 8) + "px";
  ctxMenu.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
}
function closeCtxMenu() { ctxMenu.classList.add("hidden"); }
window.addEventListener("pointerdown", (e) => { if (!ctxMenu.contains(e.target)) closeCtxMenu(); });
window.addEventListener("scroll", closeCtxMenu, true);

// ---------- command palette ----------
const overlay = $("#palette-overlay");
const paletteInput = $("#palette-input");
const resultsEl = $("#palette-results");
let paletteOpen = false;
let paletteItems = [];
let paletteSel = 0;

function togglePalette(force) {
  paletteOpen = force ?? !paletteOpen;
  overlay.hidden = !paletteOpen;
  if (paletteOpen) {
    paletteInput.value = "";
    paletteSel = 0;
    renderPalette("");
    setTimeout(() => paletteInput.focus());
  }
}

overlay.addEventListener("pointerdown", (e) => { if (e.target === overlay) togglePalette(false); });
document.addEventListener("keydown", (e) => {
  if (!paletteOpen) return;
  if (e.key === "Escape") { e.preventDefault(); togglePalette(false); }
}, true);

paletteInput.addEventListener("input", () => { paletteSel = 0; renderPalette(paletteInput.value); });
paletteInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); paletteSel = Math.min(paletteSel + 1, paletteItems.length - 1); paintPaletteSelection(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); paletteSel = Math.max(paletteSel - 1, 0); paintPaletteSelection(); }
  else if (e.key === "Enter") { e.preventDefault(); runPaletteItem(paletteItems[paletteSel]); }
  else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "r") {
    e.preventDefault();
    const it = paletteItems[paletteSel];
    if (it?.type === "canvas") {
      const name = prompt("Rename canvas:", it.c.name);
      if (name?.trim()) { patchCanvas(it.c.id, { name: name.trim() }).then(() => { togglePalette(false); if (view !== "editor") setView(view); }); }
    }
  } else if (e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p") {
    e.preventDefault();
    const it = paletteItems[paletteSel];
    if (it?.type === "canvas") patchCanvas(it.c.id, { pinned: !it.c.pinned }).then(() => { togglePalette(false); if (view !== "editor") setView(view); });
  } else if (e.key === "Backspace" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    const it = paletteItems[paletteSel];
    if (it?.type === "canvas") {
      if (it.c.archived) deleteForever(it.c).then(() => togglePalette(false));
      else patchCanvas(it.c.id, { archived: true }).then(() => { togglePalette(false); if (view !== "editor") setView(view); });
    }
  }
});

function paletteActions(q) {
  const all = [
    { type: "action", icon: "plus", label: "New canvas", k: "⇧⌘N", run: async () => { const name = prompt("Canvas name:", "Untitled"); if (name) { const c = await createCanvas(name); openCanvas(c.id); } } },
    { type: "action", icon: "archive", label: "Open archive", k: "", run: () => { togglePalette(false); setView("archive"); } },
    { type: "action", icon: "layout-grid", label: "All canvases", k: "", run: () => { togglePalette(false); setView("home"); } },
  ];
  if (!q) return all;
  return all.filter((a) => a.label.toLowerCase().includes(q.toLowerCase()));
}

function renderPalette(q) {
  const canvases = sortedCanvases()
    .filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()))
    .map((c) => ({ type: "canvas", c }));
  paletteItems = [...paletteActions(q), ...canvases];

  resultsEl.textContent = "";
  if (!paletteItems.length) { resultsEl.append(el("div", "pempty", `No matches for “${q}”`)); return; }

  let lastSect = null;
  paletteItems.forEach((it, i) => {
    const sect = it.type === "action" ? "Actions" : "Canvases";
    if (sect !== lastSect) { resultsEl.append(el("div", "psect", sect)); lastSect = sect; }
    const row = el("div", "pres" + (i === paletteSel ? " sel" : ""));
    row.addEventListener("click", () => runPaletteItem(it));
    row.addEventListener("pointerenter", () => { paletteSel = i; paintPaletteSelection(); });
    if (it.type === "canvas") {
      const dot = el("span", "cdot"); dot.style.background = it.c.color;
      const nm = el("span", "pnm");
      nm.textContent = it.c.name;
      if (it.c.pinned) nm.append(el("span", "pstar-inline", "★"));
      row.append(dot, nm, el("span", "pmeta", `${it.c.boards?.length ?? 0} boards · ${timeAgo(it.c.updatedAt)}`));
    } else {
      const icn = el("span", "icn");
      icn.innerHTML = `<i data-lucide="${it.icon}"></i>`;
      row.append(icn, el("span", "pnm", it.label));
      if (it.k) row.append(el("kbd", "hk", it.k));
    }
    resultsEl.append(row);
  });
  icons();
}

function paintPaletteSelection() {
  [...resultsEl.querySelectorAll(".pres")].forEach((r, i) => r.classList.toggle("sel", i === paletteSel));
}

async function runPaletteItem(it) {
  if (!it) return;
  if (it.type === "action") { await it.run(); return; }
  if (it.type === "canvas") { togglePalette(false); openCanvas(it.c.id); }
}

// shift+cmd+N new canvas global
window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "n") {
    e.preventDefault();
    const name = prompt("Canvas name:", "Untitled");
    if (name) createCanvas(name).then(openCanvas);
  }
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "a") {
    e.preventDefault();
    setView("archive");
  }
});

// ---------- wheel forwarding from boards ----------
window.addEventListener("message", (e) => {
  const m = e.data;
  if (!m || m.source !== "designer-board" || m.type !== "wheel") return;
  const board = doc.boards.find((b) => b.file === m.boardFile);
  if (!board) return;
  const sx = (board.x + m.x) * zoom + panX;
  const sy = (board.y + m.y) * zoom + panY;
  wheelZoomPan(sx, sy, m.deltaX, m.deltaY, m.mod);
});

// ---------- SSE ----------
const es = new EventSource("/api/events");
es.onmessage = (ev) => {
  let msg;
  try { msg = JSON.parse(ev.data); } catch { return; }
  if (msg.type === "board" && msg.canvas === canvasId) {
    const board = doc.boards.find((b) => b.file === msg.file);
    if (!board) return;
    const frame = world.querySelector(`.frame[data-id="${board.id}"]`);
    const iframe = frame?.querySelector("iframe");
    if (iframe) iframe.src = `/boards/${encodeURIComponent(msg.file)}?canvas=${canvasId}&v=${Date.now()}`;
  } else if (msg.type === "design" && msg.canvas === canvasId) {
    loadDoc({ keepViewport: true });
  } else if (msg.type === "registry") {
    fetchRegistry().then(() => {
      updateChrome();
      if (view === "home") renderGrid();
      if (view === "archive") renderArchive();
    });
  }
};

// ---------- boot ----------
async function loadDoc(opts = {}) {
  const pz = zoom, px = panX, py = panY;
  if (!canvasId) { doc = { version: 1, boards: [], notes: [] }; renderEditor(); applyTransform(); return; }
  doc = await api(`/api/design?canvas=${canvasId}`);
  if (opts.keepViewport) { zoom = pz; panX = px; panY = py; applyTransform(); }
  renderEditor();
  if (!opts.keepViewport && !bootFitted) { bootFitted = true; fit(); }
}

(async function boot() {
  await fetchRegistry();
  canvasId = pickDefaultCanvas();
  if (canvasId) localStorage.setItem("designer.canvas", canvasId);
  await loadDoc();
  applyTransform();
  icons();
})();
