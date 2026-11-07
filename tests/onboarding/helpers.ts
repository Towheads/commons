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

/** A clone holding the real scripts/setup, a PATH of stubs only, and a fresh home. */
export function sandbox(opts: Opts = {}) {
  const o: Required<Opts> = {
    have: ALL,
    nodeVersion: "v22.20.0",
    ghLoggedIn: true,
    ghLogin: "ann-lee",
    brewNode: "v22.20.0",
    ...opts,
  };
  const clone = join(tempDir(), "clone");
  mkdirSync(join(clone, "scripts"), { recursive: true });
  cpSync(join(ROOT, "scripts/setup"), join(clone, "scripts/setup"));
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
    writeFileSync(file, `#!/bin/sh\n${logLine}\n${body(name, o, prefix)}\n`);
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
