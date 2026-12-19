import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { tempDir, write } from "./repo.ts";

/** A made-up machine for scripts/cleanroom: a real HOME full of config, and fake claude, gh, docker. */
export interface Machine {
  /** The fake `claude`, `gh` and `docker`, first on PATH. */
  bin: string;
  /** The machine's own HOME, which the clean room must never write under. */
  home: string;
  /** Where the clean room's temporary folder goes. */
  tmp: string;
  /** Each fake records one JSON line per call here. */
  log: string;
  env: Record<string, string>;
}

/** What a fake records: its name, arguments, folder and the environment the clean room controls. */
export interface Call {
  tool: string;
  args: string[];
  pwd: string;
  HOME: string;
  CLAUDE_CONFIG_DIR: string;
  GH_CONFIG_DIR: string;
  GH_TOKEN: string;
  GITHUB_TOKEN: string;
  GH_ENTERPRISE_TOKEN: string;
  ANTHROPIC_API_KEY: string;
  XDG_CONFIG_HOME: string;
  XDG_DATA_HOME: string;
  XDG_STATE_HOME: string;
  XDG_CACHE_HOME: string;
}

/** The XDG base folders, which the machine points into its own HOME and the room must redirect. */
export const XDG = [
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
] as const;

const VARS = [
  "HOME",
  "CLAUDE_CONFIG_DIR",
  "GH_CONFIG_DIR",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "ANTHROPIC_API_KEY",
  ...XDG,
];

/** A fake that logs its call as JSON (and what `docker build` reads on stdin), then runs `extra`. */
function fake(tool: string, log: string, extra: string): string {
  const fields = VARS.map((v) => `"${v}": "%s"`).join(", ");
  const values = VARS.map((v) => `"\${${v}:-}"`).join(" ");
  return `#!/bin/sh
args=""
for a in "$@"; do args="$args\${args:+, }\\"$a\\""; done
if [ "${tool}" = docker ] && [ "\${1:-}" = build ]; then cat >"${log}.stdin"; fi
printf '{"tool": "${tool}", "args": [%s], "pwd": "%s", ${fields}}\\n' "$args" "$(pwd)" ${values} >>"${log}"
${extra}
`;
}

/** A machine whose HOME holds hooks, an MCP server, a gh login and a git identity. */
export function machine(): Machine {
  const root = tempDir();
  const bin = join(root, "bin");
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  const log = join(root, "calls.log");
  for (const d of [bin, home, tmp]) mkdirSync(d);
  write(home, {
    ".claude/settings.json": '{"hooks": {"PreToolUse": [{"matcher": "Bash"}]}}\n',
    ".claude/CLAUDE.md": "Travis's global instructions\n",
    ".claude.json": '{"mcpServers": {"temperloop": {}}}\n',
    ".config/gh/hosts.yml": "github.com:\n  user: travis\n",
    ".gitconfig": "[user]\n  name = Travis\n  email = travis@example.com\n",
    "dev/commons/.commons/notes.json": '{"level": "reading"}\n',
  });
  // The fake session writes where a real one would: its config folder, HOME and the clone.
  const claude = fake(
    "claude",
    log,
    'echo session >"$CLAUDE_CONFIG_DIR/session"\necho seen >"$HOME/.claude.json"\nmkdir -p .commons\nexit "${FAKE_CLAUDE_EXIT:-0}"',
  );
  // Logged in only where the real login lives: the machine's own gh config.
  const gh = fake(
    "gh",
    log,
    `[ "$1 $2" = "auth status" ] && [ -f "\${GH_CONFIG_DIR:-$HOME/.config/gh}/hosts.yml" ] && exit 0\nexit 1`,
  );
  // FAKE_DOCKER_BUILD_EXIT and FAKE_DOCKER_RUN_EXIT make a build or a run fail.
  const docker = fake(
    "docker",
    log,
    '[ "$1" = build ] && exit "${FAKE_DOCKER_BUILD_EXIT:-0}"\nexit "${FAKE_DOCKER_RUN_EXIT:-0}"',
  );
  for (const [name, text] of [
    ["claude", claude],
    ["gh", gh],
    ["docker", docker],
  ] as const) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  return {
    bin,
    home,
    tmp,
    log,
    env: {
      PATH: `${bin}:${process.env["PATH"] ?? ""}`,
      HOME: home,
      TMPDIR: tmp,
      GIT_CONFIG_NOSYSTEM: "1",
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      XDG_CACHE_HOME: join(home, ".cache"),
    },
  };
}

/**
 * Takes `tool` off the machine: its fake is removed and PATH becomes the fakes' folder alone, with
 * links to the few system tools the script needs, so no real `claude` or `docker` can stand in.
 */
export function without(m: Machine, tool: "claude" | "docker"): void {
  unlinkSync(join(m.bin, tool));
  for (const name of ["dirname", "mktemp", "mkdir", "git", "id", "cat"]) {
    const found = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim();
    if (found) symlinkSync(found, join(m.bin, name));
  }
  m.env["PATH"] = m.bin;
}

/** Runs scripts/cleanroom on the machine with `args`, plus `env` on top of the machine's. */
export function cleanroom(m: Machine, args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(join(process.cwd(), "scripts", "cleanroom"), args, {
    encoding: "utf8",
    env: { ...m.env, ...env },
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

/** The calls the fakes recorded, in order. */
export function calls(m: Machine): Call[] {
  let text = "";
  try {
    text = readFileSync(m.log, "utf8");
  } catch {
    return [];
  }
  return text
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Call);
}

/** What the fake `docker build` read on its stdin, or undefined when it never ran. */
export function built(m: Machine): string | undefined {
  try {
    return readFileSync(`${m.log}.stdin`, "utf8");
  } catch {
    return undefined;
  }
}

/** Every file and folder under `dir`, with each file's content and modification time. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const key = relative(dir, p);
      if (e.isDirectory()) {
        out[`${key}/`] = String(statSync(p).mtimeMs);
        walk(p);
      } else {
        out[key] = `${statSync(p).mtimeMs} ${readFileSync(p, "utf8")}`;
      }
    }
  };
  walk(dir);
  return out;
}
