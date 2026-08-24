// Dev-only server: serves the React frontend with HMR on :4518 and proxies
// /api + /boards to the real server on :4517 so fetches stay same-origin.
import index from "./frontend/index.html";

const UPSTREAM = "http://localhost:4517";

Bun.serve({
  port: Number(process.env.FRONTEND_PORT || 4518),
  routes: { "/": index },
  development: { hmr: true, console: true },
  async fetch(req) {
    const url = new URL(req.url);
    const upstream = new URL(url.pathname + url.search, UPSTREAM);
    return fetch(upstream, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      // @ts-expect-error duplex needed for streaming request bodies
      duplex: "half",
    });
  },
});

console.log(`frontend dev server on http://localhost:${process.env.FRONTEND_PORT || 4518} → ${UPSTREAM}`);
