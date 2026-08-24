// UI-only state. Server data lives in React Query; the doc working-set
// lives in the canvas engine. This store is chrome-only.

import { create } from "zustand";
import { pushRoute, readRoute, type AppRoute } from "./router";

export type View = "editor" | "home" | "archive";

interface UIState {
  view: View;
  designId: string | null;
  selectedId: string | null;
  zoom: number;
  renamingId: string | null;
  paletteOpen: boolean;
  setView: (v: View) => void;
  setDesignId: (id: string | null) => void;
  setSelected: (id: string | null) => void;
  setZoom: (z: number) => void;
  setRenaming: (id: string | null) => void;
  setPaletteOpen: (open: boolean) => void;
  applyRoute: (route: AppRoute) => void;
}

const initialRoute = readRoute();

export const useUI = create<UIState>((set, get) => ({
  view: initialRoute.view,
  designId: initialRoute.designId,
  selectedId: null,
  zoom: 1,
  renamingId: null,
  paletteOpen: false,
  setView: (view) => {
    const designId = get().designId;
    set({ view });
    pushRoute({ view, designId });
  },
  setDesignId: (designId) => {
    if (designId) localStorage.setItem("designer.design", designId);
    set({ designId, selectedId: null });
    if (designId && get().view === "editor") pushRoute({ view: "editor", designId });
  },
  setSelected: (selectedId) => set({ selectedId }),
  setZoom: (zoom) => set({ zoom: Math.round(zoom * 100) / 100 }),
  setRenaming: (renamingId) => set({ renamingId }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  applyRoute: ({ view, designId }) => set({ view, designId, selectedId: null }),
}));

/** Persisted UI preference (sort mode, layout mode, last design…). */
export function localPref<T extends string>(key: string, initial: T) {
  const get = (): T => (localStorage.getItem(`designer.${key}`) as T) ?? initial;
  const set = (v: T) => {
    localStorage.setItem(`designer.${key}`, v);
    return v;
  };
  return { get, set };
}
