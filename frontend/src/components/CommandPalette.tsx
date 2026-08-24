import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, FolderOpen, Plus, Star } from "lucide-react";
import type { DesignSummary } from "../lib/api";
import { createDesign } from "../lib/api";
import { useUI } from "../lib/store";
import { CommandPalette as PaletteDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "./ui/command";
import { DialogTitle, PromptDialog } from "./ui/dialog";

export default function CommandPalette({ designs }: { designs: DesignSummary[] }) {
  const open = useUI((state) => state.paletteOpen);
  const setOpen = useUI((state) => state.setPaletteOpen);
  const setDesignId = useUI((state) => state.setDesignId);
  const setView = useUI((state) => state.setView);
  const queryClient = useQueryClient();
  const [newOpen, setNewOpen] = useState(false);
  const live = designs.filter((design) => !design.archived).sort((a, b) => a.order - b.order);
  const archived = designs.filter((design) => design.archived).sort((a, b) => b.updatedAt - a.updatedAt);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["registry"] });
  const openDesign = (id: string) => {
    setDesignId(id);
    setView("editor");
    setOpen(false);
  };
  const create = async (name: string) => {
    const result = await createDesign(name);
    await refresh();
    openDesign(result.design.id);
    setNewOpen(false);
  };

  return (
    <>
      <PaletteDialog open={open} onOpenChange={setOpen}>
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <CommandInput placeholder="Search designs and commands..." />
        <CommandList>
          <CommandEmpty>Nothing found</CommandEmpty>
          <CommandGroup>
            <CommandItem onSelect={() => { setOpen(false); setNewOpen(true); }}><Plus className="size-3.5" /> New design</CommandItem>
            <CommandItem onSelect={() => { setOpen(false); setView("home"); }}><FolderOpen className="size-3.5" /> All designs</CommandItem>
            <CommandItem onSelect={() => { setOpen(false); setView("archive"); }}><Archive className="size-3.5" /> Open archive</CommandItem>
          </CommandGroup>
          {live.length > 0 && <CommandSeparator />}
          {live.length > 0 && (
            <CommandGroup>
              {live.map((design) => (
                <CommandItem key={design.id} value={`${design.name} open`} onSelect={() => openDesign(design.id)}>
                  <span className="size-2 rounded-full" style={{ backgroundColor: design.color }} />
                  <span className="flex-1 truncate">{design.name}</span>
                  {design.pinned && <Star className="size-3.5 fill-current text-[#e8b84a]" />}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {archived.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Archived">
                {archived.map((design) => (
                  <CommandItem key={design.id} value={`${design.name} archived`} onSelect={() => { setOpen(false); setView("archive"); }}>
                    <Archive className="size-3.5 text-dimmer" />
                    <span className="truncate">{design.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}
        </CommandList>
      </PaletteDialog>
      <PromptDialog open={newOpen} onOpenChange={setNewOpen} title="New design" placeholder="Design name" confirmLabel="Create" onSubmit={(name) => { void create(name); }} />
    </>
  );
}
