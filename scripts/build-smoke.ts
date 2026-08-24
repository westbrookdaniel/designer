import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "designer-build-"));
const port = 45_000 + Math.floor(Math.random() * 500);
const binary = join(process.cwd(), "designer");
const child = Bun.spawn([binary, "serve", "--port", String(port)], {
  cwd: root,
  stdout: "ignore",
  stderr: "pipe",
});

try {
  let response: Response | null = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      response = await fetch(`http://127.0.0.1:${port}/`);
      break;
    } catch {
      await Bun.sleep(50);
    }
  }
  if (!response || !response.ok) throw new Error("compiled server did not start");

  const html = await response.text();
  const cssPath = html.match(/href="([^"]+\.css)"/)?.[1];
  if (!cssPath) throw new Error("compiled page did not reference CSS");
  const css = await (await fetch(`http://127.0.0.1:${port}${cssPath}`)).text();
  for (const rule of [".flex", ".bg-panel", ".designer-viewport"]) {
    if (!css.includes(rule)) throw new Error(`compiled CSS is missing ${rule}`);
  }
} finally {
  child.kill();
  await child.exited;
  rmSync(root, { recursive: true, force: true });
}
