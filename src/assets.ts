// Frontend assets are imported as text so they get embedded into the
// compiled binary (bun build --compile). In dev they are read at startup.
import indexHtmlRaw from "../public/index.html" with { type: "text" };
const indexHtml = indexHtmlRaw as unknown as string;
import appJs from "../public/app.js" with { type: "text" };
// @ts-expect-error css text import
import styleCss from "../public/style.css" with { type: "text" };
import lucideJs from "../public/vendor/lucide.min.js" with { type: "text" };

export const ASSETS: Record<string, { body: string; type: string }> = {
  "/": { body: indexHtml, type: "text/html; charset=utf-8" },
  "/index.html": { body: indexHtml, type: "text/html; charset=utf-8" },
  "/app.js": { body: appJs, type: "text/javascript; charset=utf-8" },
  "/style.css": { body: styleCss, type: "text/css; charset=utf-8" },
  "/vendor/lucide.min.js": { body: lucideJs, type: "text/javascript; charset=utf-8" },
};
