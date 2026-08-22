// Reusable context menu.

import { $, el } from "./util.js";

const ctxMenu = $("#ctxmenu");

export function openCtxMenu(x, y, items) {
  ctxMenu.textContent = "";
  for (const it of items) {
    const row = el("div");
    row.className = it.danger ? "danger" : "";
    row.append(el("span", null, it.label));
    if (it.k) row.append(el("span", "k", it.k));
    row.addEventListener("click", () => {
      closeCtxMenu();
      it.run();
    });
    ctxMenu.append(row);
  }
  ctxMenu.classList.remove("hidden");
  const r = ctxMenu.getBoundingClientRect();
  ctxMenu.style.left = Math.min(x, innerWidth - r.width - 8) + "px";
  ctxMenu.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
}

export function closeCtxMenu() {
  ctxMenu.classList.add("hidden");
}

window.addEventListener("pointerdown", (e) => {
  if (!ctxMenu.contains(e.target)) closeCtxMenu();
});
window.addEventListener("scroll", closeCtxMenu, true);
