// Accessible anchored menu: aligns to the trigger, keyboard navigable
// (↑↓ to move, Enter to select, Esc to close), reused everywhere.

import { $, el } from "./util.js";

let openMenuEl = null;
let activeItems = [];
let activeIndex = -1;
let restoreFocusTo = null;
const onClosed = new Set();

export function closeCtxMenu() {
  close();
}

function close() {
  if (!openMenuEl) return;
  openMenuEl.remove();
  openMenuEl = null;
  activeItems = [];
  activeIndex = -1;
  document.removeEventListener("keydown", onKey, true);
  document.removeEventListener("pointerdown", onOutside, true);
  const fns = [...onClosed];
  onClosed.clear();
  fns.forEach((f) => f());
  if (restoreFocusTo?.isConnected) restoreFocusTo.focus();
  restoreFocusTo = null;
}

function onOutside(e) {
  if (openMenuEl && !openMenuEl.contains(e.target)) close();
}

function paintSelection() {
  [...openMenuEl.querySelectorAll(".menu-item")].forEach((r, i) =>
    r.classList.toggle("sel", i === activeIndex)
  );
}

function move(delta) {
  if (!activeItems.length) return;
  activeIndex = (activeIndex + delta + activeItems.length) % activeItems.length;
  paintSelection();
  openMenuEl.querySelectorAll(".menu-item")[activeIndex]?.scrollIntoView({ block: "nearest" });
}

function runActive() {
  const it = activeItems[activeIndex];
  close();
  it?.run();
}

function onKey(e) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    close();
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    move(1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    move(-1);
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    runActive();
  } else if (e.key === "Home") {
    e.preventDefault();
    activeIndex = 0;
    paintSelection();
  } else if (e.key === "End") {
    e.preventDefault();
    activeIndex = activeItems.length - 1;
    paintSelection();
  }
}

/**
 * Open a menu anchored to `anchor` (an element).
 * items: { label, k?, danger?, disabled?, checked?, run } | "-" (separator)
 * Returns nothing; closes on outside click / Esc / selection.
 */
export function openMenu(anchor, items, { onClose } = {}) {
  close();
  if (onClose) onClosed.add(onClose);
  restoreFocusTo = anchor;

  const menu = el("div", "menu");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-orientation", "vertical");

  for (const it of items) {
    if (it === "-") {
      const sep = el("div", "menu-sep");
      sep.setAttribute("role", "separator");
      menu.append(sep);
      continue;
    }
    const row = el("div", "menu-item" + (it.danger ? " danger" : "") + (it.disabled ? " disabled" : ""));
    row.setAttribute("role", "menuitem");
    row.tabIndex = -1;

    const labelWrap = el("span", "menu-label");
    labelWrap.textContent = it.label;
    if (it.checked) labelWrap.append(el("span", "menu-check", "✓"));
    row.append(labelWrap);

    if (it.k) row.append(el("span", "k", it.k));

    row.addEventListener("click", () => {
      if (it.disabled) return;
      close();
      it.run();
    });
    row.addEventListener("pointerenter", () => {
      const idx = [...menu.querySelectorAll(".menu-item")].indexOf(row);
      activeIndex = idx;
      paintSelection();
    });
    menu.append(row);
  }

  document.body.append(menu);
  openMenuEl = menu;
  activeItems = items.filter((i) => i !== "-");

  // position: aligned under the anchor's left/bottom edge, flipped/clamped to fit
  const r = anchor.getBoundingClientRect();
  const mr = menu.getBoundingClientRect();
  let top = r.bottom + 6;
  let left = r.left;
  if (top + mr.height > innerHeight - 8 && r.top - mr.height - 6 > 8) top = r.top - mr.height - 6;
  left = Math.min(Math.max(8, left), innerWidth - mr.width - 8);
  menu.style.top = top + "px";
  menu.style.left = left + "px";

  activeIndex = Math.max(
    0,
    activeItems.findIndex((i) => i.checked)
  );
  paintSelection();

  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onOutside, true);
}
