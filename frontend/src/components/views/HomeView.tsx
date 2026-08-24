import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ChevronDown,
  Ellipsis,
  Grid2X2,
  List,
  Plus,
  Search,
  Star,
} from "lucide-react";
import type { CanvasSummary } from "../../lib/api";
import { createCanvas, deleteCanvasForever, duplicateCanvas, patchCanvas } from "../../lib/api";
import { useRegistry } from "../../lib/queries";
import { useUI } from "../../lib/store";
import { timeAgo } from "../../lib/time";
import { cn } from "../../lib/utils";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { PromptDialog } from "../ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

type SortMode = "edited" | "name" | "created";
type LayoutMode = "grid" | "list";

function isSortMode(value: string | null): value is SortMode {
  return value === "edited" || value === "name" || value === "created";
}

function isLayoutMode(value: string | null): value is LayoutMode {
  return value === "grid" || value === "list";
}

function sortLabel(mode: SortMode): string {
  if (mode === "name") return "Name A-Z";
  if (mode === "created") return "Date created";
  return "Last edited";
}

function displayCanvases(canvases: CanvasSummary[], mode: SortMode): CanvasSummary[] {
  const live = canvases.filter((canvas) => !canvas.archived);
  const pinned = live.filter((canvas) => canvas.pinned).sort((a, b) => a.order - b.order);
  const rest = live.filter((canvas) => !canvas.pinned);
  rest.sort((a, b) => {
    if (mode === "name") return a.name.localeCompare(b.name);
    if (mode === "created") return b.createdAt - a.createdAt;
    return b.updatedAt - a.updatedAt;
  });
  return [...pinned, ...rest];
}

function Thumbnail({ canvas, row = false }: { canvas: CanvasSummary; row?: boolean }) {
  const notes = canvas.notes ?? [];
  const items = [
    ...canvas.boards,
    ...notes.map((note) => ({ x: note.x, y: note.y, w: note.w, h: 140 })),
  ];
  if (!items.length) return <div className={cn("relative overflow-hidden bg-[#1b1b1b]", row ? "h-12 w-20" : "h-[130px] w-full")} />;

  const minX = Math.min(...items.map((item) => item.x));
  const minY = Math.min(...items.map((item) => item.y));
  const maxX = Math.max(...items.map((item) => item.x + item.w));
  const maxY = Math.max(...items.map((item) => item.y + item.h));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const boxWidth = row ? 76 : 260;
  const boxHeight = row ? 48 : 130;
  const scale = Math.min(boxWidth / width, boxHeight / height);
  const offsetX = (boxWidth - width * scale) / 2;
  const offsetY = (boxHeight - height * scale) / 2;

  return (
    <div className={cn("relative overflow-hidden bg-[#1b1b1b]", row ? "h-12 w-20" : "h-[130px] w-full")}>
      {canvas.boards.map((board) => (
        <span
          key={`${canvas.id}-${board.x}-${board.y}-${board.w}-${board.h}`}
          className="absolute rounded-[2px] border border-[#d8d8d8] bg-[#f4f4f4] opacity-90 shadow-[0_2px_8px_rgba(0,0,0,0.4)]"
          style={{
            left: `calc(50% - ${boxWidth / 2}px + ${offsetX + (board.x - minX) * scale}px)`,
            top: offsetY + (board.y - minY) * scale,
            width: Math.max(board.w * scale, 4),
            height: Math.max(board.h * scale, 3),
          }}
        />
      ))}
      {notes.map((note, index) => (
        <span
          key={`${canvas.id}-note-${index}-${note.x}-${note.y}`}
          aria-hidden="true"
          className="absolute rounded-[2px] border border-[#b59d23] opacity-95 shadow-[0_2px_8px_rgba(0,0,0,0.35)]"
          style={{
            left: `calc(50% - ${boxWidth / 2}px + ${offsetX + (note.x - minX) * scale}px)`,
            top: offsetY + (note.y - minY) * scale,
            width: Math.max(note.w * scale, 4),
            height: Math.max(140 * scale, 5),
            backgroundColor: note.color,
          }}
        />
      ))}
    </div>
  );
}

