import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { sh, tempDir } from "../helpers/repo.ts";
import { sandbox } from "../onboarding/helpers.ts";

const ROOT = new URL("../..", import.meta.url).pathname;

interface Registered {
  command: string;
  args: string[];
}

export interface FreshSetup {
  clone: string;
  /** What `claude mcp add` was given after `--`: the server as setup registered it. */
  registered: Registered;
  /** Every stubbed command line setup ran. */
  calls: string[];
}

/**
 * A real `git clone` of this checkout's committed HEAD with the real scripts/setup run in it.
 * The only stand-ins are the commands that reach outside: gh, claude, codex (loggers) and npm
 * (the checkout's node_modules is linked in instead of downloaded). Node is this process's own.
 */
export function freshSetup(login = "newcomer"): FreshSetup {
  const clone = join(tempDir(), "fresh");
  sh(ROOT, "git", ["clone", "-q", ROOT, clone]);
  symlinkSync(join(ROOT, "node_modules"), join(clone, "node_modules"));
  const s = sandbox({ have: ["git", "gh", "npm", "claude"], ghLogin: login }, clone);
  symlinkSync(process.execPath, s.nodePath);
  const r = s.run("--yes");
  if (r.status !== 0) throw new Error(`scripts/setup failed (${r.status}): ${r.stderr}`);
  const add = s.calls().find((c) => c.startsWith("claude mcp add "));
  if (add === undefined) throw new Error("setup never ran claude mcp add");
  const [command, ...args] = (add.split(" commons -- ")[1] ?? "").split(" ");
  if (command === undefined || command === "") throw new Error(`no server in: ${add}`);
  return { clone, registered: { command, args }, calls: s.calls() };
}
