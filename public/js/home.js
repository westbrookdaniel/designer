// My Designs: canvas cards/rows, favourite, sort, layout toggle, archive strip.

import { S, $, el, icons, timeAgo } from "./util.js";
import { api, jsonOpts, sortedCanvases, patchCanvas, createCanvas } from "./data.js";
import { openCtxMenu } from "./ctxmenu.js";
import { openCanvas } from "./router.js";
import { showPrompt, showConfirm } from "./dialog.js";

const SORTS = {
  edited: { label: "Last edited", fn: (a, b) => b.updatedAt - a.updatedAt },
  name: { label: "Name A–Z", fn: (a, b) => a.name.localeCompare(b.name) },
  created: { label: "Date created", fn: (a, b) => b.createdAt - a.createdAt },
};

function sortMode() {
  return localStorage.getItem("designer.sort") || "edited";
}

function layoutMode() {
  return localStorage.getItem("designer.layout") || "grid";
}

function applySort(list) {
  const { fn } = SORTS[sortMode()];
  return [...list].sort(fn);
}

/** Favourites first (by order), then the rest under the chosen sort. */
function displayList() {
  const live = S.registry.filter((c) => !c.archived);
  const favs = live.filter((c) => c.pinned).sort((a, b) => a.order - b.order);
  const rest = applySort(live.filter((c) => !c.pinned));
  return [...favs, ...rest];
}

export async function renderGrid() {
  const grid = $("#canvas-grid");
  grid.textContent = "";
  const list = displayList();
  const archivedCount = S.registry.filter((c) => c.archived).length;
  $("#archive-count").textContent = archivedCount
    ? `${archivedCount} archived · kept until deleted`
    : "nothing archived";

  const mode = layoutMode();
  grid.classList.toggle("list-mode", mode === "list");
  $("#view-grid").classList.toggle("on", mode === "grid");
  $("#view-list").classList.toggle("on", mode === "list");
  $("#btn-sort").firstChild.textContent = SORTS[sortMode()].label + " ";

  for (const c of list) grid.append(mode === "grid" ? canvasCard(c) : canvasRow(c));

  const newTile = el("div", "card newcard" + (mode === "list" ? " list-mode" : ""), "＋ New canvas");
  newTile.addEventListener("click", newCanvasFlow);
  grid.append(newTile);
  icons();
}

async function newCanvasFlow() {
  const name = await showPrompt({ title: "New canvas", placeholder: "Canvas name", confirm: "Create" });
  if (!name) return;
  const c = await createCanvas(name);
  openCanvas(c.id);
}

// ---------- card / row ----------
function commonActions(c) {
  return [
    ...(c.archived ? [] : [{ label: "Rename…", k: "⌘R", run: () => startRename(c.id) }]),
    ...(c.archived ? [] : [{ label: c.pinned ? "Unfavourite" : "Favourite", k: "", run: () => toggleFav(c) }]),
    ...(c.archived ? [] : [{ label: "Duplicate", k: "⌘D", run: () => api(`/api/canvas/${c.id}/duplicate`, { method: "POST" }).then(renderGrid) }]),
    c.archived
      ? { label: "Restore", k: "", run: () => patchCanvas(c.id, { archived: false }).then(renderGrid) }
      : { label: "Archive", k: "⌫", run: () => patchCanvas(c.id, { archived: true }).then(refreshIfOpenSurvives) },
    ...(c.archived ? [{ label: "Delete forever…", danger: true, run: () => deleteForever(c) }] : []),
  ];
}

async function toggleFav(c) {
  await patchCanvas(c.id, { pinned: !c.pinned });
  renderGrid();
}

async function deleteForever(c) {
  const ok = await showConfirm({
    title: `Delete “${c.name}”?`,
    message: "This permanently removes the canvas and all of its boards. This cannot be undone.",
    confirm: "Delete forever",
    danger: true,
  });
  if (!ok) return;
  await fetch(`/api/canvas/${c.id}`, { method: "DELETE" });
  if (S.canvasId === c.id) openCanvas(null);
  renderGrid();
}

/** If an action hid/archived/deleted the open canvas, jump somewhere sane. */
async function refreshIfOpenSurvives() {
  await import("./data.js").then((d) => d.fetchRegistry());
  if (!sortedCanvases().some((c) => c.id === S.canvasId)) {
    openCanvas(null);
    return;
  }
  renderGrid();
}

function starButton(c) {
  const star = el("button", "starbtn" + (c.pinned ? " faved" : ""));
  star.title = c.pinned ? "Unfavourite" : "Favourite";
  star.setAttribute("aria-label", star.title);
  star.innerHTML = '<i data-lucide="star"></i>';
  star.addEventListener("click", async (e) => {
    e.stopPropagation();
    await toggleFav(c);
  });
  return star;
}

