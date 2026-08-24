// ⌘K command palette: canvas search + actions.

import { S, $, el, icons, timeAgo } from "./util.js";
import { showPrompt, showConfirm } from "./dialog.js";
import { fetchRegistry, sortedCanvases, patchCanvas, createCanvas, pickDefaultCanvas } from "./data.js";
import { openCanvas } from "./router.js";
import { setView } from "./router.js";

const overlay = $("#palette-overlay");
const paletteInput = $("#palette-input");
const resultsEl = $("#palette-results");

let paletteOpen = false;
let paletteItems = [];
let paletteSel = 0;

export function togglePalette(force) {
  paletteOpen = force ?? !paletteOpen;
  overlay.hidden = !paletteOpen;
  if (paletteOpen) {
    paletteInput.value = "";
    paletteSel = 0;
    renderPalette("");
    setTimeout(() => paletteInput.focus());
  }
}

export function isPaletteOpen() {
  return paletteOpen;
}

overlay.addEventListener("pointerdown", (e) => {
  if (e.target === overlay) togglePalette(false);
});

document.addEventListener(
  "keydown",
  (e) => {
    if (!paletteOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      togglePalette(false);
    }
  },
  true
);

paletteInput.addEventListener("input", () => {
  paletteSel = 0;
  renderPalette(paletteInput.value);
});

paletteInput.addEventListener("keydown", async (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    paletteSel = Math.min(paletteSel + 1, paletteItems.length - 1);
    paintPaletteSelection();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    paletteSel = Math.max(paletteSel - 1, 0);
    paintPaletteSelection();
  } else if (e.key === "Enter") {
    e.preventDefault();
    runPaletteItem(paletteItems[paletteSel]);
  } else if (mod && e.key.toLowerCase() === "r") {
    e.preventDefault();
    const it = paletteItems[paletteSel];
    if (it?.type === "canvas") {
      const name = prompt("Rename canvas:", it.c.name);
      if (name?.trim()) {
        await patchCanvas(it.c.id, { name: name.trim() });
        refreshAfterMutation();
      }
    }
  } else if (e.shiftKey && mod && e.key.toLowerCase() === "p") {
    e.preventDefault();
    const it = paletteItems[paletteSel];
    if (it?.type === "canvas") {
      await patchCanvas(it.c.id, { pinned: !it.c.pinned });
      refreshAfterMutation();
    }
  } else if (e.key === "Backspace" && mod) {
    e.preventDefault();
    const it = paletteItems[paletteSel];
    if (it?.type !== "canvas") return;
    if (it.c.archived) {
      if (confirm(`Delete "${it.c.name}" forever? This cannot be undone.`)) {
        await fetch(`/api/canvas/${it.c.id}`, { method: "DELETE" });
        refreshAfterMutation();
      }
    } else {
      await patchCanvas(it.c.id, { archived: true });
      refreshAfterMutation();
    }
  }
});

async function refreshAfterMutation() {
  await fetchRegistry();
  // if the mutation hit the open canvas (archive/delete) fall back to a default
  if (!S.canvasId || !sortedCanvases().some((c) => c.id === S.canvasId)) {
    togglePalette(false);
    openCanvas(pickDefaultCanvas());
    return;
  }
  togglePalette(false);
  if (S.view !== "editor") setView(S.view);
}

function paletteActions(q) {
  const all = [
    {
      type: "action",
      icon: "plus",
      label: "New canvas",
      k: "⇧⌘N",
      run: async () => {
        const name = await showPrompt({ title: "New canvas", placeholder: "Canvas name", confirm: "Create" });
        if (!name) return;
        openCanvas((await createCanvas(name)).id);
      },
    },
    {
      type: "action",
      icon: "archive",
      label: "Open archive",
      k: "",
      run: () => {
        togglePalette(false);
        setView("archive");
      },
    },
    {
      type: "action",
      icon: "layout-grid",
      label: "All canvases",
      k: "",
      run: () => {
        togglePalette(false);
        setView("home");
      },
    },
  ];
  if (!q) return all;
  return all.filter((a) => a.label.toLowerCase().includes(q.toLowerCase()));
}

function buildPalette(q) {
  const canvases = sortedCanvases()
    .filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()))
    .map((c) => ({ type: "canvas", c }));
  paletteItems = [...paletteActions(q), ...canvases];
}

function renderPalette(q) {
  buildPalette(q);
  resultsEl.textContent = "";
  if (!paletteItems.length) {
    resultsEl.append(el("div", "pempty", `No matches for “${q}”`));
    return;
  }

  let lastSect = null;
  paletteItems.forEach((it, i) => {
    const sect = it.type === "action" ? "Actions" : "Canvases";
    if (sect !== lastSect) {
      resultsEl.append(el("div", "psect", sect));
      lastSect = sect;
    }
    const row = el("div", "pres" + (i === paletteSel ? " sel" : ""));
    row.addEventListener("click", () => runPaletteItem(it));
    row.addEventListener("pointerenter", () => {
      paletteSel = i;
      paintPaletteSelection();
    });

    if (it.type === "canvas") {
      const dot = el("span", "cdot");
      dot.style.background = it.c.color;
      const nm = el("span", "pnm");
      nm.textContent = it.c.name;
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
  if (it.type === "action") {
    await it.run();
    return;
  }
  togglePalette(false);
  openCanvas(it.c.id);
}

async function archiveFromPalette(c) {
  await patchCanvas(c.id, { archived: true });
  await fetchRegistry();
  if (!sortedCanvases().some((x) => x.id === S.canvasId)) {
    togglePalette(false);
    openCanvas(null);
    return;
  }
  togglePalette(false);
}
