import { testCountFailures } from "./count.ts";
import { type Env, immutableFailures } from "./immutable.ts";
import { lineLimitFailures } from "./limits.ts";
import { repoRuleFailures } from "./rules.ts";

export type Step = [name: string, run: () => string[]];

/** Runs a tool from node_modules/.bin in the repo root; its failure is a message. */
export type Tool = (name: string, args: string[]) => () => string[];

/** The gate, in order: every step `npm run check` runs. */
export function gateSteps(root: string, tool: Tool, env: Env): Step[] {
  return [
    ["biome", tool("biome", ["check"])],
    ["tsc", tool("tsc", ["--noEmit"])],
    ["knip", tool("knip", [])],
    ["vitest", () => testCountFailures(root)],
    ["repo rules", () => repoRuleFailures(root)],
    ["acceptance tests read-only", () => immutableFailures(root, env)],
    ["file length", () => lineLimitFailures(root)],
  ];
}

/** Runs every step, even after a failure; true when none failed. */
export function runSteps(
  steps: Step[],
  out: (line: string) => void,
  err: (line: string) => void,
): boolean {
  let ok = true;
  for (const [name, run] of steps) {
    out(`check: ${name}`);
    for (const message of run()) {
      err(`check: ${message}`);
      ok = false;
    }
  }
  if (ok) out("check: ok");
  return ok;
}
