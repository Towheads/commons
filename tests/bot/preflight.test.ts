import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { preflight } from "../../src/bot/preflight.ts";
import { sampleConfig } from "../helpers/bot.ts";
import { cleanup, tempDir } from "../helpers/repo.ts";

afterEach(cleanup);

/** A config file, and the private clone it names with one rulebook file. */
function world(over: Record<string, unknown> = {}) {
  const dir = tempDir();
  const priv = join(dir, "private");
  mkdirSync(join(priv, "rulebook"), { recursive: true });
  writeFileSync(join(priv, "rulebook", "limits.json"), "{}");
  const path = join(dir, "bot.json");
  writeFileSync(path, JSON.stringify({ ...sampleConfig(priv, join(dir, "log")), ...over }));
  return { dir, priv, path };
}

const ENV = { COMMONS_BOT_TOKEN: "t" };

describe("preflight", () => {
  test("returns the name of the token variable when everything loads", async () => {
    expect(await preflight(["--config", world().path], ENV)).toBe("COMMONS_BOT_TOKEN");
  });

  test.each([
    ["no --config", () => [], {}, /usage/],
    ["a config that is missing", () => ["--config", "/nope/bot.json"], ENV, /config: cannot read/],
    [
      "a config that is not valid",
      () => ["--config", world({ repo: "x" }).path],
      ENV,
      /owner\/name/,
    ],
    ...["1X", "A|B", "A-B", "A&B", "A B"].map(
      (name): [string, () => string[], Record<string, string>, RegExp] => [
        `a token variable named '${name}', which is not a variable name`,
        () => ["--config", world({ tokenEnv: name }).path],
        { [name]: "ghp_fake" },
        /is not a variable name/,
      ],
    ),
    ["a token variable that is unset", () => ["--config", world().path], {}, /holds no token/],
    [
      "a token variable that is empty",
      () => ["--config", world().path],
      { COMMONS_BOT_TOKEN: "" },
      /holds no token/,
    ],
    [
      "a rulebook file that is missing",
      () => ["--config", world({ rulebookFiles: ["absent.json"] }).path],
      ENV,
      /rulebook: cannot read/,
    ],
    [
      "a private clone that is absent",
      () => ["--config", world({ privateClonePath: "/nope/private" }).path],
      ENV,
      /rulebook: the commons-private clone/,
    ],
  ])("throws for %s", async (_name, argv, env, message) => {
    await expect(preflight(argv(), env)).rejects.toThrow(message);
  });
});
