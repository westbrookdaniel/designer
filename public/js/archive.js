// Archive view: restore, delete forever, empty archive.

import { S, $, el, timeAgo } from "./util.js";
import { fetchRegistry, patchCanvas } from "./data.js";
import { showConfirm } from "./dialog.js";

export async function renderArchive() {
  await fetchRegistry();
  const rows = $("#archive-rows");
  rows.textContent = "";
  const archived = S.registry.filter((c) => c.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!archived.length) rows.append(el("div", "empty-note", "Nothing archived."));

  for (const c of archived) {
    const row = el("div", "arow");
    const dot = el("span", "cdot");
    dot.style.background = c.color;
    row.append(dot);
    row.append(el("span", "cname", c.name));
    row.append(
      el("span", "meta cmeta", `${c.boards?.length ?? 0} boards · archived ${timeAgo(c.updatedAt)}`)
    );
    const restore = el("button", "rbtn", "Restore");
    restore.addEventListener("click", async () => {
      await patchCanvas(c.id, { archived: false });
      renderArchive();
    });
    const del = el("button", "dbtn", "Delete forever");
    del.addEventListener("click", () => deleteForever(c));
    row.append(restore, del);
    rows.append(row);
  }
}

export async function deleteForever(c) {
  const ok = await showConfirm({
    title: `Delete “${c.name}”?`,
    message: "This permanently removes the canvas and all of its boards. This cannot be undone.",
    confirm: "Delete forever",
    danger: true,
  });
  if (!ok) return;
  await fetch(`/api/canvas/${c.id}`, { method: "DELETE" });
  await fetchRegistry();
  if (S.canvasId === c.id) {
    document.dispatchEvent(new CustomEvent("designer:open-canvas", { detail: null }));
  }
  renderArchive();
}

$("#btn-empty-archive").addEventListener("click", async () => {
  const count = S.registry.filter((c) => c.archived).length;
  if (!count) return;
  const ok = await showConfirm({
    title: "Empty archive?",
    message: `Permanently delete ${count} archived canvas${count > 1 ? "es" : ""}? This cannot be undone.`,
    confirm: "Empty archive",
    danger: true,
  });
  if (!ok) return;
  await fetch("/api/archive/empty", { method: "POST" });
  await fetchRegistry();
  renderArchive();
});
