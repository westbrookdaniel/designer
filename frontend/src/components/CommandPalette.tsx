import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, FolderOpen, Plus, Star } from "lucide-react";
import type { CanvasSummary } from "../lib/api";
import { createCanvas } from "../lib/api";
import { useUI } from "../lib/store";
import { CommandPalette as PaletteDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "./ui/command";
import { DialogTitle, PromptDialog } from "./ui/dialog";

export default function CommandPalette({ canvases }: { canvases: CanvasSummary[] }) {
  const open = useUI((state) => state.paletteOpen);
  const setOpen = useUI((state) => state.setPaletteOpen);
  const setCanvasId = useUI((state) => state.setCanvasId);
  const setView = useUI((state) => state.setView);
  const queryClient = useQueryClient();
  const [newOpen, setNewOpen] = useState(false);
  const live = canvases.filter((canvas) => !canvas.archived).sort((a, b) => a.order - b.order);
  const archived = canvases.filter((canvas) => canvas.archived).sort((a, b) => b.updatedAt - a.updatedAt);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["registry"] });
  const openCanvas = (id: string) => {
    setCanvasId(id);
    setView("editor");
    setOpen(false);
  };
  const create = async (name: string) => {
    const result = await createCanvas(name);
    await refresh();
    openCanvas(result.canvas.id);
    setNewOpen(false);
  };

  return (
    <>
      <PaletteDialog open={open} onOpenChange={setOpen}>
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <CommandInput placeholder="Search canvases, run actions..." />
        <CommandList>
          <CommandEmpty>No matching commands.</CommandEmpty>
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => { setOpen(false); setNewOpen(true); }}><Plus className="size-3.5" /> New canvas</CommandItem>
            <CommandItem onSelect={() => { setOpen(false); setView("home"); }}><FolderOpen className="size-3.5" /> All canvases</CommandItem>
            <CommandItem onSelect={() => { setOpen(false); setView("archive"); }}><Archive className="size-3.5" /> Open archive</CommandItem>
          </CommandGroup>
          {live.length > 0 && <CommandSeparator />}
          {live.length > 0 && (
            <CommandGroup heading="Canvases">
              {live.map((canvas) => (
                <CommandItem key={canvas.id} value={`${canvas.name} open`} onSelect={() => openCanvas(canvas.id)}>
                  <span className="size-2 rounded-full" style={{ backgroundColor: canvas.color }} />
                  <span className="flex-1 truncate">{canvas.name}</span>
                  {canvas.pinned && <Star className="size-3.5 fill-current text-[#e8b84a]" />}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {archived.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Archived">
                {archived.map((canvas) => (
                  <CommandItem key={canvas.id} value={`${canvas.name} archived`} onSelect={() => { setOpen(false); setView("archive"); }}>
                    <Archive className="size-3.5 text-dimmer" />
                    <span className="truncate">{canvas.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}
        </CommandList>
      </PaletteDialog>
      <PromptDialog open={newOpen} onOpenChange={setNewOpen} title="New canvas" placeholder="Canvas name" confirmLabel="Create" onSubmit={(name) => { void create(name); }} />
    </>
  );
}
