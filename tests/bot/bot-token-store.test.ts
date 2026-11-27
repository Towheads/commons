import { existsSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { stubBin } from "../daemon/helpers.ts";
import { setup, TOKEN } from "../helpers/bot-install.ts";
import { cleanup } from "../helpers/repo.ts";

afterEach(cleanup);

describe("scripts/bot-token-store", () => {
  test("stores the token from stdin in the bot's entry, with the token in no argument", () => {
    const s = setup();
    s.security.remove();
    const r = s.run("bot-token-store", [], {}, s.clone, `${TOKEN}\n`);
    expect(r.status, r.stderr).toBe(0);
    expect(s.security.entry()).toBe(TOKEN);
    expect(s.security.stdin()).toBe(
      `add-generic-password -U -s com.towheads.commons-bot -a commons-bot -w ${TOKEN}\n`,
    );
    expect(s.security.args()).not.toContain(TOKEN);
    expect(r.stdout + r.stderr).not.toContain(TOKEN);
    expect(existsSync(`${s.home}/Library`)).toBe(false);
  });

  test("stores a piped token that has no trailing newline", () => {
    const s = setup();
    s.security.remove();
    const r = s.run("bot-token-store", [], {}, s.clone, "ghp_nonewline");
    expect(r.status, r.stderr).toBe(0);
    expect(s.security.entry()).toBe("ghp_nonewline");
  });

  test("replaces a token already stored", () => {
    const s = setup();
    s.security.store("old-token");
    expect(s.run("bot-token-store", [], {}, s.clone, "ghp_new\n").status).toBe(0);
    expect(s.security.entry()).toBe("ghp_new");
  });

  test.each([
    ["an empty stdin", ""],
    ["an empty line", "\n"],
    ["a token with a space", "ghp a\n"],
    ["a token with a double quote", 'ghp"a\n'],
    ["a token with a single quote", "ghp'a\n"],
    ["a token with a backslash", "ghp\\a\n"],
  ])("refuses %s and stores nothing", (_name, input) => {
    const s = setup();
    const r = s.run("bot-token-store", [], {}, s.clone, input);
    expect(r.status).not.toBe(0);
    expect(s.security.stdin()).toBe("");
    expect(s.security.entry()).toBe(TOKEN);
  });

  test("refuses a token given as an argument", () => {
    const s = setup();
    const r = s.run("bot-token-store", ["ghp_arg"], {}, s.clone, `${TOKEN}\n`);
    expect(r.status).toBe(2);
    expect(s.security.stdin()).toBe("");
    expect(s.security.args()).toBe("");
  });

  test("fails when the entry does not read back as the token", () => {
    const s = setup();
    // A keychain that takes the write and reads back nothing, as a locked one may.
    const quiet = stubBin("security");
    const r = s.run(
      "bot-token-store",
      [],
      { PATH: `${quiet.dir}:${process.env["PATH"]}` },
      s.clone,
      `${TOKEN}\n`,
    );
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("does not read back");
  });

  test("a keychain locked to this session: exits non-zero, stores nothing, names the unlock step", () => {
    const s = setup();
    s.security.remove();
    s.security.lock();
    const r = s.run("bot-token-store", [], {}, s.clone, `${TOKEN}\n`);
    expect(r.status).not.toBe(0);
    expect(s.security.entry()).toBeUndefined();
    expect(r.stderr).toContain("login keychain is locked to this session");
    expect(r.stderr).toContain("security unlock-keychain ~/Library/Keychains/login.keychain-db");
    expect(r.stderr).toContain("ssh -t");
    expect(r.stderr).toContain("console");
    expect(r.stdout + r.stderr).not.toContain(TOKEN);
    expect(r.stdout).not.toContain("stored the token");
  });
});
