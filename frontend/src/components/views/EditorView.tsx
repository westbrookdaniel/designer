import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ChevronDown, Maximize, Plus, Redo2, StickyNote, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import type { CanvasSummary } from "../../lib/api";
import { createCanvas } from "../../lib/api";
import { useUI } from "../../lib/store";
import { CanvasEngine, type EngineSnapshot } from "../../engine";
import CanvasView from "../CanvasView";
import { Button } from "../ui/button";
import { PromptDialog } from "../ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Separator } from "../ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

function ToolbarIcon({ label, children, className, disabled, onClick }: {
  label: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button className={className} variant="ghost" size="icon" disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export default function EditorView({ canvases }: { canvases: CanvasSummary[] }) {
  const queryClient = useQueryClient();
  const canvasId = useUI((state) => state.canvasId);
  const setCanvasId = useUI((state) => state.setCanvasId);
  const setView = useUI((state) => state.setView);
  const [engine, setEngine] = useState<CanvasEngine | null>(null);
  const [snapshot, setSnapshot] = useState<EngineSnapshot>({ zoom: 1, selectedId: null, canUndo: false, canRedo: false, layers: [], saveState: "saved", saveError: null });
  const [newOpen, setNewOpen] = useState(false);
  const current = canvases.find((canvas) => canvas.id === canvasId) ?? null;
  const live = canvases.filter((canvas) => !canvas.archived).sort((a, b) => a.order - b.order);

  if (!current) return <div className="grid h-full place-items-center text-dim">Choose a canvas to start designing.</div>;

  const create = async (name: string) => {
    const result = await createCanvas(name);
    await queryClient.invalidateQueries({ queryKey: ["registry"] });
    setCanvasId(result.canvas.id);
  };

  return (
    <div className="relative h-full overflow-hidden bg-[#151515]">
      <header className="designer-toolbar absolute left-3 top-3 z-20 flex h-9 w-max max-w-[calc(100vw-1.5rem)] items-center gap-1.5 rounded-[10px] border border-edge bg-panel/95 px-1.5 shadow-lg backdrop-blur">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="dropdown-trigger designer-toolbar-canvas flex h-7 max-w-[190px] min-w-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] hover:bg-panel2"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: current.color }} /><span className="truncate">{current.name}</span><ChevronDown className="size-3.5 shrink-0 text-dim" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {live.map((canvas) => <DropdownMenuItem key={canvas.id} onSelect={() => setCanvasId(canvas.id)}><span className="size-2 rounded-full" style={{ backgroundColor: canvas.color }} />{canvas.name}{canvas.id === current.id && <span className="ml-auto text-accent">✓</span>}</DropdownMenuItem>)}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setView("home")}>All canvases...</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setView("archive")}><Archive className="size-3.5" /> Open archive...</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setNewOpen(true)}><Plus className="size-3.5" /> New canvas...</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Separator />
        <ToolbarIcon className="designer-toolbar-icon designer-toolbar-note" label="New sticky note" disabled={!engine} onClick={() => engine?.addNote()}><StickyNote /></ToolbarIcon>
        <Separator />
        <ToolbarIcon className="designer-toolbar-icon" label="Undo" disabled={!snapshot.canUndo} onClick={() => engine?.undo()}><Undo2 /></ToolbarIcon>
        <ToolbarIcon className="designer-toolbar-icon" label="Redo" disabled={!snapshot.canRedo} onClick={() => engine?.redo()}><Redo2 /></ToolbarIcon>
        <Separator />
        <ToolbarIcon className="designer-toolbar-icon designer-toolbar-zoomout" label="Zoom out" disabled={!engine} onClick={() => engine?.zoomOut()}><ZoomOut /></ToolbarIcon>
        <span className="designer-toolbar-zoom w-10 shrink-0 text-center text-[11px] tabular-nums text-dim">{Math.round(snapshot.zoom * 100)}%</span>
        <ToolbarIcon className="designer-toolbar-icon" label="Zoom in" disabled={!engine} onClick={() => engine?.zoomIn()}><ZoomIn /></ToolbarIcon>
        <ToolbarIcon className="designer-toolbar-icon designer-toolbar-fit" label="Fit view" disabled={!engine} onClick={() => engine?.fit()}><Maximize /></ToolbarIcon>
      </header>
      {snapshot.saveState === "error" && (
        <div className="absolute right-3 top-3 z-20 flex max-w-[min(420px,calc(100vw-1.5rem))] items-center gap-2 rounded-[10px] border border-[#5a3535] bg-[#2a1b1b] px-3 py-2 text-[11px] text-[#ffb4b4] shadow-lg">
          <span className="min-w-0 flex-1">{snapshot.saveError ?? "Could not save canvas"}</span>
          <Button variant="ghost" size="sm" className="shrink-0 text-[#ffb4b4]" onClick={() => engine?.retrySave()}>Retry</Button>
          <Button variant="ghost" size="sm" className="shrink-0 text-[#ffb4b4]" onClick={() => engine?.reloadFromServer()}>Reload</Button>
        </div>
      )}
      <CanvasView canvasId={current.id} onEngine={setEngine} onSnapshot={setSnapshot} />
      <aside className="absolute left-3 top-16 z-10 max-h-[calc(100vh-5rem)] min-w-[170px] max-w-[220px] overflow-auto rounded-[10px] border border-edge bg-panel/95 p-1.5 shadow-lg backdrop-blur">
        {snapshot.layers.length ? snapshot.layers.map((layer) => (
          <button key={layer.id} className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] ${snapshot.selectedId === layer.id ? "bg-[#1d2b3d] text-accent" : "text-dim hover:bg-panel2 hover:text-ink"}`} onClick={() => { engine?.select(layer.id); engine?.centerOn(layer.id); }}>
            <span className={`size-2 shrink-0 ${layer.note ? "rounded-full" : "rounded-[2px]"}`} style={{ backgroundColor: layer.color }} />
            <span className="truncate">{layer.name}</span>
          </button>
        )) : <p className="px-2 py-1 text-[11px] text-dimmer">No layers yet</p>}
      </aside>
      <PromptDialog open={newOpen} onOpenChange={setNewOpen} title="New canvas" placeholder="Canvas name" confirmLabel="Create" onSubmit={(name) => { void create(name); }} />
    </div>
  );
}
