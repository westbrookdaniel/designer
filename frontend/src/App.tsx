import { useEffect } from "react";
import { useUI } from "./lib/store";
import { readRoute } from "./lib/router";
import { useRegistry } from "./lib/queries";
import HomeView from "./components/views/HomeView";
import ArchiveView from "./components/views/ArchiveView";
import EditorView from "./components/views/EditorView";
import CommandPalette from "./components/CommandPalette";

export default function App() {
  const view = useUI((s) => s.view);
  const designId = useUI((s) => s.designId);
  const setView = useUI((s) => s.setView);
  const applyRoute = useUI((s) => s.applyRoute);
  const registry = useRegistry();
  const currentDesign = registry.data?.find((design) => design.id === designId);

  useEffect(() => {
    document.title = view === "editor" && currentDesign ? `${currentDesign.name} · designer` : "designer";
  }, [currentDesign, view]);

  useEffect(() => {
    const onPopState = () => applyRoute(readRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [applyRoute]);

  useEffect(() => {
    if (!registry.data || view !== "editor" || !designId) return;
    if (!registry.data.some((design) => design.id === designId)) {
      applyRoute({ view: "home", designId: null });
      window.history.replaceState({}, "", "/");
    }
  }, [applyRoute, designId, registry.data, view]);

  // global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing =
        (e.target as HTMLElement)?.isContentEditable ||
        ["INPUT", "TEXTAREA"].includes((e.target as HTMLElement)?.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        useUI.getState().setPaletteOpen(true);
        return;
      }
      if (typing) return;
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        useUI.getState().setView("archive");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="h-full">
      {view === "home" && <HomeView onOpenArchive={() => setView("archive")} />}
      {view === "archive" && <ArchiveView />}
      {view === "editor" && <EditorView designs={registry.data ?? []} />}
      <CommandPalette designs={registry.data ?? []} />
    </div>
  );
}
