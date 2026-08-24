import { ApiError, applyLayoutOperations, fetchLayout, fetchHistory, persistHistory, saveBoardHtml, saveLayout, upsertBoard } from "./lib/api";
import { downloadHtml, downloadPng } from "./lib/export";
import { onServerEvent, type ServerEvent } from "./lib/sse";
import type { Board, LayoutDoc, LayoutOperation, HistoryEntry, Note } from "./lib/types";
import {
  elementAtPath,
  elementPath,
  friendlyName,
  hasEditableText,
  isInspectableElement,
  pathKey,
  readStyleSnapshot,
  readTextContent,
  setInlineStyle,
  type ElementStyleSnapshot,
} from "./lib/element-style";

export interface ElementNode {
  path: number[];
  key: string;
  name: string;
  tag: string;
  depth: number;
  expandable: boolean;
  expanded: boolean;
}

export interface LayerItem {
  id: string;
  kind: "board" | "note";
  name: string;
  color: string;
  expandable: boolean;
  expanded: boolean;
  elements: ElementNode[];
}

export interface ElementSelection {
  boardId: string;
  path: number[];
  key: string;
  tagName: string;
  name: string;
  text: string;
  editableText: boolean;
  styles: ElementStyleSnapshot;
}

export interface EngineSnapshot {
  zoom: number;
  selectedId: string | null;
  canUndo: boolean;
  canRedo: boolean;
  layers: LayerItem[];
  elementSelection: ElementSelection | null;
  saveState: "saved" | "saving" | "error";
  saveError: string | null;
}

export interface EngineOptions {
  designId: string;
  onSnapshot: (snapshot: EngineSnapshot) => void;
  onPersisted?: () => void;
}

interface WheelMessage {
  source: "designer-board";
  type: "wheel";
  boardFile: string;
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
  mod: boolean;
}

type PendingMutation =
  | { kind: "operations"; operations: LayoutOperation[] }
  | { kind: "replace"; design: LayoutDoc; revision?: string };

type Clipboard =
  | { kind: "element"; html: string }
  | { kind: "note"; note: Note }
  | { kind: "board"; board: Board; html: string };

const HISTORY_LIMIT = 100;

const NOTE_COLORS = ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"];

