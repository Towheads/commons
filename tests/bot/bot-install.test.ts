import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { LABEL, LOG } from "../../src/bot/service.ts";
import { files, setup, TOKEN, uid } from "../helpers/bot-install.ts";
import { cleanup } from "../helpers/repo.ts";

afterEach(cleanup);

describe("scripts/bot-install", () => {
  test("renders a plist that runs this clone's bot with the config, kept running, logged", () => {
    const s = setup();
    const r = s.run("bot-install", ["--config", s.configPath]);
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(s.home, "Library/LaunchAgents"))).toEqual([`${LABEL}.plist`]);
    const xml = readFileSync(s.plist, "utf8");
    const strings = [...xml.matchAll(/<string>(.*)<\/string>/g)].map((m) => m[1]);
    const at = strings.indexOf(LABEL);
    expect(strings.slice(at + 1, at + 5)).toEqual([
      expect.stringMatching(/node$/),
      join(s.clone, "src/bot/main.ts"),
      "--config",
      s.configPath,
    ]);
    expect(xml).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
    expect(xml).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    const log = join(s.clone, LOG);
    expect(xml).toMatch(
      new RegExp(
        `<key>StandardOutPath</key>\\s*<string>${log}</string>\\s*<key>StandardErrorPath</key>\\s*<string>${log}</string>`,
      ),
    );
    expect(statSync(join(s.clone, ".commons")).isDirectory()).toBe(true);
  });

  test("makes a relative config path absolute", () => {
    const s = setup();
    const r = s.run("bot-install", ["--config", "bot.json"], {}, dirname(s.configPath));
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(s.plist, "utf8")).toContain(`<string>${s.configPath}</string>`);
  });

  test("loads the agent, replacing a loaded one, and makes no setenv call", () => {
    const s = setup();
    s.run("bot-install", ["--config", s.configPath]);
    s.run("bot-install", ["--config", s.configPath]);
    const d = `gui/${uid()}`;
    const one = ["bootout", d, s.plist, "--", "bootstrap", d, s.plist, "--"];
    expect(s.calls().trim().split("\n")).toEqual([...one, ...one]);
    expect(s.calls()).not.toContain("setenv");
    expect(readdirSync(join(s.home, "Library/LaunchAgents"))).toHaveLength(1);
  });

  test("renders a clone path with XML and sed characters safely", () => {
    const s = setup("a&b <c>|d");
    expect(s.run("bot-install", ["--config", s.configPath]).status).toBe(0);
    const xml = readFileSync(s.plist, "utf8");
    const escaped = s.clone.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    expect(xml).toContain(`<string>${escaped}/src/bot/main.ts</string>`);
    expect(xml).toContain(`<string>${escaped}/${LOG}</string>`);
  });

  test("the token is in no written file, no output, no launchctl call and no argument", () => {
    const s = setup();
    const r = s.run("bot-install", ["--config", s.configPath]);
    expect(r.status, r.stderr).toBe(0);
    const written = [...files(s.home), ...files(join(s.clone, ".commons"))];
    expect(written.length).toBeGreaterThan(0);
    for (const f of written) expect(readFileSync(f, "utf8"), f).not.toContain(TOKEN);
    expect(r.stdout + r.stderr).not.toContain(TOKEN);
    expect(s.calls()).not.toContain(TOKEN);
    expect(s.security.args()).not.toContain(TOKEN);
    expect(readFileSync(s.plist, "utf8")).not.toMatch(/token/i);
  });

  test("reads the keychain entry the service reads, naming no token variable", () => {
    const s = setup();
    s.run("bot-install", ["--config", s.configPath]);
    expect(s.security.args()).toContain(
      "find-generic-password\n-s\ncom.towheads.commons-bot\n-a\ncommons-bot\n-w\n--",
    );
  });

  test.each([
    ["no config", []],
    ["a config flag without a value", ["--config"]],
    ["an unknown flag", ["--config", "x", "--now"]],
    ["an empty config path", ["--config", ""]],
  ])("refuses %s, writes nothing and loads nothing", (_name, args) => {
    const s = setup();
    const r = s.run("bot-install", args);
    expect(r.status).toBe(2);
    expect(existsSync(join(s.home, "Library"))).toBe(false);
    expect(s.calls()).toBe("");
  });

  test("fails when launchctl rejects the plist", () => {
    const s = setup("clone", 1);
    expect(s.run("bot-install", ["--config", s.configPath]).status).not.toBe(0);
  });
});

describe("scripts/bot-uninstall", () => {
  test("unloads the agent and removes the plist, and says it leaves the keychain entry", () => {
    const s = setup();
    s.run("bot-install", ["--config", s.configPath]);
    writeFileSync(join(s.clone, LOG), "log\n");
    const before = s.calls().split("\n").length;
    const r = s.run("bot-uninstall", []);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(s.plist)).toBe(false);
    expect(readdirSync(join(s.home, "Library/LaunchAgents"))).toEqual([]);
    const after = s
      .calls()
      .split("\n")
      .slice(before - 1)
      .join("\n");
    expect(after).toBe(`bootout\ngui/${uid()}\n${s.plist}\n--\n`);
    expect(existsSync(join(s.clone, LOG))).toBe(true);
    expect(r.stdout).toContain("left the token in your login keychain");
    expect(r.stdout).toContain(
      "security delete-generic-password -s com.towheads.commons-bot -a commons-bot",
    );
    expect(s.security.entry()).toBe(TOKEN);
    expect(s.security.args()).not.toContain("delete");
  });

  test("does nothing when it was never installed", () => {
    const s = setup();
    const r = s.run("bot-uninstall", []);
    expect(r.status).toBe(0);
    expect(s.calls()).toBe("");
    expect(existsSync(join(s.home, "Library"))).toBe(false);
  });

  test("removes the plist even when launchctl says the agent is not loaded", () => {
    const s = setup("clone", 1);
    s.run("bot-install", ["--config", s.configPath]);
    writeFileSync(s.plist, "<plist/>");
    expect(s.run("bot-uninstall", []).status).toBe(0);
    expect(existsSync(s.plist)).toBe(false);
  });
});
