import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { gateSteps, runSteps, type Tool } from "./gate.ts";
import { git } from "./git.ts";

const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).stdout.trim();

const tool: Tool = (name, args) => () => {
  const r = spawnSync(join(root, "node_modules", ".bin", name), args, {
    cwd: root,
    stdio: "inherit",
  });
  return r.status === 0 ? [] : [`${name}: failed (see its output above)`];
};

const ok = runSteps(
  gateSteps(root, tool, process.env),
  (line) => console.log(line),
  (line) => console.error(line),
);
if (!ok) process.exit(1);
