import type { View } from "./store";

export interface AppRoute {
  view: View;
  designId: string | null;
}

export function readRoute(): AppRoute {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/archive") return { view: "archive", designId: null };
  const match = path.match(/^\/design\/([^/]+)$/);
  if (match) {
    try {
      return { view: "editor", designId: decodeURIComponent(match[1]) };
    } catch {
      return { view: "home", designId: null };
    }
  }
  return { view: "home", designId: null };
}

export function pushRoute(route: AppRoute): void {
  const path = route.view === "archive"
    ? "/archive"
    : route.view === "editor" && route.designId
      ? `/design/${encodeURIComponent(route.designId)}`
      : "/";
  if (window.location.pathname !== path) window.history.pushState({}, "", path);
}
