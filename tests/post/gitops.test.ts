import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { credentialToken, parseGithubRemote } from "../../src/post/gitops.ts";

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
