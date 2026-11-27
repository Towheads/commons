import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { INPUTS, type Input } from "../../src/bot/preflight.ts";
import { type Setup, setup, TOKEN_ENV } from "../helpers/bot-install.ts";
import { cleanup, tempDir } from "../helpers/repo.ts";

afterEach(cleanup);

type Arrange = (s: Setup) => void;

const writePackage = (s: Setup, pkg: unknown) =>
  writeFileSync(join(s.clone, "package.json"), typeof pkg === "string" ? pkg : JSON.stringify(pkg));

/**
 * A `node` first on the install's PATH that cannot strip types, which is how every node below
 * 22.18 behaves (type stripping is on by default only from 22.18), so it cannot run a `.ts` file.
 */
const tooOldNode = () => {
  const dir = tempDir();
  const bin = join(dir, "node");
  writeFileSync(bin, `#!/bin/sh\nexec '${process.execPath}' --no-experimental-strip-types "$@"\n`);
  chmodSync(bin, 0o755);
  return dir;
};

/** Each input the service runs with, and each way it can be absent; a bot missing one cannot start. */
const cases: [Input, string, Arrange, RegExp][] = [
  [
    "node",
    "a node that does not satisfy package.json engines",
    (s) =>
      writePackage(s, {
        ...JSON.parse(readFileSync(join(s.clone, "package.json"), "utf8")),
        engines: { node: ">=99.0.0 <100" },
      }),
    /node v\d+\.\d+\.\d+ does not satisfy package.json engines >=99\.0\.0 <100/,
  ],
  [
    "node",
    "an engines range the check cannot read",
    (s) => writePackage(s, { engines: { node: "^22" } }),
    /engines: cannot read the node range "\^22"/,
  ],
  [
    "node",
    "a package.json with no engines",
    (s) => writePackage(s, { name: "x" }),
    /engines: cannot read the node range in .*package\.json/,
  ],
  [
    "node",
    "a package.json that does not parse",
    (s) => writePackage(s, "{"),
    /engines: cannot read .*package\.json/,
  ],
  [
    "node",
    "a node too old to run TypeScript, as every node below 22.18 is",
    (s) => s.prependPath(tooOldNode()),
    /node v\d+\.\d+\.\d+ .*cannot run the bot's TypeScript and does not satisfy package\.json engines >=22\.18\.0 <23/,
  ],
  [
    "modules",
    "an entry module that does not load because the clone has no node_modules",
    (s) => rmSync(join(s.clone, "node_modules")),
    /modules: src\/bot\/main\.ts does not load with node v\d+.*(yaml|ERR_MODULE_NOT_FOUND)/s,
  ],
  [
    "keychain",
    "a keychain entry that is missing, though the shell still holds a token variable",
    (s) => s.security.remove(),
    /keychain: cannot read the login keychain entry com\.towheads\.commons-bot/,
  ],
  [
    "keychain",
    "a login keychain locked to this session, with the entry present",
    (s) => s.security.lock(),
    /keychain: the login keychain is locked to this session.*security unlock-keychain ~\/Library\/Keychains\/login\.keychain-db/s,
  ],
  [
    "keychain",
    "a keychain entry that is empty",
    (s) => s.security.store(""),
    /keychain: .*com\.towheads\.commons-bot.* holds no token/,
  ],
  [
    "keychain",
    "a security tool that cannot run",
    (s) => rmSync(join(s.security.dir, "security")),
    /keychain: cannot read the login keychain entry com\.towheads\.commons-bot.*ENOENT/s,
  ],
  [
    "config",
    "a config that does not load",
    (s) => writeFileSync(s.configPath, '{"repo": "nope"'),
    /config: not valid JSON/,
  ],
  [
    "config",
    "a config file that is missing",
    (s) => rmSync(s.configPath),
    /config: cannot read .*bot\.json/,
  ],
  [
    "config",
    "a config the bot's loader refuses",
    (s) => s.writeConfig({ pollSeconds: -1 }),
    /pollSeconds must be a positive number/,
  ],
  ...["1X", "A|B"].map((name): [Input, string, Arrange, RegExp] => [
    "config",
    `a token variable named ${name}, which is not a variable name`,
    (s) => s.writeConfig({ tokenEnv: name }),
    /is not a variable name/,
  ]),
  [
    "rulebook",
    "a rulebook file that is missing",
    (s) => s.writeConfig({ rulebookFiles: ["limits.json", "absent.json"] }),
    /rulebook: cannot read .*absent\.json/,
  ],
  [
    "rulebook",
    "a private clone that is absent",
    (s) => s.writeConfig({ privateClonePath: join(s.priv, "gone") }),
    /rulebook: the commons-private clone/,
  ],
  [
    "rulebook",
    "a rulebook file that does not parse",
    (s) => writeFileSync(join(s.priv, "rulebook", "limits.json"), "{"),
    /does not parse/,
  ],
];

describe("scripts/bot-install refuses a bot that cannot start", () => {
  test("the table holds a refusal for every input the preflight checks, and only those", () => {
    expect([...new Set(cases.map(([input]) => input))].sort()).toEqual([...INPUTS].sort());
  });

  test.each(cases)(
    "%s: %s: exits non-zero naming it, writes and loads nothing",
    (_input, _name, arrange, message) => {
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

  test("a keychain locked to this session is not reported as a missing token, and names the unlock step", () => {
    const s = setup();
    s.security.lock();
    const r = s.run("bot-install", ["--config", s.configPath]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("locked to this session");
    expect(r.stderr).toContain("ssh -t");
    expect(r.stderr).toContain("then run scripts/bot-install again");
    expect(r.stderr).not.toContain("the service starts the bot again");
    expect(r.stderr).not.toMatch(/store the token|bot-token-store|cannot read/);
  });

  test("with security answering the token, the install goes through", () => {
    const s = setup();
    const r = s.run("bot-install", ["--config", s.configPath]);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(s.plist)).toBe(true);
  });
});