function CanvasActions({
  canvas,
  onRename,
  onRefresh,
  onDelete,
}: {
  canvas: CanvasSummary;
  onRename: () => void;
  onRefresh: () => Promise<void>;
  onDelete: () => void;
}) {
  const queryClient = useQueryClient();
  const mutate = async (operation: () => Promise<unknown>) => {
    await operation();
    await queryClient.invalidateQueries({ queryKey: ["registry"] });
    await onRefresh();
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="dropdown-trigger grid size-7 place-items-center rounded-md text-dim opacity-0 transition-opacity hover:bg-panel2 hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={`Actions for ${canvas.name}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <Ellipsis className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {!canvas.archived && <DropdownMenuItem onSelect={onRename}>Rename</DropdownMenuItem>}
        {!canvas.archived && (
          <DropdownMenuItem
            onSelect={() => {
              void mutate(() => patchCanvas(canvas.id, { pinned: !canvas.pinned }));
            }}
          >
            {canvas.pinned ? "Unfavourite" : "Favourite"}
          </DropdownMenuItem>
        )}
        {!canvas.archived && (
          <DropdownMenuItem
            onSelect={() => {
              void mutate(() => duplicateCanvas(canvas.id));
            }}
          >
            Duplicate
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {canvas.archived ? (
          <DropdownMenuItem
            onSelect={() => {
              void mutate(() => patchCanvas(canvas.id, { archived: false }));
            }}
          >
            Restore
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            onSelect={() => {
              void mutate(() => patchCanvas(canvas.id, { archived: true }));
            }}
          >
            Archive
          </DropdownMenuItem>
        )}
        {canvas.archived && <DropdownMenuItem danger onSelect={onDelete}>Delete forever</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FavouriteButton({ canvas, onRefresh }: { canvas: CanvasSummary; onRefresh: () => Promise<void> }) {
  const queryClient = useQueryClient();
  const toggle = async () => {
    await patchCanvas(canvas.id, { pinned: !canvas.pinned });
    await queryClient.invalidateQueries({ queryKey: ["registry"] });
    await onRefresh();
  };
  return (
    <button
      className={cn(
        "grid size-7 place-items-center rounded-md text-dimmer transition-opacity hover:bg-panel2 hover:text-ink focus-visible:opacity-100",
        canvas.pinned ? "text-[#e8b84a] opacity-100" : "opacity-0 group-hover:opacity-100"
      )}
      title={canvas.pinned ? "Unfavourite" : "Favourite"}
      aria-label={canvas.pinned ? "Unfavourite" : "Favourite"}
      onClick={(event) => {
        event.stopPropagation();
        void toggle();
      }}
    >
      <Star className={cn("size-3.5", canvas.pinned && "fill-current")} />
    </button>
  );
}

function ConfirmDelete({
  canvas,
  onOpenChange,
  onConfirm,
}: {
  canvas: CanvasSummary | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}) {
  return (
    <AlertDialog open={canvas !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogTitle>Delete "{canvas?.name}"?</AlertDialogTitle>
        <AlertDialogDescription>This permanently removes the canvas and all of its boards. This cannot be undone.</AlertDialogDescription>
        <div className="mt-5 flex justify-end gap-2">
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction danger onClick={() => void onConfirm()}>Delete forever</AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export default function HomeView({ onOpenArchive }: { onOpenArchive: () => void }) {
  const queryClient = useQueryClient();
  const registry = useRegistry();
  const setCanvasId = useUI((state) => state.setCanvasId);
  const setView = useUI((state) => state.setView);
  const [sort, setSort] = useState<SortMode>(() => {
    const value = localStorage.getItem("designer.sort");
    return isSortMode(value) ? value : "edited";
  });
  const [layout, setLayout] = useState<LayoutMode>(() => {
    const value = localStorage.getItem("designer.layout");
    return isLayoutMode(value) ? value : "grid";
  });
  const [prompt, setPrompt] = useState<"new" | "rename" | null>(null);
  const [renameTarget, setRenameTarget] = useState<CanvasSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CanvasSummary | null>(null);
  const canvases = displayCanvases(registry.data ?? [], sort);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["registry"] });
  };

  const open = (id: string) => {
    setCanvasId(id);
    setView("editor");
  };

  const submitPrompt = async (value: string) => {
    if (prompt === "new") {
      const result = await createCanvas(value);
      await refresh();
      open(result.canvas.id);
    } else if (renameTarget) {
      await patchCanvas(renameTarget.id, { name: value });
      await refresh();
    }
    setPrompt(null);
    setRenameTarget(null);
  };

  const deleteCanvas = async () => {
    if (!deleteTarget) return;
    const deletedId = deleteTarget.id;
    await deleteCanvasForever(deletedId);
    await refresh();
    if (useUI.getState().canvasId === deletedId) {
      setCanvasId(null);
      setView("home");
    }
    setDeleteTarget(null);
  };

  const reorder = async (fromId: string, toId: string) => {
    const ids = canvases.map((canvas) => canvas.id);
    const from = ids.indexOf(fromId);
    const to = ids.indexOf(toId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    await Promise.all(ids.map((id, index) => patchCanvas(id, { order: index })));
    await refresh();
  };

  if (registry.isLoading) return <div className="grid h-full place-items-center text-dim">Loading canvases...</div>;
  if (registry.isError) return <div className="grid h-full place-items-center text-danger">Could not load canvases.</div>;

  return (
    <main className="flex h-full flex-col overflow-auto bg-bg px-5 pb-10 pt-5 sm:px-8">
      <div className="flex-1">
        <header className="designer-page-header designer-home-toolbar flex min-h-9 flex-wrap items-center gap-2">
          <h1 className="text-[15px] font-medium">My Designs</h1>
          <div className="designer-home-spacer flex-1" />
          <button
            className="designer-home-search hidden h-7 w-[190px] items-center gap-2 rounded-md border border-edge bg-panel px-2.5 text-left text-[12px] text-dimmer hover:text-dim sm:flex"
            onClick={() => useUI.getState().setPaletteOpen(true)}
          >
            <Search className="size-3.5" />
            <span className="flex-1">Search canvases...</span>
            <kbd className="rounded border border-edge px-1 py-0.5 text-[10px]">⌘K</kbd>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className="dropdown-trigger designer-home-sort" variant="ghost" size="sm">{sortLabel(sort)} <ChevronDown /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(["edited", "name", "created"] as const).map((mode) => (
                <DropdownMenuCheckboxItem
                  key={mode}
                  checked={sort === mode}
                  onCheckedChange={() => {
                    setSort(mode);
                    localStorage.setItem("designer.sort", mode);
                  }}
                >
                  {sortLabel(mode)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="designer-home-layout flex items-center rounded-lg border border-edge bg-panel p-0.5">
            <button className={cn("grid size-6 place-items-center rounded-md text-dim", layout === "grid" && "bg-panel2 text-ink")} aria-label="Grid view" onClick={() => { setLayout("grid"); localStorage.setItem("designer.layout", "grid"); }}><Grid2X2 className="size-3.5" /></button>
            <button className={cn("grid size-6 place-items-center rounded-md text-dim", layout === "list" && "bg-panel2 text-ink")} aria-label="List view" onClick={() => { setLayout("list"); localStorage.setItem("designer.layout", "list"); }}><List className="size-3.5" /></button>
          </div>
        </header>

        <section className={cn("mt-6", layout === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3" : "flex flex-col gap-1.5")}>
          {canvases.map((canvas) => (
            <article
              key={canvas.id}
              draggable
              onDragStart={(event) => event.dataTransfer.setData("text/designer-canvas", canvas.id)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                const fromId = event.dataTransfer.getData("text/designer-canvas");
                void reorder(fromId, canvas.id);
              }}
              className={cn("group cursor-pointer overflow-hidden rounded-[10px] border border-edge bg-panel transition-colors hover:border-[#474747]", layout === "list" && "flex items-center gap-3 p-2")}
              onClick={(event) => {
                if (event.target instanceof Element && event.target.closest("button, [role=menuitem]")) return;
                open(canvas.id);
              }}
            >
              <Thumbnail canvas={canvas} row={layout === "list"} />
              <div className={cn("flex min-w-0 items-center gap-1.5 px-2.5 py-2", layout === "list" && "flex-1 px-1 py-0")}>
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: canvas.color }} />
                <span className="min-w-0 flex-1 truncate text-[13px]">{canvas.name}</span>
                <FavouriteButton canvas={canvas} onRefresh={refresh} />
                <span className="hidden text-[11px] text-dimmer sm:inline">{canvas.boards.length} boards · {timeAgo(canvas.updatedAt)}</span>
                <CanvasActions canvas={canvas} onRename={() => { setRenameTarget(canvas); setPrompt("rename"); }} onRefresh={refresh} onDelete={() => setDeleteTarget(canvas)} />
              </div>
            </article>
          ))}
          <button
            className={cn("grid min-h-[174px] place-items-center rounded-[10px] border border-dashed border-[#3a3a3a] text-[13px] text-dim transition-colors hover:border-accent hover:bg-[#1a2530] hover:text-ink", layout === "list" && "min-h-0 justify-start px-4 py-3")}
            onClick={() => { setRenameTarget(null); setPrompt("new"); }}
          >
            <span className="flex items-center gap-1.5"><Plus className="size-4" /> New canvas</span>
          </button>
        </section>

      </div>
      <button className="mt-8 flex w-full items-center gap-2 rounded-lg border border-edge bg-panel px-3 py-2.5 text-left hover:border-[#474747]" onClick={onOpenArchive}>
          <Archive className="size-4 text-dim" />
          <span className="text-[12.5px]">Archive</span>
          <span className="text-[11px] text-dimmer">{registry.data?.filter((canvas) => canvas.archived).length ? `${registry.data.filter((canvas) => canvas.archived).length} archived · kept until deleted` : "nothing archived"}</span>
          <span className="flex-1" />
          <span className="text-[12px] text-dim">View archive <span aria-hidden>→</span></span>
      </button>

      <PromptDialog
        open={prompt !== null}
        onOpenChange={(open) => { if (!open) { setPrompt(null); setRenameTarget(null); } }}
        title={prompt === "rename" ? "Rename canvas" : "New canvas"}
        initial={renameTarget?.name}
        placeholder="Canvas name"
        confirmLabel={prompt === "rename" ? "Rename" : "Create"}
        onSubmit={(value) => { void submitPrompt(value); }}
      />
      <ConfirmDelete canvas={deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }} onConfirm={deleteCanvas} />
    </main>
  );
}
