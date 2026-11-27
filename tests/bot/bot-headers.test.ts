import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE } from "../../src/bot/keychain.ts";
import { LABEL, LOG, PLIST } from "../../src/bot/service.ts";
import { ROOT } from "../daemon/helpers.ts";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const SCRIPTS = ["scripts/bot-install", "scripts/bot-uninstall"];
const STORE = "scripts/bot-token-store";
const REMOVE_ENTRY = "security delete-generic-password -s com.towheads.commons-bot -a commons-bot";

/** The comment block a script opens with, after its shebang. */
function header(path: string): string {
  const lines = read(path).split("\n");
  expect(lines[0]).toMatch(/^#!/);
  const block: string[] = [];
  for (const line of lines.slice(1)) {
    if (!line.startsWith("#")) break;
    block.push(line);
  }
  return block.join("\n");
}

describe("each bot script opens with a header the operator can read aloud", () => {
  test.each(SCRIPTS)(
    "%s names the service definition, the template and the removal command",
    (path) => {
      const h = header(path);
      expect(h).toContain(`~/${PLIST}`);
      expect(h).toContain(LABEL);
      expect(h).toContain("scripts/bot.plist.template");
      expect(h).toContain("scripts/bot-uninstall");
      expect(h).toMatch(/network calls?/i);
      expect(h).toContain("launchctl");
    },
  );

  test("the install header names the bot's network calls, the log and the keychain token", () => {
    const h = header("scripts/bot-install");
    const words = ["api.github.com", "model.baseUrl", LOG, "never written", "login keychain"];
    for (const word of [...words, "com.towheads.commons-bot", "scripts/bot-token-store"]) {
      expect(h).toContain(word);
    }
    expect(h).toContain("no `launchctl setenv` call");
  });

  test("the uninstall header says it leaves the keychain entry and names the command that removes it", () => {
    const h = header("scripts/bot-uninstall").replace(/\n# +/g, " ");
    expect(h).toContain("leaves the bot's token in your login keychain");
    expect(h).toContain(REMOVE_ENTRY);
  });

  test("the store header names what it writes, where, how to remove it, and that the token is not an argument", () => {
    const h = header(STORE).replace(/\n# +/g, " ");
    expect(h).toMatch(/Network calls: none/);
    for (const word of [
      "generic-password entry",
      "login keychain",
      "com.towheads.commons-bot",
      "account commons-bot",
      "read from stdin, never taken as an argument",
      REMOVE_ENTRY,
    ]) {
      expect(h).toContain(word);
    }
  });

  test("the uninstall header says it makes no network call", () => {
    expect(header("scripts/bot-uninstall")).toMatch(/Network calls: none/);
  });

  test.each([...SCRIPTS, STORE])("%s: every path its header names is one the code uses", (path) => {
    const h = header(path);
    for (const m of h.matchAll(/\.commons\/[\w.]*\w/g)) expect(m[0]).toBe(LOG);
    for (const m of h.matchAll(/~\/Library\/[\w./-]*\w/g)) expect(m[0]).toBe(`~/${PLIST}`);
    for (const m of h.matchAll(/(?:scripts|src\/bot)\/[\w.-]*\w/g))
      expect(existsSync(join(ROOT, m[0])), m[0]).toBe(true);
  });
});

describe("the code agrees with the headers", () => {
  test("install and uninstall use the plist path the service module names", () => {
    for (const path of SCRIPTS) expect(read(path)).toContain(`plist="$HOME/${PLIST}"`);
  });

  test("the store script writes the entry the service reads", () => {
    const code = read(STORE);
    expect(code).toContain(`service=${KEYCHAIN_SERVICE}`);
    expect(code).toContain(`account=${KEYCHAIN_ACCOUNT}`);
  });

  test("the template carries the label and sends output to the log the header names", () => {
    const t = read("scripts/bot.plist.template");
    expect(t).toContain(`<string>${LABEL}</string>`);
    expect(t).toContain(`<string>@CLONE@/${LOG}</string>`);
    expect(t).toContain("@CLONE@/src/bot/main.ts");
  });
});
