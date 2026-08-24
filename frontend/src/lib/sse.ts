// Single SSE subscription with an emitter. Origin-tagged events from this
// tab are filtered here so no consumer ever sees its own echo.

import { SESSION } from "./api";

export type ServerEvent =
  | { type: "design"; canvas: string; origin?: string }
  | { type: "board"; canvas: string; file: string; origin?: string }
  | { type: "registry"; origin?: string }
  | { type: "resync" };

type Listener = (e: ServerEvent) => void;

const listeners = new Set<Listener>();
let es: EventSource | null = null;
let hasConnected = false;

export function onServerEvent(fn: Listener): () => void {
  listeners.add(fn);
  connect();
  return () => {
    listeners.delete(fn);
    if (!listeners.size && es) {
      es.close();
      es = null;
      hasConnected = false;
    }
  };
}

function connect() {
  if (es) return;
  es = new EventSource("/api/events");
  es.onopen = () => {
    if (hasConnected) for (const fn of listeners) fn({ type: "resync" });
    hasConnected = true;
  };
  es.onerror = () => {
    // EventSource retries the same object; retain the fact that it connected
    // once so the next successful open triggers a state resync.
  };
  es.onmessage = (ev) => {
    let msg: ServerEvent;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if ("origin" in msg && msg.origin === SESSION) return; // our own echo
    for (const fn of listeners) fn(msg);
  };
}
