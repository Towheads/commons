import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tempDir } from "../helpers/repo.ts";

const ROOT = new URL("../..", import.meta.url).pathname;

export interface Opts {
  /** Commands present on PATH. */
  have?: string[];
  nodeVersion?: string;
  ghLoggedIn?: boolean;
  ghLogin?: string;
  /** The version of node that `brew install node@22` provides. */
  brewNode?: string;
  /** Command lines that exit 1, each matched as a prefix of the stub's name and arguments. */
  failing?: string[];
}

const ALL = ["git", "gh", "node", "npm", "brew", "claude", "codex"];

/** What each stub does after logging its call; `$LOG` is the shared call log. */
function body(name: string, o: Required<Opts>, prefix: string): string {
  switch (name) {
    case "node":
      return `[ "$1" = "--version" ] && echo ${o.nodeVersion}\nexit 0`;
    case "gh":
      return [
        `[ "$1" = "auth" ] && exit ${o.ghLoggedIn ? 0 : 1}`,
        `[ "$1" = "api" ] && echo ${o.ghLogin}`,
        "exit 0",
      ].join("\n");
    case "npm":
      return 'echo "cwd=$(pwd) PATH=$PATH" >> "$LOG.npm"\nexit 0';
    case "brew":
      return [
        `[ "$1" = "--prefix" ] && { echo ${prefix}; exit 0; }`,
        `if [ "$1" = "install" ]; then mkdir -p ${prefix}/bin`,
        `printf '#!/bin/sh\\necho ${o.brewNode}\\n' > ${prefix}/bin/node; chmod +x ${prefix}/bin/node; fi`,
        "exit 0",
      ].join("\n");
    default:
      return "exit 0";
  }
}

/** Lines making the stub exit 1 when its command line starts with one of `o.failing`. */
function failure(name: string, o: Required<Opts>): string {
  const cases = o.failing.filter((f) => f.split(" ")[0] === name);
  if (cases.length === 0) return "";
  const arms = cases.map((f) => `  "${f} "*) exit 1 ;;`).join("\n");
  return `case "${name} $* " in\n${arms}\nesac\n`;
}

/**
 * A clone holding the real scripts/setup, a PATH of stubs only, and a fresh home. With `existing`,
 * the clone is that already-made one (a real `git clone`) and nothing is copied into it.
 */
export function sandbox(opts: Opts = {}, existing?: string) {
  const o: Required<Opts> = {
    have: ALL,
    nodeVersion: "v22.20.0",
    ghLoggedIn: true,
    ghLogin: "ann-lee",
    brewNode: "v22.20.0",
    failing: [],
    ...opts,
  };
  const clone = existing ?? join(tempDir(), "clone");
  if (existing === undefined) {
    mkdirSync(join(clone, "scripts"), { recursive: true });
    cpSync(join(ROOT, "scripts/setup"), join(clone, "scripts/setup"));
  }
  const dir = tempDir();
  const log = join(dir, "calls");
  const prefix = join(dir, "brew-node22");
  const tools = join(dir, "tools");
  mkdirSync(tools);
  for (const t of ["dirname", "mkdir", "chmod"]) {
    const found = spawnSync("sh", ["-c", `command -v ${t}`], { encoding: "utf8" }).stdout.trim();
    symlinkSync(found, join(tools, t));
  }
  const bin = join(dir, "bin");
  mkdirSync(bin);
  for (const name of o.have) {
    const file = join(bin, name);
    const logLine = `printf '%s' ${name} >> "$LOG"; for a in "$@"; do printf ' %s' "$a" >> "$LOG"; done; echo >> "$LOG"`;
    writeFileSync(file, `#!/bin/sh\n${logLine}\n${failure(name, o)}${body(name, o, prefix)}\n`);
    chmodSync(file, 0o755);
  }
  const env = { PATH: `${bin}:${tools}`, HOME: tempDir(), LOG: log };
  const run = (...args: string[]) =>
    spawnSync(join(clone, "scripts/setup"), args, { env, encoding: "utf8" });
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  const npmCalls = () => readFileSync(`${log}.npm`, "utf8");
  const nodePath = join(bin, "node");
  return { clone, prefix, nodePath, run, calls, npmCalls };
}
