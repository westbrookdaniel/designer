// Watches the project directory and emits designer events for *external*
// changes only. Self-writes are detected by comparing content hashes against
// what store.ts recorded — no timing windows, no suppression flags.

import { watch } from "node:fs";
import { join } from "node:path";
import { changedExternally, projectRoot, registryFile } from "./store";

export type WatchEvent = {
  type: "design" | "board" | "registry";
  canvas?: string;
  file?: string;
  /** set by mutation handlers so clients can ignore their own echo */
  origin?: string;
};

export function startWatcher(emit: (e: WatchEvent) => void): void {
  try {
    const root = projectRoot();
    const pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;

    watch(root, { recursive: true }, (_e, filename) => {
      if (!filename) return; // unnamed events can't be mapped to a path
      pending.add(filename);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => flush(pending, emit), 120);
    });
  } catch (err) {
    console.error("[designer] watcher failed:", err);
  }
}

function flush(pending: Set<string>, emit: (e: WatchEvent) => void): void {
  const events = new Map<string, WatchEvent>();

  for (const path of pending) {
    // atomic writes flash tmp files past the watcher — never events
    if (path.includes(".tmp-")) continue;

    if (path === "registry.json") {
      if (changedExternally(registryFile())) {
        events.set("registry", { type: "registry" });
      }
      continue;
    }

    // paths look like canvases/<id>/boards/<file>.html or canvases/<id>/design.json
    const m = path.match(/^canvases\/([^\/]+)\/(.+)$/);
    if (!m) continue;
    const [, canvasId, rest] = m;

    const abs = join(projectRoot(), path);
    if (!changedExternally(abs)) continue; // our own write

    if (rest === "design.json") {
      events.set(`design:${canvasId}`, { type: "design", canvas: canvasId });
    } else if (rest.startsWith("boards/")) {
      const file = rest.slice("boards/".length);
      if (file) events.set(`board:${canvasId}:${file}`, { type: "board", canvas: canvasId, file });
    }
  }

  pending.clear();
  for (const e of events.values()) emit(e);
}
