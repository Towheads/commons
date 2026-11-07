import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { STATE_FILE } from "../../src/state/state.ts";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

test("git check-ignore holds for .commons/state.json", () => {
  const r = spawnSync("git", ["check-ignore", "-q", STATE_FILE], { cwd: repoRoot });
  expect(r.status).toBe(0);
});
