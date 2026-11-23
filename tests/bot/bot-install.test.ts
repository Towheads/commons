import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { LABEL, LOG, PLIST } from "../../src/bot/service.ts";
import { ROOT, stubBin } from "../daemon/helpers.ts";
import { sampleConfig } from "../helpers/bot.ts";
import { cleanup, tempDir } from "../helpers/repo.ts";

afterEach(cleanup);

const TOKEN = "ghp_fake0123456789tokentext";
const TOKEN_ENV = "COMMONS_BOT_TOKEN";

/** A clone holding the real scripts and bot code, a private clone with a rulebook, a fresh home. */
function setup(name = "clone", launchctlExit = 0) {
  const clone = join(tempDir(), name);
  mkdirSync(clone, { recursive: true });
  cpSync(join(ROOT, "scripts"), join(clone, "scripts"), { recursive: true });
  cpSync(join(ROOT, "src"), join(clone, "src"), { recursive: true });
  cpSync(join(ROOT, "package.json"), join(clone, "package.json"));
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
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${launchctl.dir}:${process.env["PATH"]}`,
    [TOKEN_ENV]: TOKEN,
  };
  const run = (
    script: string,
    args: string[],
    over: Record<string, string> = {},
    cwd: string = clone,
  ) => {
    const e = { ...env, ...over };
    for (const k of Object.keys(e)) if (e[k] === "") delete e[k];
    return spawnSync(join(clone, "scripts", script), args, { env: e, encoding: "utf8", cwd });
  };
  const plist = join(home, PLIST);
  const calls = () => (existsSync(launchctl.calls) ? readFileSync(launchctl.calls, "utf8") : "");
  return { clone, home, priv, configPath, writeConfig, run, plist, calls };
}

type Setup = ReturnType<typeof setup>;

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
}

const uid = () => spawnSync("id", ["-u"], { encoding: "utf8" }).stdout.trim();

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

  test("hands the token to launchd's session, then loads the agent, replacing a loaded one", () => {
    const s = setup();
    s.run("bot-install", ["--config", s.configPath]);
    s.run("bot-install", ["--config", s.configPath]);
    const d = `gui/${uid()}`;
    const one = [
      "setenv",
      TOKEN_ENV,
      TOKEN,
      "--",
      "bootout",
      d,
      s.plist,
      "--",
      "bootstrap",
      d,
      s.plist,
      "--",
    ];
    expect(s.calls().trim().split("\n")).toEqual([...one, ...one]);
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

  test("writes the token into no file and prints it nowhere", () => {
    const s = setup();
    const r = s.run("bot-install", ["--config", s.configPath]);
    expect(r.status).toBe(0);
    const written = [...files(s.home), ...files(join(s.clone, ".commons"))];
    expect(written.length).toBeGreaterThan(0);
    for (const f of written) expect(readFileSync(f, "utf8"), f).not.toContain(TOKEN);
    expect(r.stdout + r.stderr).not.toContain(TOKEN);
    expect(readFileSync(s.plist, "utf8")).toContain(`token-env: ${TOKEN_ENV}`);
  });

  describe("refuses a bot that cannot run: exits non-zero with the error, writes and loads nothing", () => {
    const cases: [string, (s: Setup) => Record<string, string>, RegExp][] = [
      [
        "a config that does not load",
        (s) => {
          writeFileSync(s.configPath, '{"repo": "nope"');
          return {};
        },
        /config: not valid JSON/,
      ],
      [
        "a config file that is missing",
        (s) => {
          rmSync(s.configPath);
          return {};
        },
        /config: cannot read .*bot\.json/,
      ],
      [
        "a config the bot's loader refuses",
        (s) => {
          s.writeConfig({ pollSeconds: -1 });
          return {};
        },
        /pollSeconds must be a positive number/,
      ],
      [
        "a token variable that is not set",
        () => ({ [TOKEN_ENV]: "" }),
        new RegExp(`${TOKEN_ENV} holds no token`),
      ],
      [
        "a rulebook file that is missing",
        (s) => {
          s.writeConfig({ rulebookFiles: ["limits.json", "absent.json"] });
          return {};
        },
        /rulebook: cannot read .*absent\.json/,
      ],
      [
        "a private clone that is absent",
        (s) => {
          s.writeConfig({ privateClonePath: join(s.priv, "gone") });
          return {};
        },
        /rulebook: the commons-private clone/,
      ],
      [
        "a rulebook file that does not parse",
        (s) => {
          writeFileSync(join(s.priv, "rulebook", "limits.json"), "{");
          return {};
        },
        /does not parse/,
      ],
      ...["1X", "A|B"].map((name): [string, (s: Setup) => Record<string, string>, RegExp] => [
        `a token variable named ${name}, which is not a variable name`,
        (s) => {
          s.writeConfig({ tokenEnv: name });
          return {};
        },
        /is not a variable name/,
      ]),
    ];
    test.each(cases)("%s", (_name, arrange, message) => {
      const s = setup();
      const over = arrange(s);
      const r = s.run("bot-install", ["--config", s.configPath], over);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(message);
      expect(existsSync(join(s.home, "Library"))).toBe(false);
      expect(existsSync(join(s.clone, ".commons"))).toBe(false);
      expect(s.calls()).toBe("");
    });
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
  test("unloads the agent, unsets the token variable and removes the plist", () => {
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
    expect(after).toBe(`bootout\ngui/${uid()}\n${s.plist}\n--\nunsetenv\n${TOKEN_ENV}\n--\n`);
    expect(existsSync(join(s.clone, LOG))).toBe(true);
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
    mkdirSync(join(s.home, "Library/LaunchAgents"), { recursive: true });
    writeFileSync(s.plist, "<plist/>");
    expect(s.run("bot-uninstall", []).status).toBe(0);
    expect(existsSync(s.plist)).toBe(false);
    expect(s.calls()).not.toContain("unsetenv");
  });
});
