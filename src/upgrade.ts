// Self-upgrade: pull latest into ~/.designer and recompile.
// Returns true on success; on failure the CLI prints agent instructions.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const INSTALL_DIR = process.env.DESIGNER_HOME ?? join(homedir(), ".designer");

export const INSTALL_HELP =
  "curl -fsSL https://raw.githubusercontent.com/westbrookdaniel/designer/main/install.sh | bash\ninstalls to ~/.designer and puts the binary on your PATH.";

function run(cmd: string[], label: string): boolean {
  console.log(`→ ${label}…`);
  const proc = Bun.spawnSync([cmd[0], ...cmd.slice(1)], {
    cwd: INSTALL_DIR,
    stdout: "inherit",
    stderr: "inherit",
  });
  return proc.exitCode === 0;
}

export async function runUpgrade(): Promise<boolean> {
  if (!existsSync(join(INSTALL_DIR, ".git"))) {
    console.error(`no designer installation found at ${INSTALL_DIR}`);
    console.error(`install first:\n  ${INSTALL_HELP}\n`);
    return false;
  }
  const steps: Array<[string[], string]> = [
    [["git", "-C", INSTALL_DIR, "pull", "--ff-only"], "pulling latest"],
    [["bun", "install", "--cwd", INSTALL_DIR], "installing deps"],
    [["bun", "run", "build", "--cwd", INSTALL_DIR], "compiling binary"],
  ];
  for (const [cmd, label] of steps) {
    if (!run(cmd, label)) {
      console.error(`\n✗ upgrade failed at: ${cmd.join(" ")}`);
      return false;
    }
  }
  console.log(`\n✓ upgraded. restart any running server; binary at ${join(INSTALL_DIR, "designer")}`);
  return true;
}
