import type { View } from "./store";

export interface AppRoute {
  view: View;
  canvasId: string | null;
}

export function readRoute(): AppRoute {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/archive") return { view: "archive", canvasId: null };
  const match = path.match(/^\/canvas\/([^/]+)$/);
  if (match) {
    try {
      return { view: "editor", canvasId: decodeURIComponent(match[1]) };
    } catch {
      return { view: "home", canvasId: null };
    }
  }
  return { view: "home", canvasId: null };
}

export function pushRoute(route: AppRoute): void {
  const path = route.view === "archive"
    ? "/archive"
    : route.view === "editor" && route.canvasId
      ? `/canvas/${encodeURIComponent(route.canvasId)}`
      : "/";
  if (window.location.pathname !== path) window.history.pushState({}, "", path);
}
