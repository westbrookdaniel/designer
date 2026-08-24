// Single SSE subscription with an emitter. Origin-tagged events from this
// tab are filtered here so no consumer ever sees its own echo.

import { SESSION } from "./api";

export type ServerEvent =
  | { type: "design"; canvas: string; origin?: string }
  | { type: "board"; canvas: string; file: string; origin?: string }
  | { type: "registry"; origin?: string };

type Listener = (e: ServerEvent) => void;

const listeners = new Set<Listener>();
let es: EventSource | null = null;

export function onServerEvent(fn: Listener): () => void {
  listeners.add(fn);
  connect();
  return () => listeners.delete(fn);
}

function connect() {
  if (es) return;
  es = new EventSource("/api/events");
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
