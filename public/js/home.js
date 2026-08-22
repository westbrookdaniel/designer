// My Designs home grid: canvas cards, pin/rename/reorder/archive.

import { S, $, el, icons, timeAgo } from "./util.js";
import { api, jsonOpts, sortedCanvases, patchCanvas, createCanvas } from "./data.js";
import { openCtxMenu } from "./ctxmenu.js";

$("#btn-new-canvas").addEventListener("click", async () => {
  const name = prompt("Canvas name:", "Untitled");
  if (name) await createAndRefresh(name);
});

export async function renderGrid() {
  const grid = $("#canvas-grid");
  grid.textContent = "";
  const list = sortedCanvases();
  const archivedCount = S.registry.filter((c) => c.archived).length;
  $("#archive-count").textContent = archivedCount
    ? `${archivedCount} archived · kept until deleted`
    : "nothing archived";

  for (const c of list) grid.append(canvasCard(c));

  const newCard = el("div", "card newcard", "＋ New canvas");
  newCard.addEventListener("click", async () => {
    const name = prompt("Canvas name:", "Untitled");
    if (!name) return;
    await createAndRefresh(name);
  });
  grid.append(newCard);
  icons();
}

async function createAndRefresh(name) {
  await createCanvas(name);
  renderGrid();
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
      m.style.cssText =
        `left:${offX + (b.x - minX) * scale}px;top:${offY + (b.y - minY) * scale}px;` +
        `width:${Math.max(b.w * scale, 4)}px;height:${Math.max(b.h * scale, 3)}px;`;
      thumb.append(m);
    }
  }
  card.append(thumb);

  const row = el("div", "cardrow");
  const dot = el("span", "cdot");
  dot.style.background = c.archived ? "#555" : c.color;
  row.append(dot);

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
    if (c.pinned) name.append(el("span", "pstar-inline", "★"));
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
      {
        label: "Rename…",
        k: "⌘R",
        run: () => {
          S.renamingId = c.id;
          renderGrid();
        },
      },
      ...(c.archived
        ? []
        : [
            {
              label: c.pinned ? "Unpin ★" : "Pin to top",
              k: "⇧⌘P",
              run: async () => {
                await patchCanvas(c.id, { pinned: !c.pinned });
                renderGrid();
              },
            },
            {
              label: "Duplicate",
              k: "⌘D",
              run: async () => {
                await api(`/api/canvas/${c.id}/duplicate`, { method: "POST" });
                renderGrid();
              },
            },
          ]),
      c.archived
        ? {
            label: "Restore",
            k: "",
            run: async () => {
              await patchCanvas(c.id, { archived: false });
              renderGrid();
            },
          }
        : {
            label: "Archive",
            k: "⌫",
            run: async () => {
              await patchCanvas(c.id, { archived: true });
              renderGrid();
            },
          },
      ...(c.archived ? [{ label: "Delete forever…", danger: true, run: () => deleteForever(c) }] : []),
    ]);
  });
  row.append(kebab);

  card.append(row);

  card.addEventListener("click", () => {
    if (!c.archived && S.renamingId !== c.id) openCanvas(c.id);
  });

  // drag to reorder (non-archived only)
  if (!c.archived) {
    card.addEventListener("dragstart", () => {
      S.dragSrcId = c.id;
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));
    card.addEventListener("dragover", (e) => e.preventDefault());
    card.addEventListener("drop", async (e) => {
      e.preventDefault();
      if (!S.dragSrcId || S.dragSrcId === c.id) return;
      const ids = list.map((x) => x.id);
      const from = ids.indexOf(S.dragSrcId), to = ids.indexOf(c.id);
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      S.dragSrcId = null;
      // persist new order: index = order
      await Promise.all(ids.map((id, i) => fetch(`/api/canvas/${id}`, jsonOpts("PATCH", { order: i }))));
      renderGrid();
    });
  }
  return card;
}

/** Open a canvas in the editor (dispatched via router). */
export function openCanvas(id) {
  document.dispatchEvent(new CustomEvent("designer:open-canvas", { detail: id }));
}