const EDITOR_STYLE = `
[data-designer-selected] { outline: 2px solid #4a9eff !important; outline-offset: 1px !important; }
[data-designer-hover]:not([data-designer-selected]) { outline: 1.5px dashed rgba(74,158,255,.7) !important; outline-offset: 1px !important; }
[data-designer-dragging] { pointer-events: none !important; }
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDomElement(value: EventTarget | null): value is Element {
  return isRecord(value) && "tagName" in value && "getAttribute" in value && "closest" in value;
}

function isWheelMessage(value: unknown): value is WheelMessage {
  if (!isRecord(value)) return false;
  const message = value;
  return (
    message.source === "designer-board" &&
    message.type === "wheel" &&
    typeof message.boardFile === "string" &&
    typeof message.x === "number" &&
    typeof message.y === "number" &&
    typeof message.deltaX === "number" &&
    typeof message.deltaY === "number" &&
    typeof message.mod === "boolean"
  );
}

function cloneDoc(doc: LayoutDoc): string {
  return JSON.stringify(doc);
}

function emptyDoc(): LayoutDoc {
  return { version: 1, boards: [], notes: [] };
}

function parseDoc(serialized: string): LayoutDoc {
  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    return emptyDoc();
  }
  if (!isRecord(value) || !Array.isArray(value.boards) || !Array.isArray(value.notes)) return emptyDoc();

  const boards: Board[] = value.boards.flatMap((item): Board[] => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string" || typeof item.file !== "string") return [];
    if (typeof item.x !== "number" || typeof item.y !== "number" || typeof item.w !== "number" || typeof item.h !== "number") return [];
    return [{ id: item.id, name: item.name, file: item.file, x: item.x, y: item.y, w: item.w, h: item.h }];
  });
  const notes: Note[] = value.notes.flatMap((item): Note[] => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.x !== "number" || typeof item.y !== "number" || typeof item.text !== "string") return [];
    const note: Note = { id: item.id, x: item.x, y: item.y, text: item.text };
    if (typeof item.w === "number") note.w = item.w;
    if (typeof item.color === "string") note.color = item.color;
    return [note];
  });
  return { version: 1, boards, notes };
}

const uid = (prefix: string): string => `${prefix}_${Math.random().toString(36).slice(2, 8)}`;

/** Strip editor-only markers so what lands on disk is just the design. */
function serializeBoardDocument(doc: Document): string {
  const root = new DOMParser().parseFromString(doc.documentElement.outerHTML, "text/html").documentElement;
  root.querySelectorAll("[data-designer-selected], [data-designer-hover], [data-designer-dragging]").forEach((node) => {
    node.removeAttribute("data-designer-selected");
    node.removeAttribute("data-designer-hover");
    node.removeAttribute("data-designer-dragging");
  });
  root.querySelectorAll("style[data-designer-editor], script[data-designer]").forEach((node) => node.remove());
  return `<!doctype html>\n${root.outerHTML}`;
}

export class DesignEngine {
  private readonly designId: string;
  private readonly onSnapshot: (snapshot: EngineSnapshot) => void;
  private readonly onPersisted: () => void;
  private readonly abort = new AbortController();
  private readonly unsubscribeEvents: () => void;
  private readonly world: HTMLDivElement;
  private readonly viewport: HTMLDivElement;
  private doc: LayoutDoc = emptyDoc();
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private selectedId: string | null = null;
  private selection: { boardId: string; path: number[] } | null = null;
  private readonly expandedBoards = new Set<string>();
  private readonly expandedElements = new Set<string>();
  private clipboard: Clipboard | null = null;
  private editingNoteId: string | null = null;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private bootFitted = false;
  private revision = "";
  private pendingMutations: PendingMutation[] = [];
  private saveInFlight = false;
  private mutationGeneration = 0;
  private loadGeneration = 0;
  private saveState: EngineSnapshot["saveState"] = "saved";
  private saveError: string | null = null;
  private boardSaveQueue: Promise<void> = Promise.resolve();
  private boardSaveGeneration = 0;
  private spaceDown = false;
  private lastTextEditKey = "";
  private lastTextEditAt = 0;
  private historyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(viewport: HTMLDivElement, options: EngineOptions) {
    this.viewport = viewport;
    this.designId = options.designId;
    this.onSnapshot = options.onSnapshot;
    this.onPersisted = options.onPersisted ?? (() => {});
    this.world = document.createElement("div");
    this.world.className = "designer-world";
    this.viewport.append(this.world);
    this.bindEvents();
    this.unsubscribeEvents = onServerEvent((event) => this.handleServerEvent(event));
    this.emitSnapshot();
  }

  async load(options: { keepViewport?: boolean; resetHistory?: boolean; skipIfUnchanged?: boolean } = {}): Promise<void> {
    const generation = ++this.loadGeneration;
    const previousZoom = this.zoom;
    const previousPanX = this.panX;
    const previousPanY = this.panY;
    const fresh = await fetchLayout(this.designId);
    if (generation !== this.loadGeneration || this.saveInFlight || this.pendingMutations.length) return;
    if (options.skipIfUnchanged && cloneDoc(fresh.design) === cloneDoc(this.doc)) {
      this.revision = fresh.revision;
      return;
    }
    this.doc = fresh.design;
    this.revision = fresh.revision;
    this.pendingMutations.length = 0;
    this.saveState = "saved";
    this.saveError = null;
    if (options.resetHistory) this.resetHistory();
    this.clearElementSelection();
    this.selectedId = null;
    this.editingNoteId = null;
    if (options.keepViewport) {
      this.zoom = previousZoom;
      this.panX = previousPanX;
      this.panY = previousPanY;
    }
    this.render();
    if (!options.keepViewport && !this.bootFitted) {
      this.bootFitted = true;
      this.fit();
      void this.restoreHistory();
    }
  }

  destroy(): void {
    if (this.historyTimer) clearTimeout(this.historyTimer);
    this.unsubscribeEvents();
    this.abort.abort();
    this.world.remove();
  }

  getSnapshot(): EngineSnapshot {
    return {
      zoom: this.zoom,
      selectedId: this.selectedId,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      elementSelection: this.getElementSelection(),
      layers: this.buildLayers(),
      saveState: this.saveState,
      saveError: this.saveError,
    };
  }

  // ---- notes ----

  addNote(): void {
    const point = this.screenToWorld(this.viewport.clientWidth / 2, this.viewport.clientHeight / 2);
    this.insertNote(point.x - 120, point.y - 60, "", true);
  }

  private insertNote(x: number, y: number, text: string, startEditing: boolean, color?: string): Note {
    this.pushUndoDoc();
    const note: Note = {
      id: uid("note"),
      x,
      y,
      w: 240,
      text,
      color: color || NOTE_COLORS[this.doc.notes.length % NOTE_COLORS.length],
    };
    this.doc.notes.push(note);
    this.clearElementSelection();
    this.selectedId = note.id;
    this.editingNoteId = startEditing ? note.id : null;
    this.render();
    this.queueOperation({ type: "add-note", note });
    return note;
  }

  // ---- history ----

  undo(): void {
    const entry = this.undoStack.pop();
    if (!entry) return;
    if (entry.kind === "doc") {
      this.redoStack.push({ kind: "doc", doc: cloneDoc(this.doc) });
      this.doc = parseDoc(entry.doc);
      this.clearElementSelection();
      this.selectedId = null;
      this.editingNoteId = null;
      this.render();
      this.queueReplacement();
      this.schedulePersistHistory();
      return;
    }
    const current = this.currentBoardHtml(entry.boardId);
    if (current !== null) this.redoStack.push({ kind: "board", boardId: entry.boardId, file: entry.file, html: current });
    this.schedulePersistHistory();
    void this.restoreBoardHtml(entry);
  }

  redo(): void {
    const entry = this.redoStack.pop();
    if (!entry) return;
    if (entry.kind === "doc") {
      this.undoStack.push({ kind: "doc", doc: cloneDoc(this.doc) });
      this.doc = parseDoc(entry.doc);
      this.clearElementSelection();
      this.selectedId = null;
      this.editingNoteId = null;
      this.render();
      this.queueReplacement();
      this.schedulePersistHistory();
      return;
    }
    const current = this.currentBoardHtml(entry.boardId);
    if (current !== null) this.undoStack.push({ kind: "board", boardId: entry.boardId, file: entry.file, html: current });
    this.schedulePersistHistory();
    void this.restoreBoardHtml(entry);
  }

  private async restoreBoardHtml(entry: Extract<HistoryEntry, { kind: "board" }>): Promise<void> {
    this.saveState = "saving";
    this.saveError = null;
    this.emitSnapshot();
    try {
      await saveBoardHtml(this.designId, entry.file, entry.html);
      this.reloadBoardFrame(entry.file);
      this.saveState = "saved";
      this.onPersisted();
    } catch (error) {
      this.saveState = "error";
      this.saveError = error instanceof Error ? error.message : "Could not restore board";
    }
    this.emitSnapshot();
  }

  // ---- deletion ----

  deleteSelected(): void {
    const element = this.resolveSelectedElement();
    if (element && this.selection) {
      const boardId = this.selection.boardId;
      const parent = element.parentElement;
      if (!parent) return;
      this.pushUndoBoard(boardId);
      element.remove();
      this.clearElementSelection();
      this.updateSelectionClasses();
      this.queueBoardSave(boardId);
      this.emitSnapshot();
      return;
    }
    if (!this.selectedId) return;
    const hasSelection = this.doc.boards.some((board) => board.id === this.selectedId) || this.doc.notes.some((note) => note.id === this.selectedId);
    if (!hasSelection) return;
    this.pushUndoDoc();
    const id = this.selectedId;
    this.doc.boards = this.doc.boards.filter((board) => board.id !== id);
    this.doc.notes = this.doc.notes.filter((note) => note.id !== id);
    this.selectedId = null;
    this.queueOperation({ type: "delete", id });
    this.render();
  }

  // ---- clipboard ----

  copySelection(): void {
    const element = this.resolveSelectedElement();
    if (element) {
      const clone = element.cloneNode(true) as Element;
      clone.removeAttribute("data-designer-selected");
      clone.removeAttribute("data-designer-hover");
      clone.querySelectorAll("[data-designer-selected], [data-designer-hover]").forEach((node) => {
        node.removeAttribute("data-designer-selected");
        node.removeAttribute("data-designer-hover");
      });
      this.clipboard = { kind: "element", html: clone.outerHTML };
      this.emitSnapshot();
      return;
    }
    if (!this.selectedId) return;
    const note = this.doc.notes.find((item) => item.id === this.selectedId);
    if (note) {
      this.clipboard = { kind: "note", note: { ...note } };
      this.emitSnapshot();
      return;
    }
    const board = this.doc.boards.find((item) => item.id === this.selectedId);
    if (!board) return;
    const html = this.currentBoardHtml(board.id);
    if (html === null) return;
    this.clipboard = { kind: "board", board: { ...board }, html };
    this.emitSnapshot();
  }

  cutSelection(): void {
    this.copySelection();
    if (this.clipboard) this.deleteSelected();
  }

  async pasteClipboard(): Promise<void> {
    const clip = this.clipboard;
    if (!clip) return;
    if (clip.kind === "note") {
      this.insertNote(clip.note.x + 24, clip.note.y + 24, clip.note.text, false, clip.note.color);
      return;
    }
    if (clip.kind === "element") {
      this.pasteElement(clip.html);
      return;
    }
    await this.pasteBoard(clip);
  }

  private pasteElement(html: string): void {
    const boardId = this.selection?.boardId ?? this.selectedId;
    if (!boardId) return;
    const body = this.bodyFor(boardId);
    if (!body) return;
    const template = body.ownerDocument.createElement("template");
    template.innerHTML = html;
    const node = template.content.firstElementChild;
    if (!node) return;

    this.pushUndoBoard(boardId);
    const anchor = this.resolveSelectedElement();
    if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(node, anchor.nextSibling);
    else body.append(node);

    const path = elementPath(node, body);
    this.selection = path ? { boardId, path } : null;
    this.selectedId = boardId;
    this.expandedBoards.add(boardId);
    this.updateSelectionClasses();
    this.queueBoardSave(boardId);
    this.emitSnapshot();
  }

  private async pasteBoard(clip: Extract<Clipboard, { kind: "board" }>): Promise<void> {
    this.saveState = "saving";
    this.emitSnapshot();
    try {
      const created = await upsertBoard(this.designId, this.uniqueBoardName(clip.board.name), clip.board.w, clip.board.h);
      await saveBoardHtml(this.designId, created.file, clip.html);
      await this.waitForIdle();
      await this.load({ keepViewport: true });
      const board = this.doc.boards.find((item) => item.file === created.file);
      if (board) {
        this.pushUndoDoc();
        board.x = clip.board.x + 48;
        board.y = clip.board.y + 48;
        this.selectedId = board.id;
        this.render();
        this.queueOperation({ type: "move", id: board.id, x: board.x, y: board.y });
      }
    } catch (error) {
      this.saveState = "error";
      this.saveError = error instanceof Error ? error.message : "Could not paste frame";
      this.emitSnapshot();
    }
  }

  /** upsertBoard matches on name, so a copy needs a name no board holds yet. */
  private uniqueBoardName(base: string): string {
    const taken = new Set(this.doc.boards.map((board) => board.name));
    let name = `${base} copy`;
    for (let n = 2; taken.has(name); n++) name = `${base} copy ${n}`;
    return name;
  }

  private async waitForIdle(): Promise<void> {
    for (let i = 0; i < 80 && (this.saveInFlight || this.pendingMutations.length); i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  // ---- viewport ----

  zoomIn(): void {
    this.zoomAt(this.viewport.clientWidth / 2, this.viewport.clientHeight / 2, 1.25);
  }

  zoomOut(): void {
    this.zoomAt(this.viewport.clientWidth / 2, this.viewport.clientHeight / 2, 0.8);
  }

  fit(): void {
    const items = [
      ...this.doc.boards,
      ...this.doc.notes.map((note) => ({ x: note.x, y: note.y, w: note.w || 240, h: 140 })),
    ];
    if (!items.length) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of items) {
      minX = Math.min(minX, item.x);
      minY = Math.min(minY, item.y);
      maxX = Math.max(maxX, item.x + item.w);
      maxY = Math.max(maxY, item.y + item.h);
    }
    const pad = 80;
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    this.zoom = Math.min((this.viewport.clientWidth - pad * 2) / width, (this.viewport.clientHeight - pad * 2) / height, 1.5);
    this.panX = (this.viewport.clientWidth - width * this.zoom) / 2 - minX * this.zoom;
    this.panY = (this.viewport.clientHeight - height * this.zoom) / 2 - minY * this.zoom;
    this.applyTransform();
    this.emitSnapshot();
  }

  centerOn(id: string): void {
    const item = this.findItem(id);
    if (!item) return;
    this.panX = this.viewport.clientWidth / 2 - (item.x + item.w / 2) * this.zoom;
    this.panY = this.viewport.clientHeight / 2 - (item.y + item.h / 2) * this.zoom;
    this.applyTransform();
    this.emitSnapshot();
  }

  // ---- selection ----

  select(id: string | null): void {
    this.clearElementSelection();
    this.selectedId = id;
    if (id && this.doc.boards.some((board) => board.id === id)) this.expandedBoards.add(id);
    this.updateSelectionClasses();
    this.emitSnapshot();
  }

  selectElementByPath(boardId: string, path: number[]): void {
    const body = this.bodyFor(boardId);
    if (!body) return;
    const element = elementAtPath(body, path);
    if (!element || !isInspectableElement(element)) return;
    this.selection = { boardId, path };
    this.selectedId = boardId;
    this.expandedBoards.add(boardId);
    this.updateSelectionClasses();
    this.emitSnapshot();
  }

  toggleBoardExpanded(boardId: string): void {
    if (this.expandedBoards.has(boardId)) this.expandedBoards.delete(boardId);
    else this.expandedBoards.add(boardId);
    this.emitSnapshot();
  }

  toggleElementExpanded(boardId: string, key: string): void {
    const composite = `${boardId}|${key}`;
    if (this.expandedElements.has(composite)) this.expandedElements.delete(composite);
    else this.expandedElements.add(composite);
    this.emitSnapshot();
  }

  /** Write one CSS declaration onto the selected element and persist the board. */
  setElementStyle(property: string, value: string | null): void {
    const element = this.resolveSelectedElement();
    if (!element || !this.selection) return;
    this.pushUndoBoard(this.selection.boardId);
    setInlineStyle(element, property, value);
    this.queueBoardSave(this.selection.boardId);
    this.emitSnapshot();
  }

  /** Replace the text of a leaf element. Elements with children are excluded. */
  setElementText(text: string): void {
    const element = this.resolveSelectedElement();
    if (!element || !this.selection || !hasEditableText(element)) return;
    if ((element.textContent ?? "") === text) return;
    // Typing arrives as a stream of commits; one undo step per burst, not per keystroke.
    const key = `${this.selection.boardId}|${pathKey(this.selection.path)}`;
    const now = Date.now();
    if (key !== this.lastTextEditKey || now - this.lastTextEditAt > 1500) this.pushUndoBoard(this.selection.boardId);
    this.lastTextEditKey = key;
    this.lastTextEditAt = now;
    element.textContent = text;
    this.queueBoardSave(this.selection.boardId);
    this.emitSnapshot();
  }

  private getElementSelection(): ElementSelection | null {
    const element = this.resolveSelectedElement();
    if (!element || !this.selection) return null;
    return {
      boardId: this.selection.boardId,
      path: this.selection.path,
      key: pathKey(this.selection.path),
      tagName: element.tagName.toLowerCase(),
      name: friendlyName(element),
      text: readTextContent(element),
      editableText: hasEditableText(element),
      styles: readStyleSnapshot(element),
    };
  }

  private clearElementSelection(): void {
    this.selection = null;
    for (const board of this.doc.boards) {
      const body = this.bodyFor(board.id);
      body?.ownerDocument.querySelectorAll("[data-designer-selected]").forEach((node) => node.removeAttribute("data-designer-selected"));
    }
  }

  private resolveSelectedElement(): Element | null {
    if (!this.selection) return null;
    const body = this.bodyFor(this.selection.boardId);
    if (!body) return null;
    const element = elementAtPath(body, this.selection.path);
    return element && isInspectableElement(element) ? element : null;
  }

  private frameFor(boardId: string): HTMLIFrameElement | null {
    const frame = this.world.querySelector<HTMLElement>(`.designer-frame[data-id="${CSS.escape(boardId)}"]`);
    return frame?.querySelector<HTMLIFrameElement>("iframe") ?? null;
  }

  private bodyFor(boardId: string): Element | null {
    return this.frameFor(boardId)?.contentDocument?.body ?? null;
  }

  private buildLayers(): LayerItem[] {
    const boards: LayerItem[] = this.doc.boards.map((board) => {
      const expanded = this.expandedBoards.has(board.id);
      return {
        id: board.id,
        kind: "board" as const,
        name: board.name,
        color: "#e8a33d",
        expandable: true,
        expanded,
        elements: expanded ? this.buildElementNodes(board.id) : [],
      };
    });
    const notes: LayerItem[] = this.doc.notes.map((note) => ({
      id: note.id,
      kind: "note" as const,
      name: note.text.split("\n")[0].slice(0, 26) || "Empty note",
      color: note.color || "#fde047",
      expandable: false,
      expanded: false,
      elements: [],
    }));
    return [...boards, ...notes];
  }

  private buildElementNodes(boardId: string): ElementNode[] {
    const body = this.bodyFor(boardId);
    if (!body) return [];
    const forced = new Set<string>();
    if (this.selection?.boardId === boardId) {
      for (let i = 0; i < this.selection.path.length; i++) forced.add(pathKey(this.selection.path.slice(0, i)));
    }
    const nodes: ElementNode[] = [];
    const walk = (parent: Element, parentPath: number[], depth: number): void => {
      if (depth > 12) return;
      Array.from(parent.children).forEach((child, index) => {
        if (!isInspectableElement(child)) return;
        const path = [...parentPath, index];
        const key = pathKey(path);
        const expandable = Array.from(child.children).some(isInspectableElement);
        const expanded = expandable && (this.expandedElements.has(`${boardId}|${key}`) || forced.has(key));
        nodes.push({ path, key, name: friendlyName(child), tag: child.tagName.toLowerCase(), depth, expandable, expanded });
        if (expanded) walk(child, path, depth + 1);
      });
    };
    walk(body, [], 0);
    return nodes;
  }

  // ---- events ----

  private bindEvents(): void {
    const signal = this.abort.signal;
    this.viewport.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.wheelZoomPan(event.clientX, event.clientY, event.deltaX, event.deltaY, event.ctrlKey || event.metaKey);
    }, { passive: false, signal });

    this.viewport.addEventListener("pointerdown", (event) => {
      const space = this.spaceDown;
      const pannable = event.button === 1 || space || event.target === this.viewport || event.target === this.world;
      if (!pannable) return;
      if (event.button === 0 && !space) this.select(null);
      const startX = event.clientX - this.panX;
      const startY = event.clientY - this.panY;
      this.viewport.classList.add("panning");
      const move = (current: PointerEvent) => {
        this.panX = current.clientX - startX;
        this.panY = current.clientY - startY;
        this.applyTransform();
        this.emitSnapshot();
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        this.viewport.classList.remove("panning");
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up, { once: true });
    }, { signal });

    this.viewport.addEventListener("dblclick", (event) => {
      if (event.target !== this.viewport && event.target !== this.world) return;
      const point = this.screenToWorld(event.clientX, event.clientY);
      this.insertNote(point.x, point.y, "", true);
    }, { signal });

    window.addEventListener("message", (event) => {
      if (!isWheelMessage(event.data)) return;
      const board = this.doc.boards.find((item) => item.file === event.data.boardFile);
      if (!board) return;
      const sx = (board.x + event.data.x) * this.zoom + this.panX;
      const sy = (board.y + event.data.y) * this.zoom + this.panY;
      this.wheelZoomPan(sx, sy, event.data.deltaX, event.data.deltaY, event.data.mod);
    }, { signal });

    window.addEventListener("keydown", (event) => {
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA");
      if (typing) return;
      if (event.code === "Space" && !event.repeat) {
        this.spaceDown = true;
        this.viewport.style.cursor = "grab";
      }
      if (this.handleShortcut(event)) return;
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        this.deleteSelected();
      }
      if (event.shiftKey && (event.key === "!" || event.key === "1")) this.fit();
    }, { signal });

    window.addEventListener("keyup", (event) => {
      if (event.code === "Space") {
        this.spaceDown = false;
        this.viewport.style.cursor = "default";
      }
    }, { signal });
  }

  /** Shared by the design and by every board document. */
  private handleShortcut(event: KeyboardEvent): boolean {
    if (!(event.metaKey || event.ctrlKey)) return false;
    const key = event.key.toLowerCase();
    if (key === "z") {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
      return true;
    }
    if (key === "c") {
      event.preventDefault();
      this.copySelection();
      return true;
    }
    if (key === "x") {
      event.preventDefault();
      this.cutSelection();
      return true;
    }
    if (key === "v") {
      event.preventDefault();
      void this.pasteClipboard();
      return true;
    }
    return false;
  }

  private bindBoardDocument(boardId: string, iframe: HTMLIFrameElement): void {
    const doc = iframe.contentDocument;
    if (!doc) return;
    let style = doc.querySelector<HTMLStyleElement>("style[data-designer-editor]");
    if (!style) {
      style = doc.createElement("style");
      style.dataset.designerEditor = "true";
      style.textContent = EDITOR_STYLE;
      (doc.head || doc.documentElement).append(style);
    }

    doc.addEventListener("pointerover", (event) => {
      const target = isDomElement(event.target) ? event.target : null;
      doc.querySelectorAll("[data-designer-hover]").forEach((node) => node.removeAttribute("data-designer-hover"));
      if (target && isInspectableElement(target) && target !== doc.body) target.setAttribute("data-designer-hover", "true");
    }, { capture: true, signal: this.abort.signal });

    doc.addEventListener("pointerleave", () => {
      doc.querySelectorAll("[data-designer-hover]").forEach((node) => node.removeAttribute("data-designer-hover"));
    }, { signal: this.abort.signal });

    doc.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const target = isDomElement(event.target) ? event.target : null;
      if (!target || !isInspectableElement(target) || !doc.body) return;
      event.preventDefault();
      event.stopPropagation();
      const path = elementPath(target, doc.body);
      if (!path) return;
      this.selection = { boardId, path };
      this.selectedId = boardId;
      this.expandedBoards.add(boardId);
      this.updateSelectionClasses();
      this.emitSnapshot();

      const view = doc.defaultView;
      const computed = view ? view.getComputedStyle(target) : null;
      const positioned = !!computed && computed.position !== "static";
      const startLeft = positioned ? Number.parseFloat(computed.left) || 0 : 0;
      const startTop = positioned ? Number.parseFloat(computed.top) || 0 : 0;
      const parent = target.parentElement;
      const startX = event.clientX;
      const startY = event.clientY;
      let dragging = false;

      const move = (current: PointerEvent) => {
        const dx = current.clientX - startX;
        const dy = current.clientY - startY;
        if (!dragging) {
          if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
          dragging = true;
          this.pushUndoBoard(boardId);
          target.setAttribute("data-designer-dragging", "true");
          // A flow element belongs to its layout; drop any legacy nudge so the
          // reorder below lands it where the layout actually puts it.
          if (!positioned) setInlineStyle(target, "translate", null);
        }
        if (positioned) {
          setInlineStyle(target, "left", `${Math.round(startLeft + dx)}px`);
          setInlineStyle(target, "top", `${Math.round(startTop + dy)}px`);
        } else if (parent) {
          this.reorderWithinParent(doc, target, parent, current.clientX, current.clientY);
        }
        this.emitSnapshot();
      };
      const up = () => {
        doc.removeEventListener("pointermove", move);
        if (!dragging) return;
        target.removeAttribute("data-designer-dragging");
        if (doc.body) {
          const nextPath = elementPath(target, doc.body);
          if (nextPath) this.selection = { boardId, path: nextPath };
        }
        this.updateSelectionClasses();
        this.queueBoardSave(boardId);
        this.emitSnapshot();
      };
      doc.addEventListener("pointermove", move);
      doc.addEventListener("pointerup", up, { once: true });
    }, { capture: true, signal: this.abort.signal });

    doc.addEventListener("keydown", (event) => {
      const target = event.target;
      const typing = isDomElement(target) && (target.closest("[contenteditable]") !== null || ["INPUT", "TEXTAREA"].includes(target.tagName));
      if (typing) return;
      if (this.handleShortcut(event)) return;
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        this.deleteSelected();
      }
    }, { capture: true, signal: this.abort.signal });

    this.updateSelectionClasses();
    this.emitSnapshot();
  }

  /** Drag inside a flow container reorders siblings rather than absolutely offsetting. */
  private reorderWithinParent(doc: Document, target: Element, parent: Element, clientX: number, clientY: number): void {
    const under = doc.elementFromPoint(clientX, clientY);
    let sibling: Element | null = under;
    while (sibling && sibling.parentElement !== parent) sibling = sibling.parentElement;
    if (!sibling || sibling === target) return;
    const parentStyle = doc.defaultView?.getComputedStyle(parent);
    const horizontal = !!parentStyle
      && parentStyle.display.includes("flex")
      && parentStyle.flexDirection.startsWith("row");
    const rect = sibling.getBoundingClientRect();
    const before = horizontal
      ? clientX < rect.left + rect.width / 2
      : clientY < rect.top + rect.height / 2;
    const reference = before ? sibling : sibling.nextElementSibling;
    if (reference === target) return;
    parent.insertBefore(target, reference);
  }

  // ---- persistence ----

  private currentBoardHtml(boardId: string): string | null {
    const doc = this.frameFor(boardId)?.contentDocument;
    return doc ? serializeBoardDocument(doc) : null;
  }

  private reloadBoardFrame(file: string): void {
    const board = this.doc.boards.find((item) => item.file === file);
    if (!board) return;
    const iframe = this.frameFor(board.id);
    if (iframe) iframe.src = `/boards/${encodeURIComponent(file)}?design=${encodeURIComponent(this.designId)}&v=${Date.now()}`;
  }

  private queueBoardSave(boardId: string): void {
    const board = this.doc.boards.find((item) => item.id === boardId);
    const html = this.currentBoardHtml(boardId);
    if (!board || html === null) return;
    const generation = ++this.boardSaveGeneration;
    this.saveState = "saving";
    this.saveError = null;
    this.emitSnapshot();
    const save = async () => {
      try {
        await saveBoardHtml(this.designId, board.file, html);
        if (generation === this.boardSaveGeneration) {
          this.saveState = "saved";
          this.onPersisted();
          this.emitSnapshot();
        }
      } catch (error) {
        if (generation === this.boardSaveGeneration) {
          this.saveState = "error";
          this.saveError = error instanceof Error ? error.message : "Could not save board";
          this.emitSnapshot();
        }
      }
    };
    this.boardSaveQueue = this.boardSaveQueue.then(save, save).catch(() => {});
  }

  private handleServerEvent(event: ServerEvent): void {
    if (event.type === "registry") return;
    if (event.type === "resync") {
      if (this.pendingMutations.length || this.saveInFlight) {
        this.saveState = "error";
        this.saveError = "Design changed elsewhere. Reload to discard local changes.";
        this.emitSnapshot();
        return;
      }
      void this.load({ keepViewport: true, resetHistory: true, skipIfUnchanged: true });
      return;
    }
    if (event.design !== this.designId) return;
    if (event.type === "layout") {
      if (this.pendingMutations.length || this.saveInFlight) {
        this.saveState = "error";
        this.saveError = "Design changed elsewhere. Reload to discard local changes.";
        this.emitSnapshot();
        return;
      }
      void this.load({ keepViewport: true, resetHistory: true, skipIfUnchanged: true });
      return;
    }
    if (event.type === "board") this.reloadBoardFrame(event.file);
  }

  retrySave(): void {
    if (this.saveState !== "error") return;
    this.saveState = "saving";
    this.saveError = null;
    this.emitSnapshot();
    void this.flushMutations();
  }

  reloadFromServer(): void {
    this.mutationGeneration++;
    this.pendingMutations.length = 0;
    this.saveState = "saved";
    this.saveError = null;
    void this.load({ keepViewport: true, resetHistory: true });
  }

  private queueOperation(operation: LayoutOperation): void {
    this.loadGeneration++;
    const last = this.pendingMutations[this.pendingMutations.length - 1];
    if (last?.kind === "operations") last.operations.push(operation);
    else this.pendingMutations.push({ kind: "operations", operations: [operation] });
    this.saveState = "saving";
    this.saveError = null;
    this.emitSnapshot();
    void this.flushMutations();
  }

  private queueReplacement(): void {
    this.loadGeneration++;
    this.pendingMutations.push({ kind: "replace", design: parseDoc(cloneDoc(this.doc)) });
    this.saveState = "saving";
    this.saveError = null;
    this.emitSnapshot();
    void this.flushMutations();
  }

  private async flushMutations(): Promise<void> {
    if (this.saveInFlight || !this.pendingMutations.length) return;
    this.saveInFlight = true;
    const generation = this.mutationGeneration;
    const mutation = this.pendingMutations.shift()!;
    try {
      if (mutation.kind === "operations") {
        const result = await applyLayoutOperations(this.designId, mutation.operations);
        this.revision = result.revision;
        if (generation === this.mutationGeneration && !this.pendingMutations.length) {
          this.doc = result.design;
          this.render();
        }
      } else {
        const result = await saveLayout(this.designId, mutation.design, mutation.revision ?? this.revision);
        this.revision = result.revision;
        if (generation === this.mutationGeneration && !this.pendingMutations.length) {
          this.doc = mutation.design;
          this.render();
        }
      }
      if (generation === this.mutationGeneration) {
        this.saveState = this.pendingMutations.length ? "saving" : "saved";
        this.saveError = null;
        this.onPersisted();
      }
    } catch (error) {
      this.pendingMutations.unshift(mutation);
      this.saveState = "error";
      if (error instanceof ApiError && error.status === 409) {
        const data = error.data;
        if (data && typeof data === "object" && "revision" in data && typeof data.revision === "string") {
          this.revision = data.revision;
        }
        this.saveError = "Design changed elsewhere. Retry to apply this change or reload.";
      } else {
        this.saveError = error instanceof Error ? error.message : "Could not save design";
      }
    } finally {
      this.saveInFlight = false;
      this.emitSnapshot();
      if (generation !== this.mutationGeneration) void this.load({ keepViewport: true, resetHistory: true });
      if (this.saveState === "saving") void this.flushMutations();
    }
  }

  private pushUndoDoc(): void {
    this.undoStack.push({ kind: "doc", doc: cloneDoc(this.doc) });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
    this.schedulePersistHistory();
    this.emitSnapshot();
  }

  private pushUndoBoard(boardId: string): void {
    const board = this.doc.boards.find((item) => item.id === boardId);
    const html = this.currentBoardHtml(boardId);
    if (!board || html === null) return;
    this.undoStack.push({ kind: "board", boardId, file: board.file, html });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
    this.schedulePersistHistory();
    this.emitSnapshot();
  }

  private resetHistory(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.schedulePersistHistory();
  }

  /**
   * History is per-person, so it is written on a debounce with no revision
   * check — a later write simply wins.
   */
  private schedulePersistHistory(): void {
    if (this.historyTimer) clearTimeout(this.historyTimer);
    this.historyTimer = setTimeout(() => {
      this.historyTimer = null;
      void persistHistory(this.designId, {
        version: 1,
        undo: this.undoStack.slice(-HISTORY_LIMIT),
        redo: this.redoStack.slice(-HISTORY_LIMIT),
      }).catch(() => {
        // Losing stored history is never worth surfacing as a design error.
      });
    }, 600);
  }

  /** Entries pointing at boards this design no longer has can never replay. */
  private async restoreHistory(): Promise<void> {
    let stored;
    try {
      stored = await fetchHistory(this.designId);
    } catch {
      return;
    }
    if (this.undoStack.length || this.redoStack.length) return;
    const files = new Set(this.doc.boards.map((board) => board.file));
    const usable = (entry: HistoryEntry): boolean => entry.kind === "doc" || files.has(entry.file);
    this.undoStack = stored.undo.filter(usable);
    this.redoStack = stored.redo.filter(usable);
    this.emitSnapshot();
  }

  private applyTransform(): void {
    this.world.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    this.scaleAllFrameChrome();
  }

  private screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: (sx - this.panX) / this.zoom, y: (sy - this.panY) / this.zoom };
  }

  private wheelZoomPan(sx: number, sy: number, deltaX: number, deltaY: number, modifier: boolean): void {
    if (modifier) this.zoomAt(sx, sy, Math.exp(-deltaY * 0.005));
    else {
      this.panX -= deltaX;
      this.panY -= deltaY;
      this.applyTransform();
      this.emitSnapshot();
    }
  }

  private zoomAt(sx: number, sy: number, factor: number): void {
    const next = Math.min(Math.max(this.zoom * factor, 0.05), 4);
    const ratio = next / this.zoom;
    this.panX = sx - (sx - this.panX) * ratio;
    this.panY = sy - (sy - this.panY) * ratio;
    this.zoom = next;
    this.applyTransform();
    this.emitSnapshot();
  }

  // ---- rendering ----

  private render(): void {
    const existingFrames = new Map<string, HTMLElement>();
    for (const frame of this.world.querySelectorAll<HTMLElement>(".designer-frame")) {
      const id = frame.dataset.id;
      if (id) existingFrames.set(id, frame);
    }

    for (const board of this.doc.boards) {
      let frame = existingFrames.get(board.id);
      if (!frame) {
        frame = document.createElement("div");
        frame.className = "designer-frame";
        frame.dataset.id = board.id;
        const iframe = document.createElement("iframe");
        iframe.title = board.name;
        iframe.addEventListener("load", () => this.bindBoardDocument(board.id, iframe), { signal: this.abort.signal });
        frame.append(iframe);
        this.world.append(frame);
      }
      existingFrames.delete(board.id);
      frame.style.left = `${board.x}px`;
      frame.style.top = `${board.y}px`;
      frame.style.width = `${board.w}px`;
      frame.style.height = `${board.h}px`;
      frame.classList.toggle("selected", this.selectedId === board.id);
      frame.querySelectorAll(".designer-frame-chrome").forEach((node) => node.remove());
      const chrome = document.createElement("div");
      chrome.className = "designer-frame-chrome";
      const label = document.createElement("div");
      label.className = "designer-frame-label";
      label.textContent = board.name;
      label.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        this.select(board.id);
        const originX = board.x;
        const originY = board.y;
        let moved = false;
        this.startDrag(event, (dx, dy) => {
          if (!moved) {
            if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
            moved = true;
            this.pushUndoDoc();
          }
          board.x = originX + dx / this.zoom;
          board.y = originY + dy / this.zoom;
          frame.style.left = `${board.x}px`;
          frame.style.top = `${board.y}px`;
        }, () => {
          if (moved) this.queueOperation({ type: "move", id: board.id, x: board.x, y: board.y });
        });
      });
      chrome.append(label);
      chrome.append(this.buildFrameActions(board));
      frame.prepend(chrome);
      this.scaleFrameChrome(chrome);
      const iframe = frame.querySelector<HTMLIFrameElement>("iframe");
      if (iframe && (iframe.dataset.file !== board.file || iframe.dataset.design !== this.designId)) {
        iframe.dataset.file = board.file;
        iframe.dataset.design = this.designId;
        iframe.src = `/boards/${encodeURIComponent(board.file)}?design=${encodeURIComponent(this.designId)}&v=${Date.now()}`;
      }
    }
    for (const frame of existingFrames.values()) frame.remove();

    this.world.querySelectorAll(".designer-note").forEach((note) => note.remove());
    for (const note of this.doc.notes) this.renderNote(note);
    this.applyTransform();
    this.emitSnapshot();
  }

  private renderNote(noteData: Note): void {
    const note = document.createElement("div");
    note.className = "designer-note";
    note.dataset.id = noteData.id;
    note.style.left = `${noteData.x}px`;
    note.style.top = `${noteData.y}px`;
    note.style.width = `${noteData.w || 240}px`;
    note.style.background = noteData.color || "#fde047";
    note.classList.toggle("selected", this.selectedId === noteData.id);

    const remove = document.createElement("button");
    remove.className = "designer-note-delete";
    remove.type = "button";
    remove.title = "Delete note";
    remove.textContent = "×";
    remove.addEventListener("pointerdown", (event) => event.stopPropagation());
    remove.addEventListener("click", () => {
      this.pushUndoDoc();
      this.doc.notes = this.doc.notes.filter((item) => item.id !== noteData.id);
      this.selectedId = null;
      this.queueOperation({ type: "delete", id: noteData.id });
      this.render();
    });
    note.append(remove);

    if (this.editingNoteId === noteData.id) {
      note.classList.add("editing");
      note.contentEditable = "true";
      note.innerText = noteData.text;
      note.focus();
      note.addEventListener("blur", () => {
        noteData.text = note.innerText.trim();
        this.editingNoteId = null;
        this.queueOperation({ type: "update-note", id: noteData.id, patch: { text: noteData.text } });
        this.render();
      });
      note.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (event.key === "Escape") note.blur();
      });
    } else {
      note.innerText = noteData.text;
      note.addEventListener("dblclick", () => {
        this.editingNoteId = noteData.id;
        this.render();
      });
    }

    note.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || note.isContentEditable) return;
      this.select(noteData.id);
      const originX = noteData.x;
      const originY = noteData.y;
      let moved = false;
      this.startDrag(event, (dx, dy) => {
        if (!moved) {
          if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
          moved = true;
          this.pushUndoDoc();
        }
        noteData.x = originX + dx / this.zoom;
        noteData.y = originY + dy / this.zoom;
        note.style.left = `${noteData.x}px`;
        note.style.top = `${noteData.y}px`;
      }, () => {
        if (moved) this.queueOperation({ type: "move", id: noteData.id, x: noteData.x, y: noteData.y });
      });
    });
    this.world.append(note);
  }

  private buildFrameActions(board: Board): HTMLElement {
    const actions = document.createElement("div");
    actions.className = "designer-frame-actions";

    const button = (title: string, path: string, run: () => void): HTMLButtonElement => {
      const element = document.createElement("button");
      element.type = "button";
      element.title = title;
      element.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
      element.addEventListener("pointerdown", (event) => event.stopPropagation());
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        run();
      });
      return element;
    };

    const base = board.file.replace(/\.html$/, "");
    actions.append(button("Download HTML", '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>', () => {
      const html = this.currentBoardHtml(board.id);
      if (html !== null) downloadHtml(html, board.file);
    }));
    actions.append(button("Download PNG", '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>', () => {
      const doc = this.frameFor(board.id)?.contentDocument;
      if (!doc) return;
      void downloadPng(doc, board.w, board.h, `${base}.png`).catch((error: unknown) => {
        this.saveState = "error";
        this.saveError = error instanceof Error ? error.message : "Could not export PNG";
        this.emitSnapshot();
      });
    }));
    return actions;
  }

  /** Frame chrome keeps a constant on-screen size regardless of canvas zoom. */
  private scaleFrameChrome(chrome: HTMLElement): void {
    const inverse = 1 / this.zoom;
    chrome.style.transform = `scale(${inverse})`;
    chrome.style.width = `${100 * this.zoom}%`;
  }

  private chromeZoom = 0;

  private scaleAllFrameChrome(): void {
    if (this.chromeZoom === this.zoom) return; // panning does not change chrome size
    this.chromeZoom = this.zoom;
    for (const chrome of this.world.querySelectorAll<HTMLElement>(".designer-frame-chrome")) this.scaleFrameChrome(chrome);
  }

  private startDrag(event: PointerEvent, onMove: (dx: number, dy: number) => void, onEnd: () => void): void {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    this.world.classList.add("dragging");
    const move = (current: PointerEvent) => onMove(current.clientX - startX, current.clientY - startY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      this.world.classList.remove("dragging");
      onEnd();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  private updateSelectionClasses(): void {
    for (const frame of this.world.querySelectorAll<HTMLElement>(".designer-frame")) frame.classList.toggle("selected", frame.dataset.id === this.selectedId);
    for (const note of this.world.querySelectorAll<HTMLElement>(".designer-note")) note.classList.toggle("selected", note.dataset.id === this.selectedId);
    for (const board of this.doc.boards) {
      const doc = this.frameFor(board.id)?.contentDocument;
      if (!doc) continue;
      doc.querySelectorAll("[data-designer-selected]").forEach((node) => node.removeAttribute("data-designer-selected"));
    }
    this.resolveSelectedElement()?.setAttribute("data-designer-selected", "true");
  }

  private findItem(id: string): { x: number; y: number; w: number; h: number } | null {
    const board = this.doc.boards.find((item) => item.id === id);
    if (board) return board;
    const note = this.doc.notes.find((item) => item.id === id);
    return note ? { x: note.x, y: note.y, w: note.w || 240, h: 140 } : null;
  }

  private emitSnapshot(): void {
    this.onSnapshot(this.getSnapshot());
  }
}
