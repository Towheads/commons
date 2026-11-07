import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { credentialToken, parseGithubRemote, pushCommit } from "../../src/post/gitops.ts";

const UP = { owner: "Towheads", repo: "commons" };

describe("parseGithubRemote", () => {
  test.each([
    ["https://github.com/Towheads/commons", UP],
    ["https://github.com/Towheads/commons.git", UP],
    ["https://github.com/Towheads/commons/", UP],
    ["https://x-access-token@github.com/Towheads/commons.git", UP],
    ["git@github.com:Towheads/commons.git", UP],
    ["ssh://git@github.com/Towheads/commons.git", UP],
    ["/tmp/upstream.git", undefined],
    ["https://example.com/Towheads/commons.git", undefined],
    ["https://github.com/Towheads", undefined],
  ])("%s", (url, want) => {
    expect(parseGithubRemote(url)).toEqual(want);
  });
});

describe("credentialToken", () => {
  let repo: string;
  beforeEach(() => {
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    vi.stubEnv("GIT_ASKPASS", "");
    vi.stubEnv("SSH_ASKPASS", "");
    repo = mkdtempSync(join(tmpdir(), "commons-cred-"));
    spawnSync("git", ["init", "--quiet", repo]);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(repo, { recursive: true, force: true });
  });
  const helper = (script: string) =>
    spawnSync("git", ["config", "credential.helper", `!${script}`], { cwd: repo });

  test("returns the password a helper holds for github.com", () => {
    helper("f() { grep -q '^host=github.com$' && echo username=me; echo password=tok-123; }; f");
    expect(credentialToken(repo)).toBe("tok-123");
  });

  test("returns undefined when the helper holds nothing", () => {
    helper("f() { cat >/dev/null; }; f");
    expect(credentialToken(repo)).toBeUndefined();
  });

  test("returns undefined when git cannot fill a credential", () => {
    expect(credentialToken(repo)).toBeUndefined();
  });
});

describe("pushCommit", () => {
  let root: string;
  beforeEach(() => {
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    root = mkdtempSync(join(tmpdir(), "commons-push-"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });
  const run = (cwd: string, ...args: string[]) =>
    spawnSync("git", args, { cwd, encoding: "utf8" }).stdout.trim();

  // A pre-push hook runs inside the pushing git, so it sees what the push was given.
  function pushWithHook(token: string) {
    const clone = join(root, "clone");
    const fork = join(root, "fork.git");
    spawnSync("git", ["init", "--quiet", "--bare", fork]);
    spawnSync("git", ["init", "--quiet", clone]);
    run(clone, "-c", "user.name=a", "-c", "user.email=a@b", "commit", "--allow-empty", "-qm", "x");
    const seen = join(root, "seen");
    const hook = join(clone, ".git", "hooks", "pre-push");
    writeFileSync(
      hook,
      `#!/bin/sh\ngit config --get http.extraheader > "${seen}.header"\n(tr "\\\\0" " " < /proc/$PPID/cmdline || ps -o args= -p $PPID) > "${seen}.argv"\n`,
    );
    chmodSync(hook, 0o755);
    const sha = run(clone, "rev-parse", "HEAD");
    pushCommit(clone, fork, sha, "post-1", token);
    return {
      header: readFileSync(`${seen}.header`, "utf8").trim(),
      argv: readFileSync(`${seen}.argv`, "utf8"),
      fork,
      sha,
    };
  }

  test("sends the token as a Basic extra header from the environment", () => {
    const token = "tok-secret-456";
    const got = pushWithHook(token);
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    expect(got.header).toBe(`Authorization: Basic ${basic}`);
    expect(run(got.fork, "rev-parse", "refs/heads/post-1")).toBe(got.sha);
  });

  test("keeps the token off the push's command line", () => {
    const token = "tok-secret-456";
    const got = pushWithHook(token);
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    expect(got.argv).toContain("push");
    expect(got.argv).not.toContain(token);
    expect(got.argv).not.toContain(basic);
  });
});
