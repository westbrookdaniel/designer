import { ApiError, applyDesignOperations, fetchDesign, saveDesign } from "./lib/api";
import { onServerEvent, type ServerEvent } from "./lib/sse";
import type { Board, DesignDoc, DesignOperation, Note } from "./lib/types";

export interface EngineSnapshot {
  zoom: number;
  selectedId: string | null;
  canUndo: boolean;
  canRedo: boolean;
  layers: Array<{ id: string; name: string; color: string; note: boolean }>;
  saveState: "saved" | "saving" | "error";
  saveError: string | null;
}

export interface EngineOptions {
  canvasId: string;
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
  | { kind: "operations"; operations: DesignOperation[] }
  | { kind: "replace"; design: DesignDoc; revision?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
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

function cloneDoc(doc: DesignDoc): string {
  return JSON.stringify(doc);
}

function emptyDoc(): DesignDoc {
  return { version: 1, boards: [], notes: [] };
}

function parseDoc(serialized: string): DesignDoc {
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

export class CanvasEngine {
  private readonly canvasId: string;
  private readonly onSnapshot: (snapshot: EngineSnapshot) => void;
  private readonly onPersisted: () => void;
  private readonly abort = new AbortController();
  private readonly unsubscribeEvents: () => void;
  private readonly world: HTMLDivElement;
  private readonly viewport: HTMLDivElement;
  private doc: DesignDoc = emptyDoc();
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private selectedId: string | null = null;
  private editingNoteId: string | null = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private bootFitted = false;
  private revision = "";
  private pendingMutations: PendingMutation[] = [];
  private saveInFlight = false;
  private mutationGeneration = 0;
  private loadGeneration = 0;
  private saveState: EngineSnapshot["saveState"] = "saved";
  private saveError: string | null = null;

  constructor(viewport: HTMLDivElement, options: EngineOptions) {
    this.viewport = viewport;
    this.canvasId = options.canvasId;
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
    const fresh = await fetchDesign(this.canvasId);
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
    }
  }

  destroy(): void {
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
      layers: [
        ...this.doc.boards.map((board) => ({ id: board.id, name: board.name, color: "#e2e8f0", note: false })),
        ...this.doc.notes.map((note) => ({ id: note.id, name: note.text.split("\n")[0].slice(0, 24) || "(empty)", color: note.color || "#fde047", note: true })),
      ],
      saveState: this.saveState,
      saveError: this.saveError,
    };
  }

  addNote(): void {
    const point = this.screenToWorld(this.viewport.clientWidth / 2, this.viewport.clientHeight / 2);
    this.pushUndo();
    const note: Note = {
      id: `note_${Math.random().toString(36).slice(2, 8)}`,
      x: point.x - 120,
      y: point.y - 60,
      w: 240,
      text: "",
      color: ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"][this.doc.notes.length % 5],
    };
    this.doc.notes.push(note);
    this.selectedId = note.id;
    this.editingNoteId = note.id;
    this.render();
    this.queueOperation({ type: "add-note", note });
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return;
    this.redoStack.push(cloneDoc(this.doc));
    this.doc = parseDoc(previous);
    this.selectedId = null;
    this.editingNoteId = null;
    this.render();
    this.queueReplacement();
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(cloneDoc(this.doc));
    this.doc = parseDoc(next);
    this.selectedId = null;
    this.editingNoteId = null;
    this.render();
    this.queueReplacement();
  }

  deleteSelected(): void {
    if (!this.selectedId) return;
    const hasSelection = this.doc.boards.some((board) => board.id === this.selectedId) || this.doc.notes.some((note) => note.id === this.selectedId);
    if (!hasSelection) return;
    this.pushUndo();
    const id = this.selectedId;
    this.doc.boards = this.doc.boards.filter((board) => board.id !== id);
    this.doc.notes = this.doc.notes.filter((note) => note.id !== id);
    this.selectedId = null;
    this.queueOperation({ type: "delete", id });
    this.render();
  }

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

  select(id: string | null): void {
    this.selectedId = id;
    this.updateSelectionClasses();
    this.renderLayersOnly();
    this.emitSnapshot();
  }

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
      this.pushUndo();
      const note: Note = {
        id: `note_${Math.random().toString(36).slice(2, 8)}`,
        x: point.x,
        y: point.y,
        w: 240,
        text: "",
        color: ["#fde047", "#86efac", "#93c5fd", "#f9a8d4", "#fdba74"][this.doc.notes.length % 5],
      };
      this.doc.notes.push(note);
      this.selectedId = note.id;
      this.editingNoteId = note.id;
      this.render();
      this.queueOperation({ type: "add-note", note });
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
      if (event.code === "Space" && !event.repeat && !typing) {
        this.spaceDown = true;
        this.viewport.style.cursor = "grab";
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && !typing) {
        event.preventDefault();
        if (event.shiftKey) this.redo();
        else this.undo();
      }
      if ((event.key === "Backspace" || event.key === "Delete") && !typing) this.deleteSelected();
      if (event.shiftKey && (event.key === "!" || event.key === "1")) this.fit();
    }, { signal });
    window.addEventListener("keyup", (event) => {
      if (event.code === "Space") {
        this.spaceDown = false;
        this.viewport.style.cursor = "default";
      }
    }, { signal });
  }

  private spaceDown = false;

  private handleServerEvent(event: ServerEvent): void {
    if (event.type === "registry") return;
    if (event.type === "resync") {
      if (this.pendingMutations.length || this.saveInFlight) {
        this.saveState = "error";
        this.saveError = "Canvas changed elsewhere. Reload to discard local changes.";
        this.emitSnapshot();
        return;
      }
      void this.load({ keepViewport: true, resetHistory: true, skipIfUnchanged: true });
      return;
    }
    if (event.canvas !== this.canvasId) return;
    if (event.type === "design") {
      if (this.pendingMutations.length || this.saveInFlight) {
        this.saveState = "error";
        this.saveError = "Canvas changed elsewhere. Reload to discard local changes.";
        this.emitSnapshot();
        return;
      }
      void this.load({ keepViewport: true, resetHistory: true, skipIfUnchanged: true });
      return;
    }
    if (event.type === "board") {
      const board = this.doc.boards.find((item) => item.file === event.file);
      if (!board) return;
      const frame = this.world.querySelector<HTMLElement>(`.designer-frame[data-id="${CSS.escape(board.id)}"]`);
      const iframe = frame?.querySelector<HTMLIFrameElement>("iframe");
      if (iframe) iframe.src = `/boards/${encodeURIComponent(event.file)}?canvas=${encodeURIComponent(this.canvasId)}&v=${Date.now()}`;
    }
  }

  public retrySave(): void {
    if (this.saveState !== "error") return;
    this.saveState = "saving";
    this.saveError = null;
    this.emitSnapshot();
    void this.flushMutations();
  }

  public reloadFromServer(): void {
    this.mutationGeneration++;
    this.pendingMutations.length = 0;
    this.saveState = "saved";
    this.saveError = null;
    void this.load({ keepViewport: true, resetHistory: true });
  }

  private queueOperation(operation: DesignOperation): void {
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
        const result = await applyDesignOperations(this.canvasId, mutation.operations);
        this.revision = result.revision;
        if (generation === this.mutationGeneration && !this.pendingMutations.length) {
          this.doc = result.design;
          this.render();
        }
      } else {
        const result = await saveDesign(this.canvasId, mutation.design, mutation.revision ?? this.revision);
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
        this.saveError = "Canvas changed elsewhere. Retry to apply this change or reload.";
      } else {
        this.saveError = error instanceof Error ? error.message : "Could not save canvas";
      }
    } finally {
      this.saveInFlight = false;
      this.emitSnapshot();
      if (generation !== this.mutationGeneration) void this.load({ keepViewport: true, resetHistory: true });
      if (this.saveState === "saving") void this.flushMutations();
    }
  }

  private pushUndo(): void {
    this.undoStack.push(cloneDoc(this.doc));
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
    this.emitSnapshot();
  }

  private resetHistory(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }

  private applyTransform(): void {
    this.world.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    const gridSize = 24 * this.zoom;
    this.viewport.style.backgroundSize = `${gridSize}px ${gridSize}px`;
    this.viewport.style.backgroundPosition = `${this.panX}px ${this.panY}px`;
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
        iframe.addEventListener("pointerdown", () => this.select(frame?.dataset.id || null));
        frame.append(iframe);
        this.world.append(frame);
      }
      existingFrames.delete(board.id);
      frame.style.left = `${board.x}px`;
      frame.style.top = `${board.y}px`;
      frame.style.width = `${board.w}px`;
      frame.style.height = `${board.h}px`;
      frame.classList.toggle("selected", this.selectedId === board.id);
      frame.querySelectorAll(".designer-frame-label").forEach((label) => label.remove());
      const label = document.createElement("div");
      label.className = "designer-frame-label";
      label.textContent = board.name;
      label.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        this.pushUndo();
        this.select(board.id);
        const originX = board.x;
        const originY = board.y;
        this.startDrag(event, (dx, dy) => {
          board.x = originX + dx / this.zoom;
          board.y = originY + dy / this.zoom;
          frame.style.left = `${board.x}px`;
          frame.style.top = `${board.y}px`;
        }, () => {
          this.queueOperation({ type: "move", id: board.id, x: board.x, y: board.y });
        });
      });
      frame.prepend(label);
      const iframe = frame.querySelector<HTMLIFrameElement>("iframe");
      if (iframe && (iframe.dataset.file !== board.file || iframe.dataset.canvas !== this.canvasId)) {
        iframe.dataset.file = board.file;
        iframe.dataset.canvas = this.canvasId;
        iframe.src = `/boards/${encodeURIComponent(board.file)}?canvas=${encodeURIComponent(this.canvasId)}&v=${Date.now()}`;
      }
    }
    for (const frame of existingFrames.values()) frame.remove();

    this.world.querySelectorAll(".designer-note").forEach((note) => note.remove());
    for (const note of this.doc.notes) this.renderNote(note);
    this.applyTransform();
    this.renderLayersOnly();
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
      this.pushUndo();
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
        this.pushUndo();
        this.editingNoteId = noteData.id;
        this.render();
      });
    }

    note.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || note.isContentEditable) return;
      this.pushUndo();
      this.select(noteData.id);
      const originX = noteData.x;
      const originY = noteData.y;
      this.startDrag(event, (dx, dy) => {
        noteData.x = originX + dx / this.zoom;
        noteData.y = originY + dy / this.zoom;
        note.style.left = `${noteData.x}px`;
        note.style.top = `${noteData.y}px`;
      }, () => {
        this.queueOperation({ type: "move", id: noteData.id, x: noteData.x, y: noteData.y });
      });
    });
    this.world.append(note);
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
  }

  private renderLayersOnly(): void {
    this.onSnapshot(this.getSnapshot());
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
