// Watches the project directory and emits designer events for *external*
// changes only. Self-writes are detected by comparing content hashes against
// what store.ts recorded — no timing windows, no suppression flags.

import { watch } from "node:fs";
import { join } from "node:path";
import { changedExternally, projectRoot, registryFile } from "./store";

export type WatchEvent =
  | { type: "design"; canvas: string }
  | { type: "board"; canvas: string; file: string }
  | { type: "registry" };

export function startWatcher(emit: (e: WatchEvent) => void): void {
  try {
    const root = projectRoot();
    const pending = new Map<string, number>(); // path -> mtimeMs at last seen change
    let timer: ReturnType<typeof setTimeout> | null = null;

    watch(root, { recursive: true }, (_e, filename) => {
      if (!filename) return;
      pending.set(filename, Date.now());
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => flush(pending, emit), 120);
    });
  } catch (err) {
    console.error("[designer] watcher failed:", err);
  }
}

function flush(
  pending: Map<string, number>,
  emit: (e: WatchEvent) => void
): void {
  const events = new Map<string, WatchEvent>();

  for (const path of pending.keys()) {
    // registry.json is written as part of design saves too; a single registry
    // event covers it for clients.
    if (path === "registry.json" || path.endsWith(".tmp-" + process.pid)) {
      events.set("registry", { type: "registry" });
      continue;
    }
    const m = path.match(/^canvases\/([^\/]+)\/(.+)$/);
    if (!m) continue;
    const [, canvasId, rest] = m;

    const abs = join(projectRoot(), path);
    if (!changedExternally(abs)) continue;

    if (rest === "design.json") {
      events.set(`design:${canvasId}`, { type: "design", canvas: canvasId });
    } else if (rest.startsWith("boards/")) {
      const file = rest.slice("boards/".length);
      events.set(`board:${canvasId}:${file}`, { type: "board", canvas: canvasId, file });
    }
  }

  pending.clear();
  for (const e of events.values()) emit(e);
}
