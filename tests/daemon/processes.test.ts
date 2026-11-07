import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { ROOT } from "./helpers.ts";

const ENTRY = join(ROOT, "src/daemon/main.ts");
const SPAWNS =
  /(?:(?<![.\w])exec|\b(?:spawn|spawnSync|execSync|execFile|execFileSync|fork))\s*\(\s*([^,)]*)/g;
const IMPORTS = /(?:from|import)\s*\(?\s*"(\.[^"]+)"/g;

/** Every file the daemon's entry point reaches through relative imports, itself included. */
function reached(): string[] {
  const todo = [ENTRY];
  const seen = new Set<string>();
  for (let file = todo.pop(); file !== undefined; file = todo.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(IMPORTS)) todo.push(resolve(dirname(file), m[1] ?? ""));
  }
  return [...seen];
}

describe("the daemon never launches an agent", () => {
  test("the code it reaches starts no process other than git and osascript", () => {
    const started = new Set<string>();
    for (const file of reached()) {
      for (const m of readFileSync(file, "utf8").matchAll(SPAWNS)) started.add(m[1] ?? "");
    }
    expect([...started].sort()).toEqual(['"git"', '"osascript"']);
  });

  test("only the notifier starts osascript, and nothing in src/daemon imports child_process but it", () => {
    const dir = join(ROOT, "src/daemon");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    const importing = files.filter((f) =>
      /child_process|node:worker_threads|\bWorker\b/.test(readFileSync(join(dir, f), "utf8")),
    );
    expect(importing).toEqual(["notify.ts"]);
    expect(readFileSync(join(dir, "notify.ts"), "utf8").match(SPAWNS)).toHaveLength(1);
  });

  test("the scan sees a spawn: a dynamic command would be caught", () => {
    const sample = 'spawnSync(cmd, ["x"]); execFile("claude")';
    expect([...sample.matchAll(SPAWNS)].map((m) => m[1])).toEqual(["cmd", '"claude"']);
  });
});
