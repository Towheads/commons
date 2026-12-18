import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commit, sh, tempDir, write } from "./repo.ts";

/** What a member's machine has: git, a POSIX shell with curl, and the basic utilities; gh is a stub. */
const TOOLS = [
  "git",
  "sh",
  "curl",
  "date",
  "tr",
  "sed",
  "grep",
  "wc",
  "cat",
  "mkdir",
  "od",
  "cut",
  "env",
  "head",
  "dirname",
  "basename",
  "rm",
  "ls",
  "sort",
  "uname",
  "mv",
  "cp",
  "tee",
  "id",
  "awk",
];

/** Whether the machine running the tests has curl, which scripts/notes needs and a sandbox links in. */
export const HAS_CURL = spawnSync("sh", ["-c", "command -v curl"]).status === 0;

export interface Sandbox {
  /** The only directory on PATH: symlinks to the tools above and the gh stub. */
  bin: string;
  /** The log of the gh calls the stub did not answer itself. */
  ghLog: string;
  env: Record<string, string>;
}

/** A PATH holding only the member's tools, so any `node`, `npm`, `python3` or `brew` is not found. */
export function sandbox(login = "newcomer"): Sandbox {
  const root = tempDir();
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const tool of TOOLS) {
    const found = spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
    if (found.startsWith("/")) symlinkSync(found, join(bin, tool));
  }
  const ghLog = join(root, "gh.log");
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh
case "$*" in
  "auth status") exit 0 ;;
  "api user --jq .login") echo ${login} ;;
  "api user --jq .id") echo 4242 ;;
  *) echo "$*" >>"${ghLog}" ;;
esac
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  const home = join(root, "home");
  mkdirSync(home);
  return {
    bin,
    ghLog,
    env: { PATH: bin, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
  };
}

/** Runs `script` with `sh -eu -c` in `cwd` with only the sandbox's PATH, plus `vars`. */
export function runIn(sb: Sandbox, cwd: string, script: string, vars: Record<string, string> = {}) {
  const r = spawnSync("/bin/sh", ["-eu", "-c", script], {
    cwd,
    encoding: "utf8",
    env: { ...sb.env, ...vars },
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

const MEMBER_PATHS = ["scripts/notes", "package.json", "onboarding", "board", "wiki", ".gitignore"];

/**
 * An origin holding what a member's clone holds (copied from this checkout's working tree, so an
 * uncommitted change is tested too), and a fresh `git clone` of it.
 */
export function freshClone(): { origin: string; clone: string } {
  const origin = tempDir();
  sh(origin, "git", ["init", "-q", "-b", "main"]);
  for (const p of MEMBER_PATHS) {
    mkdirSync(join(origin, p, ".."), { recursive: true });
    cpSync(join(process.cwd(), p), join(origin, p), { recursive: true });
  }
  commit(origin, "the clone");
  const parent = tempDir();
  sh(parent, "git", ["clone", "-q", origin, "clone"]);
  return { origin, clone: join(parent, "clone") };
}

/** Adds a commit to the origin that a clone made earlier is then behind. */
export function advance(origin: string, files: Record<string, string>): void {
  write(origin, files);
  commit(origin, "later");
}