function kebabButton(c) {
  const kebab = el("button", "kebabbtn");
  kebab.setAttribute("aria-label", `Actions for ${c.name}`);
  kebab.innerHTML = '<i data-lucide="ellipsis"></i>';
  kebab.addEventListener("click", (e) => {
    e.stopPropagation();
    openCtxMenu(kebab, commonActions(c));
  });
  return kebab;
}

function metaText(c) {
  return `${c.boards?.length ?? 0} boards · ${timeAgo(c.updatedAt)}`;
}

function canvasCard(c) {
  const card = el("div", "card");
  card.draggable = !c.archived;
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
      m.style.cssText =
        `left:${offX + (b.x - minX) * scale}px;top:${offY + (b.y - minY) * scale}px;` +
        `width:${Math.max(b.w * scale, 4)}px;height:${Math.max(b.h * scale, 3)}px;`;
      thumb.append(m);
    }
  }
  card.append(thumb);

  const row = el("div", "cardrow");
  row.append(nameSpan(c));
  row.append(starButton(c));
  row.append(el("span", "cmeta", metaText(c)));
  row.append(kebabButton(c));
  card.append(row);

  card.addEventListener("click", () => {
    if (!c.archived && S.renamingId !== c.id) openCanvas(c.id);
  });

  if (!c.archived) wireDrag(card, c, displayList());
  return card;
}

function canvasRow(c) {
  const row = el("div", "crow");
  if (c.archived) row.classList.add("archived");

  const mini = el("div", "crow-thumb");
  for (const b of (c.boards || []).slice(0, 3)) {
    const m = el("div", "miniboard");
    m.style.cssText = `left:${b.x / 40}px;top:${b.y / 40}px;width:${Math.max(b.w / 40, 4)}px;height:${Math.max(b.h / 40, 3)}px;`;
    mini.append(m);
  }
  row.append(mini);

  row.append(nameSpan(c));
  row.append(starButton(c));
  row.append(el("span", "cmeta", metaText(c)));
  row.append(kebabButton(c));

  row.addEventListener("click", () => {
    if (!c.archived && S.renamingId !== c.id) openCanvas(c.id);
  });

  if (!c.archived) wireDrag(row, c, displayList(), true);
  return row;
}

function nameSpan(c) {
  const name = el("span", "cname");
  if (S.renamingId === c.id) {
    const input = el("input", "rename-input");
    input.value = c.name;
    const commit = async () => {
      S.renamingId = null;
      const v = input.value.trim();
      if (v && v !== c.name) await patchCanvas(c.id, { name: v });
      renderGrid();
    };
    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") input.blur();
      if (e.key === "Escape") {
        S.renamingId = null;
        renderGrid();
      }
    });
    name.append(input);
    setTimeout(() => {
      input.focus();
      input.select();
    });
  } else {
    name.textContent = c.name;
  }
  return name;
}

// ---------- drag reorder ----------
function wireDrag(itemEl, c, currentList, isRow = false) {
  itemEl.addEventListener("dragstart", () => {
    S.dragSrcId = c.id;
    itemEl.classList.add("dragging");
  });
  itemEl.addEventListener("dragend", () => itemEl.classList.remove("dragging"));
  itemEl.addEventListener("dragover", (e) => e.preventDefault());
  itemEl.addEventListener("drop", async (e) => {
    e.preventDefault();
    if (!S.dragSrcId || S.dragSrcId === c.id) return;
    const ids = currentList.map((x) => x.id);
    const from = ids.indexOf(S.dragSrcId), to = ids.indexOf(c.id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    S.dragSrcId = null;
    await Promise.all(ids.map((id, i) => fetch(`/api/canvas/${id}`, jsonOpts("PATCH", { order: i }))));
    renderGrid();
  });
}

function startRename(id) {
  S.renamingId = id;
  renderGrid();
}

// ---------- topbar controls ----------
$("#btn-new-canvas").addEventListener("click", newCanvasFlow);

$("#btn-sort").addEventListener("click", (e) => {
  const btn = e.currentTarget;
  const mode = sortMode();
  openCtxMenu(btn, Object.entries(SORTS).map(([key, s]) => ({
    label: s.label,
    checked: key === mode,
    run: () => {
      localStorage.setItem("designer.sort", key);
      renderGrid();
    },
  })));
});

$("#view-grid").addEventListener("click", () => setLayout("grid"));
$("#view-list").addEventListener("click", () => setLayout("list"));

function setLayout(mode) {
  localStorage.setItem("designer.layout", mode);
  renderGrid();
}
