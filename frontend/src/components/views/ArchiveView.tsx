import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeft, Trash2 } from "lucide-react";
import type { DesignSummary } from "../../lib/api";
import { deleteDesignForever, emptyArchive, patchDesign } from "../../lib/api";
import { useRegistry } from "../../lib/queries";
import { useUI } from "../../lib/store";
import { timeAgo } from "../../lib/time";
import { Button } from "../ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "../ui/alert-dialog";

export default function ArchiveView() {
  const queryClient = useQueryClient();
  const registry = useRegistry();
  const setView = useUI((state) => state.setView);
  const setDesignId = useUI((state) => state.setDesignId);
  const [deleteTarget, setDeleteTarget] = useState<DesignSummary | null>(null);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const archived = (registry.data ?? []).filter((design) => design.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["registry"] });

  const remove = async () => {
    if (!deleteTarget) return;
    await deleteDesignForever(deleteTarget.id);
    await refresh();
    if (useUI.getState().designId === deleteTarget.id) setDesignId(null);
    setDeleteTarget(null);
  };

  const empty = async () => {
    await emptyArchive();
    await refresh();
    setEmptyOpen(false);
  };

  if (registry.isLoading) return <div className="grid h-full place-items-center text-dim">Loading archive...</div>;

  return (
    <main className="h-full overflow-auto bg-bg px-5 pb-10 pt-5 sm:px-8">
      <div>
        <header className="designer-page-header flex min-h-9 items-center gap-2">
           <button className="flex items-center gap-1.5 text-ink hover:text-accent" style={{ fontSize: "15px", lineHeight: "22.5px", fontWeight: 500 }} onClick={() => setView("home")}><ArrowLeft className="size-3.5" /> My Designs</button>
          <span className="text-dimmer">/</span>
          <h1 className="text-[15px] font-medium">Archive</h1>
          <div className="flex-1" />
          <Button variant="danger" disabled={!archived.length} onClick={() => setEmptyOpen(true)}><Trash2 /> Empty archive</Button>
        </header>
        <section className="mt-6 rounded-[10px] border border-edge bg-panel">
          {archived.length ? archived.map((design) => (
            <div key={design.id} className="flex min-h-14 items-center gap-3 border-b border-edge px-3 last:border-b-0">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: design.color }} />
              <span className="min-w-0 flex-1 truncate text-[13px]">{design.name}</span>
              <span className="hidden text-[11px] text-dimmer sm:inline">{design.boards.length} boards · archived {timeAgo(design.updatedAt)}</span>
              <Button variant="ghost" size="sm" onClick={() => { void patchDesign(design.id, { archived: false }).then(refresh); }}>Restore</Button>
              <Button variant="danger" size="sm" onClick={() => setDeleteTarget(design)}>Delete forever</Button>
            </div>
          )) : (
            <div className="flex min-h-40 flex-col items-center justify-center gap-2 text-dim">
              <Archive className="size-5 text-dimmer" />
              <span>Nothing archived.</span>
            </div>
          )}
        </section>
        <p className="mt-3 text-[11px] text-dimmer">Archived designs are kept until you delete them.</p>
      </div>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete "{deleteTarget?.name}"?</AlertDialogTitle>
          <AlertDialogDescription>This permanently removes the design and all of its boards. This cannot be undone.</AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2"><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction danger onClick={() => void remove()}>Delete forever</AlertDialogAction></div>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={emptyOpen} onOpenChange={setEmptyOpen}>
        <AlertDialogContent>
          <AlertDialogTitle>Empty archive?</AlertDialogTitle>
          <AlertDialogDescription>Permanently delete {archived.length} archived design{archived.length === 1 ? "" : "es"}? This cannot be undone.</AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2"><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction danger onClick={() => void empty()}>Empty archive</AlertDialogAction></div>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
