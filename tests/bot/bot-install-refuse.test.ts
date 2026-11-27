import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { type Setup, setup, TOKEN_ENV } from "../helpers/bot-install.ts";
import { cleanup } from "../helpers/repo.ts";

afterEach(cleanup);

type Arrange = (s: Setup) => void;

/** Each input the service runs with; a bot missing any one of them cannot start. */
const cases: [string, Arrange, RegExp][] = [
  [
    "a node that does not satisfy package.json engines",
    (s) => {
      const path = join(s.clone, "package.json");
      const pkg = JSON.parse(readFileSync(path, "utf8"));
      writeFileSync(path, JSON.stringify({ ...pkg, engines: { node: ">=99.0.0 <100" } }));
    },
    /node v\d+\.\d+\.\d+ does not satisfy package.json engines >=99\.0\.0 <100/,
  ],
  [
    "an engines range the check cannot read",
    (s) => {
      const path = join(s.clone, "package.json");
      writeFileSync(path, JSON.stringify({ engines: { node: "^22" } }));
    },
    /engines: cannot read the node range "\^22"/,
  ],
  [
    "an entry module that does not load because the clone has no node_modules",
    (s) => rmSync(join(s.clone, "node_modules")),
    /modules: src\/bot\/main\.ts does not load with node v\d+.*(yaml|ERR_MODULE_NOT_FOUND)/s,
  ],
  [
    "a keychain entry that is missing, though the shell still holds a token variable",
    (s) => s.security.remove(),
    /keychain: cannot read the login keychain entry com\.towheads\.commons-bot/,
  ],
  [
    "a keychain entry that is empty",
    (s) => s.security.store(""),
    /keychain: .*com\.towheads\.commons-bot.* holds no token/,
  ],
  [
    "a config that does not load",
    (s) => writeFileSync(s.configPath, '{"repo": "nope"'),
    /config: not valid JSON/,
  ],
  ["a config file that is missing", (s) => rmSync(s.configPath), /config: cannot read .*bot\.json/],
  [
    "a config the bot's loader refuses",
    (s) => s.writeConfig({ pollSeconds: -1 }),
    /pollSeconds must be a positive number/,
  ],
  ...["1X", "A|B"].map((name): [string, Arrange, RegExp] => [
    `a token variable named ${name}, which is not a variable name`,
    (s) => s.writeConfig({ tokenEnv: name }),
    /is not a variable name/,
  ]),
  [
    "a rulebook file that is missing",
    (s) => s.writeConfig({ rulebookFiles: ["limits.json", "absent.json"] }),
    /rulebook: cannot read .*absent\.json/,
  ],
  [
    "a private clone that is absent",
    (s) => s.writeConfig({ privateClonePath: join(s.priv, "gone") }),
    /rulebook: the commons-private clone/,
  ],
  [
    "a rulebook file that does not parse",
    (s) => writeFileSync(join(s.priv, "rulebook", "limits.json"), "{"),
    /does not parse/,
  ],
];

describe("scripts/bot-install refuses a bot that cannot start", () => {
  test.each(cases)(
    "%s: exits non-zero naming it, writes and loads nothing",
    (_name, arrange, message) => {
      const s = setup();
      arrange(s);
      const r = s.run("bot-install", ["--config", s.configPath], {
        [TOKEN_ENV]: "stale-shell-value",
      });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(message);
      expect(existsSync(join(s.home, "Library"))).toBe(false);
      expect(existsSync(join(s.clone, ".commons"))).toBe(false);
      expect(s.calls()).toBe("");
    },
  );

  test("a token variable set in the shell no longer stands in for the keychain", () => {
    const s = setup();
    s.security.remove();
    const r = s.run("bot-install", ["--config", s.configPath], { [TOKEN_ENV]: "ghp_in_the_shell" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).not.toContain("holds no token");
    expect(r.stderr).toContain("keychain");
  });
});
