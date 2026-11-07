import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { testCountFailures } from "./count.ts";
import { git } from "./git.ts";
import { immutableFailures } from "./immutable.ts";
import { lineLimitFailures } from "./limits.ts";
import { repoRuleFailures } from "./rules.ts";

const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).stdout.trim();

/** A tool from node_modules/.bin run in the repo root; a failure is its name. */
function tool(name: string, args: string[]): () => string[] {
  return () => {
    const r = spawnSync(join(root, "node_modules", ".bin", name), args, {
      cwd: root,
      stdio: "inherit",
    });
    return r.status === 0 ? [] : [`${name}: failed (see its output above)`];
  };
}

const steps: Array<[string, () => string[]]> = [
  ["biome", tool("biome", ["check"])],
  ["tsc", tool("tsc", ["--noEmit"])],
  ["knip", tool("knip", [])],
  ["vitest", () => testCountFailures(root)],
  ["repo rules", () => repoRuleFailures(root)],
  ["acceptance tests read-only", () => immutableFailures(root)],
  ["file length", () => lineLimitFailures(root)],
];

let failed = false;
for (const [name, run] of steps) {
  console.log(`check: ${name}`);
  for (const message of run()) {
    console.error(`check: ${message}`);
    failed = true;
  }
}
if (failed) process.exit(1);
console.log("check: ok");
