// Shared mutable application state + tiny helpers.

export const S = {
  registry: [], // canvas metas incl. board summaries
  canvasId: null,
  doc: { version: 1, boards: [], notes: [] },
  view: "editor", // editor | home | archive
  zoom: 1,
  panX: 0,
  panY: 0,
  selectedId: null,
  editingNoteId: null,
  currentTool: "select",
  undoStack: [],
  redoStack: [],
  bootFitted: false,
  renamingId: null,
  dragSrcId: null,
};

export const SESSION = crypto.randomUUID();

export const $ = (s) => document.querySelector(s);

export const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

export const icons = () => window.lucide && lucide.createIcons();

export const timeAgo = (ts) => {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
};
