import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { LABEL, PLIST, SOCKET } from "../../src/daemon/paths.ts";
import { cleanup, tempDir } from "../helpers/repo.ts";
import { ROOT, stubBin } from "./helpers.ts";

afterEach(cleanup);

/** A clone holding the real scripts and template, with `name` as its folder, and a fresh home. */
function setup(name = "clone", launchctlExit = 0) {
  const clone = join(tempDir(), name);
  mkdirSync(join(clone, "src/daemon"), { recursive: true });
  cpSync(join(ROOT, "scripts"), join(clone, "scripts"), { recursive: true });
  writeFileSync(join(clone, "src/daemon/main.ts"), "// stub\n");
  const home = tempDir();
  const launchctl = stubBin("launchctl", launchctlExit);
  const env = { HOME: home, PATH: `${launchctl.dir}:${process.env["PATH"]}` };
  const run = (script: string, ...args: string[]) =>
    spawnSync(join(clone, "scripts", script), args, { env, encoding: "utf8" });
  const plist = join(home, PLIST);
  const calls = () => (existsSync(launchctl.calls) ? readFileSync(launchctl.calls, "utf8") : "");
  return { clone, home, run, plist, calls };
}

describe("scripts/daemon-install", () => {
  test("writes one plist under Library/LaunchAgents that runs the daemon from the clone", () => {
    // decision #18: the first-version daemon is macOS only, run by launchd from a LaunchAgents plist.
    const s = setup();
    const r = s.run("daemon-install", "--login", "Ann-Lee");
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(s.home, "Library/LaunchAgents"))).toEqual([`${LABEL}.plist`]);
    const xml = readFileSync(s.plist, "utf8");
    const strings = [...xml.matchAll(/<string>(.*)<\/string>/g)].map((m) => m[1]);
    expect(strings).toContain(LABEL);
    expect(strings).toContain(join(s.clone, "src/daemon/main.ts"));
    expect(strings.slice(strings.indexOf(LABEL) + 1, strings.indexOf(LABEL) + 7)).toEqual([
      expect.stringMatching(/node$/),
      join(s.clone, "src/daemon/main.ts"),
      "--clone",
      s.clone,
      "--login",
      "Ann-Lee",
    ]);
    expect(xml).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(xml).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
  });

  test("loads it with launchctl for the user's domain, replacing a loaded one", () => {
    const s = setup();
    s.run("daemon-install", "--login", "ann");
    s.run("daemon-install", "--login", "ann");
    const uid = spawnSync("id", ["-u"], { encoding: "utf8" }).stdout.trim();
    const one = ["bootout", `gui/${uid}`, s.plist, "--", "bootstrap", `gui/${uid}`, s.plist, "--"];
    expect(s.calls().trim().split("\n")).toEqual([...one, ...one]);
    expect(readdirSync(join(s.home, "Library/LaunchAgents"))).toHaveLength(1);
  });

  test("renders a clone path with XML and sed characters safely", () => {
    const s = setup("a&b <c>|d\\e");
    expect(s.run("daemon-install", "--login", "ann").status).toBe(0);
    const xml = readFileSync(s.plist, "utf8");
    const escaped = s.clone.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    expect(xml).toContain(`<string>${escaped}/src/daemon/main.ts</string>`);
    expect(xml).toContain(`<string>${escaped}/.commons/daemon.log</string>`);
  });

  test.each([
    ["no login", []],
    ["login without a value", ["--login"]],
    ["an unknown flag", ["--login", "ann", "--now"]],
    ["a login with a space", ["--login", "a b"]],
    ["a login with markup", ["--login", "a<b"]],
    ["a login that is a flag", ["--login", "-e"]],
    ["an empty login", ["--login", ""]],
  ])("refuses %s, writes nothing and loads nothing", (_name, args) => {
    const s = setup();
    const r = s.run("daemon-install", ...args);
    expect(r.status).toBe(2);
    expect(existsSync(join(s.home, "Library"))).toBe(false);
    expect(s.calls()).toBe("");
  });

  test("fails with a plain message when launchctl rejects the plist", () => {
    const s = setup("clone", 1);
    expect(s.run("daemon-install", "--login", "ann").status).not.toBe(0);
  });
});

describe("the daemon's platform", () => {
  test("is launchd on macOS only: the scripts ship launchd plists and no systemd unit, Windows script or other platform's service file", () => {
    // decision #18: the first-version daemon is macOS only, via launchd; adding Linux or Windows support adds a file this refuses.
    const names = readdirSync(join(ROOT, "scripts"));
    expect(names).toContain("daemon.plist.template");
    expect(names).toContain("daemon-install");
    expect(
      names.filter((n) =>
        /\.(service|timer|socket|bat|cmd|ps1|exe)$|systemd|windows|linux/i.test(n),
      ),
    ).toEqual([]);
    expect(readFileSync(join(ROOT, "scripts/daemon-install"), "utf8")).toContain("launchctl");
  });
});

describe("scripts/daemon-uninstall", () => {
  test("unloads the agent, removes the plist and the socket", () => {
    const s = setup();
    s.run("daemon-install", "--login", "ann");
    writeFileSync(join(s.clone, SOCKET), "");
    const before = s.calls().split("\n").length;
    const r = s.run("daemon-uninstall");
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(s.plist)).toBe(false);
    expect(existsSync(join(s.clone, SOCKET))).toBe(false);
    const after = s
      .calls()
      .split("\n")
      .slice(before - 1);
    expect(after.slice(0, 1)).toEqual(["bootout"]);
    expect(after[2]).toBe(s.plist);
  });

  test("does nothing when it was never installed", () => {
    const s = setup();
    const r = s.run("daemon-uninstall");
    expect(r.status).toBe(0);
    expect(s.calls()).toBe("");
    expect(existsSync(join(s.home, "Library"))).toBe(false);
  });

  test("removes the plist even when launchctl says the agent is not loaded", () => {
    const s = setup("clone", 1);
    mkdirSync(join(s.home, "Library/LaunchAgents"), { recursive: true });
    writeFileSync(s.plist, "<plist/>");
    expect(s.run("daemon-uninstall").status).toBe(0);
    expect(existsSync(s.plist)).toBe(false);
  });
});
