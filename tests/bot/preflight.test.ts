import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { type Inputs, preflight } from "../../src/bot/preflight.ts";
import { sampleConfig } from "../helpers/bot.ts";
import { cleanup, tempDir } from "../helpers/repo.ts";

afterEach(cleanup);

/** A config file and the private clone it names, and a clone root whose package.json has engines. */
function world(over: Record<string, unknown> = {}, engines = ">=22.18.0 <23") {
  const dir = tempDir();
  const priv = join(dir, "private");
  mkdirSync(join(priv, "rulebook"), { recursive: true });
  writeFileSync(join(priv, "rulebook", "limits.json"), "{}");
  const path = join(dir, "bot.json");
  writeFileSync(path, JSON.stringify({ ...sampleConfig(priv, join(dir, "log")), ...over }));
  const root = join(dir, "clone");
  mkdirSync(root);
  writeFileSync(join(root, "package.json"), JSON.stringify({ engines: { node: engines } }));
  return { path, root };
}

const inputs = (root: string, over: Partial<Inputs> = {}): Inputs => ({
  nodeVersion: "v22.23.4",
  root,
  loadEntry: () => undefined,
  readToken: () => "ghp_fake",
  ...over,
});

describe("preflight", () => {
  test("passes when every input the service runs with is present", async () => {
    const w = world();
    await expect(preflight(["--config", w.path], inputs(w.root))).resolves.toBeUndefined();
  });

  test("reads the token it checks from the keychain reader, once", async () => {
    const w = world();
    let reads = 0;
    await preflight(["--config", w.path], inputs(w.root, { readToken: () => (reads++, "t") }));
    expect(reads).toBe(1);
  });

  test.each([
    ["no --config", () => ({ argv: [] as string[] }), /usage/],
    [
      "a node below engines",
      () => ({ over: { nodeVersion: "v22.17.9" } }),
      /node v22\.17\.9 does not satisfy package\.json engines >=22\.18\.0 <23/,
    ],
    [
      "a node above engines (v26, as on the mini)",
      () => ({ over: { nodeVersion: "v26.13.1" } }),
      /node v26\.13\.1 does not satisfy/,
    ],
    [
      "an engines string it cannot read",
      () => ({ engines: "^22.18" }),
      /engines: cannot read the node range "\^22\.18"/,
    ],
    [
      "a package.json that does not parse",
      () => ({ pkg: "{" }),
      /engines: cannot read .*package\.json/,
    ],
    [
      "a package.json that is missing",
      () => ({ pkg: null }),
      /engines: cannot read .*package\.json/,
    ],
    [
      "a package.json with no engines",
      () => ({ pkg: "{}" }),
      /engines: package\.json names no node range/,
    ],
    [
      "a package.json whose node range is not a string",
      () => ({ pkg: '{"engines":{"node":22}}' }),
      /engines: package\.json names no node range/,
    ],
    [
      "an entry module that does not load",
      () => ({
        over: { loadEntry: () => "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'yaml'" },
      }),
      /modules: src\/bot\/main\.ts does not load with node v22\.23\.4: .*package 'yaml'/,
    ],
    [
      "a keychain entry that is missing",
      () => ({
        over: {
          readToken: () => {
            throw new Error("keychain: cannot read the login keychain entry x");
          },
        },
      }),
      /keychain: cannot read/,
    ],
    [
      "a config that is missing",
      () => ({ argv: ["--config", "/nope/bot.json"] }),
      /config: cannot read/,
    ],
    ["a config that is not valid", () => ({ config: { repo: "x" } }), /owner\/name/],
    ...["1X", "A|B", "A-B", "A&B", "A B"].map(
      (name): [string, () => { config: Record<string, unknown> }, RegExp] => [
        `a token variable named '${name}', which is not a variable name`,
        () => ({ config: { tokenEnv: name } }),
        /is not a variable name/,
      ],
    ),
    [
      "a rulebook file that is missing",
      () => ({ config: { rulebookFiles: ["absent.json"] } }),
      /rulebook: cannot read/,
    ],
    [
      "a private clone that is absent",
      () => ({ config: { privateClonePath: "/nope/private" } }),
      /rulebook: the commons-private clone/,
    ],
  ] as [
    string,
    () => {
      argv?: string[];
      over?: Partial<Inputs>;
      engines?: string;
      pkg?: string | null;
      config?: Record<string, unknown>;
    },
    RegExp,
  ][])("throws for %s", async (_name, arrange, message) => {
    const a = arrange();
    const w = world(a.config ?? {}, a.engines);
    if (a.pkg === null) rmSync(join(w.root, "package.json"));
    else if (a.pkg !== undefined) writeFileSync(join(w.root, "package.json"), a.pkg);
    await expect(preflight(a.argv ?? ["--config", w.path], inputs(w.root, a.over))).rejects.toThrow(
      message,
    );
  });
});
