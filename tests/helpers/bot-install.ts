import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { PLIST } from "../../src/bot/service.ts";
import { ROOT, stubBin } from "../daemon/helpers.ts";
import { sampleConfig } from "./bot.ts";
import { tempDir } from "./repo.ts";

export const TOKEN = "ghp_fake0123456789tokentext";
export const TOKEN_ENV = "COMMONS_BOT_TOKEN";

/**
 * A `security` that keeps the one generic-password entry in a file: `find-generic-password` prints
 * it (exit 44 when absent) and `-i` reads `add-generic-password ... -w <token>` lines from stdin.
 * Its arguments and its stdin are recorded. `lock()` makes it answer as a keychain locked to the session.
 */
function stubSecurity() {
  const dir = tempDir();
  const bin = join(dir, "security");
  writeFileSync(
    bin,
    `#!/bin/sh
d='${dir}'
for a in "$@"; do printf '%s\\n' "$a" >> "$d/args"; done
printf -- '--\\n' >> "$d/args"
if [ -e "$d/locked" ]; then
  # A login keychain locked to this session: a read exits 36; a write through -i exits 0 with the
  # -25308 error on stderr and stores nothing.
  case "$1" in
    find-generic-password) echo "security: SecKeychainSearchCopyNext: User interaction is not allowed." >&2; exit 36 ;;
    -i)
      while IFS= read -r line; do printf '%s\\n' "$line" >> "$d/stdin"; done
      echo "security: SecKeychainItemCreateFromContent (<default>): User interaction is not allowed." >&2
      echo "add-generic-password: returned -25308" >&2 ;;
  esac
  exit 0
fi
case "$1" in
  find-generic-password)
    [ -e "$d/entry" ] || { echo "The specified item could not be found in the keychain." >&2; exit 44; }
    cat "$d/entry" ;;
  -i)
    while IFS= read -r line; do
      printf '%s\\n' "$line" >> "$d/stdin"
      case "$line" in add-generic-password*) printf '%s\\n' "\${line##* -w }" > "$d/entry" ;; esac
    done ;;
  *) exit 1 ;;
esac
`,
  );
  chmodSync(bin, 0o755);
  const read = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
  return {
    dir,
    args: () => read("args"),
    stdin: () => read("stdin"),
    /** The token as stored, without its newline; undefined when there is no entry. */
    entry: () => (existsSync(join(dir, "entry")) ? read("entry").replace(/\n$/, "") : undefined),
    store: (token: string) => writeFileSync(join(dir, "entry"), `${token}\n`),
    remove: () => rmSync(join(dir, "entry"), { force: true }),
    /** Locks the keychain to this session, as an SSH session finds the login keychain. */
    lock: () => writeFileSync(join(dir, "locked"), ""),
  };
}

/**
 * A clone holding the real scripts and bot code (and, unless `modules` is false, the real
 * node_modules), a private clone with a rulebook, a fresh home, a `security` holding the token and
 * a `launchctl` that records its calls. `TOKEN_ENV` is set in the shell too, as a stale value.
 */
export function setup(name = "clone", launchctlExit = 0, modules = true) {
  const clone = join(tempDir(), name);
  mkdirSync(clone, { recursive: true });
  cpSync(join(ROOT, "scripts"), join(clone, "scripts"), { recursive: true });
  cpSync(join(ROOT, "src"), join(clone, "src"), { recursive: true });
  cpSync(join(ROOT, "package.json"), join(clone, "package.json"));
  if (modules) symlinkSync(join(ROOT, "node_modules"), join(clone, "node_modules"));
  const priv = join(tempDir(), "commons-private");
  mkdirSync(join(priv, "rulebook"), { recursive: true });
  writeFileSync(join(priv, "rulebook", "limits.json"), '{"postsPerDay":3}');
  const configPath = join(tempDir(), "bot.json");
  const writeConfig = (over: Record<string, unknown> = {}) =>
    writeFileSync(
      configPath,
      JSON.stringify({ ...sampleConfig(priv, join(tempDir(), "decisions.jsonl")), ...over }),
    );
  writeConfig();
  const home = tempDir();
  const launchctl = stubBin("launchctl", launchctlExit);
  const security = stubSecurity();
  security.store(TOKEN);
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${launchctl.dir}:${security.dir}:${process.env["PATH"]}`,
    [TOKEN_ENV]: "stale-shell-value",
  };
  const run = (
    script: string,
    args: string[],
    over: Record<string, string> = {},
    cwd: string = clone,
    input?: string,
  ) => {
    const e = { ...env, ...over };
    for (const k of Object.keys(e)) if (e[k] === "") delete e[k];
    return spawnSync(join(clone, "scripts", script), args, {
      env: e,
      encoding: "utf8",
      cwd,
      ...(input === undefined ? {} : { input }),
    });
  };
  const plist = join(home, PLIST);
  const calls = () => (existsSync(launchctl.calls) ? readFileSync(launchctl.calls, "utf8") : "");
  /** Puts a directory first on the PATH every later `run` uses. */
  const prependPath = (dir: string) => {
    env["PATH"] = `${dir}:${env["PATH"]}`;
  };
  return { clone, home, priv, configPath, writeConfig, run, plist, calls, security, prependPath };
}

export type Setup = ReturnType<typeof setup>;

/** Every file under a directory. */
export function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
}

export const uid = () => spawnSync("id", ["-u"], { encoding: "utf8" }).stdout.trim();
