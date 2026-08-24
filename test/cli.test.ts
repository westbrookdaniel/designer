import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const project = mkdtempSync(join(tmpdir(), "designer-cli-"));
const cli = join(process.cwd(), "src", "cli.ts");
const port = 46_000 + Math.floor(Math.random() * 500);
const url = `http://localhost:${port}`;
let server: ReturnType<typeof Bun.spawn>;

async function runCli(...args: string[]): Promise<{ code: number; output: string }> {
  const child = Bun.spawn(["bun", "run", cli, ...args], { cwd: project, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, output: stdout + stderr };
}

beforeAll(async () => {
  server = Bun.spawn(["bun", "run", cli, "serve", "--port", String(port)], {
    cwd: project,
    stdout: "ignore",
    stderr: "pipe",
  });
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      if ((await fetch(`${url}/api/registry`)).ok) return;
    } catch {
      await Bun.sleep(50);
    }
  }
  throw new Error("CLI test server did not start");
});

afterAll(async () => {
  server.kill();
  await server.exited;
});

describe("cli", () => {
  test("mutations use the server and accept flexible flag forms", async () => {
    const board = await runCli("new", "--w=1200", "--h", "800", "Pricing", "-d", "Getting started", "--url", url);
    expect(board.code).toBe(0);

    const note = await runCli("note", "--x", "0", "--y=0", "Zero", "position", "-d", "getting-started", "--url", url);
    expect(note.code).toBe(0);

    const design = await (await fetch(`${url}/api/layout?design=getting-started`)).json();
    expect(design.boards[0].w).toBe(1200);
    expect(design.notes.some((item: { text: string; x: number; y: number }) => item.text === "Zero position" && item.x === 0 && item.y === 0)).toBe(true);
  });

  test("reports a clear error when mutations have no server", async () => {
    const result = await runCli("new", "Offline", "--url", "http://localhost:1");
    expect(result.code).toBe(1);
    expect(result.output).toContain("designer serve is required");
  });
});
