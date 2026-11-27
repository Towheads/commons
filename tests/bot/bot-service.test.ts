import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "vitest";
import { type Setup, setup, TOKEN, TOKEN_ENV } from "../helpers/bot-install.ts";
import { cleanup, tempDir } from "../helpers/repo.ts";

afterEach(cleanup);

/** The program and arguments the plist names, as launchd would exec them. */
function startCommand(s: Setup): string[] {
  const xml = readFileSync(s.plist, "utf8");
  const array = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(xml)?.[1] ?? "";
  return [...array.matchAll(/<string>(.*)<\/string>/g)].map((m) => m[1] as string);
}

/**
 * Runs the plist's start command with an empty environment: only the PATH the plist gives, which
 * here reaches the stubbed `security`, and a preload (so no network is used) that records the
 * first GitHub request's headers and exits.
 */
function start(s: Setup, over: Record<string, string> = {}) {
  s.writeConfig({ stages: ["format"] });
  s.run("bot-install", ["--config", s.configPath]);
  const [program, ...args] = startCommand(s);
  const seen = join(tempDir(), "request.json");
  const preload = join(tempDir(), "preload.mjs");
  writeFileSync(
    preload,
    `import { writeFileSync } from "node:fs";
globalThis.fetch = async (url, init) => {
  writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ url: String(url), headers: init?.headers }));
  process.exit(0);
};
`,
  );
  const r = spawnSync(program as string, args, {
    cwd: s.clone,
    encoding: "utf8",
    env: {
      PATH: `${s.security.dir}:/usr/bin:/bin`,
      NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`,
      ...over,
    },
  });
  const request = existsSync(seen) ? JSON.parse(readFileSync(seen, "utf8")) : undefined;
  return { r, request };
}

describe("the service started by launchd", () => {
  test("gets the token from the keychain with no shell and no token in its environment", () => {
    const s = setup();
    const { r, request } = start(s);
    expect(r.status, r.stderr).toBe(0);
    expect(request.url).toMatch(/^https:\/\/api\.github\.com\//);
    expect(request.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(s.security.args()).toContain("find-generic-password");
  });

  test("a token variable left in the environment does not override the keychain", () => {
    const s = setup();
    const { request } = start(s, { [TOKEN_ENV]: "stale-shell-value" });
    expect(request.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test.each([
    ["missing", (s: Setup) => s.security.remove(), /cannot read the login keychain entry/],
    ["empty", (s: Setup) => s.security.store(""), /holds no token/],
  ])("exits 1 naming the entry, calling GitHub never, when the entry is %s", (_n, arrange, msg) => {
    const s = setup();
    s.writeConfig({ stages: ["format"] });
    s.run("bot-install", ["--config", s.configPath]);
    arrange(s);
    const [program, ...args] = startCommand(s);
    const r = spawnSync(program as string, args, {
      cwd: s.clone,
      encoding: "utf8",
      env: { PATH: `${s.security.dir}:/usr/bin:/bin`, [TOKEN_ENV]: "stale-shell-value" },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(msg);
  });
});
