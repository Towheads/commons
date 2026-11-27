import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { satisfiesEngines } from "../../src/bot/engines.ts";
import { KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE, readToken } from "../../src/bot/keychain.ts";
import { serviceEnv } from "../../src/bot/main.ts";
import { LABEL } from "../../src/bot/service.ts";
import { sampleConfig } from "../helpers/bot.ts";
import { cleanup, tempDir } from "../helpers/repo.ts";

afterEach(cleanup);

describe("readToken", () => {
  test("reads the dedicated entry with no shell and returns the token without its newline", () => {
    let seen: string[] = [];
    const token = readToken((args) => {
      seen = args;
      return { status: 0, stdout: "ghp_abc\n", stderr: "" };
    });
    expect(token).toBe("ghp_abc");
    expect(seen).toEqual(["find-generic-password", "-s", LABEL, "-a", "commons-bot", "-w"]);
    expect([KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT]).toEqual([
      "com.towheads.commons-bot",
      "commons-bot",
    ]);
  });

  test("with no step named it reads as the bot's start: a locked keychain is left to the service to retry", () => {
    const locked = { status: 36, stdout: "", stderr: "" };
    expect(() => readToken(() => locked)).toThrow(/locked to this session/);
    expect(() => readToken(() => locked)).toThrow(/the service starts the bot again/);
    expect(() => readToken(() => locked)).not.toThrow(/bot-install again/);
  });

  test.each([
    [
      "missing",
      { status: 44, stdout: "", stderr: "item could not be found\n" },
      /cannot read .*item could not be found/,
    ],
    ["unreadable with no message", { status: 1, stdout: "", stderr: "" }, /security exited 1/],
    ["empty", { status: 0, stdout: "\n", stderr: "" }, /holds no token/],
  ])("throws naming the entry when it is %s", (_name, result, message) => {
    expect(() => readToken(() => result)).toThrow(message);
    expect(() => readToken(() => result)).toThrow(/com\.towheads\.commons-bot/);
  });

  test("throws when security cannot be run", () => {
    expect(() =>
      readToken(() => ({ status: null, stdout: "", stderr: "Error: spawn security ENOENT" })),
    ).toThrow(/ENOENT/);
  });
});

describe("serviceEnv", () => {
  const argv = ["--config", "/nope/bot.json"];
  test("puts the keychain token under tokenEnv, over any stale value", () => {
    const dir = tempDir();
    const path = join(dir, "bot.json");
    writeFileSync(path, JSON.stringify(sampleConfig(dir, join(dir, "log"))));
    const env = serviceEnv(
      ["--config", path],
      { COMMONS_BOT_TOKEN: "stale", KEEP: "1" },
      () => "fresh",
    );
    expect(env).toEqual({ COMMONS_BOT_TOKEN: "fresh", KEEP: "1" });
  });

  test("throws without --config or with a config that is missing, never reading the keychain", () => {
    const read = () => {
      throw new Error("read");
    };
    expect(() => serviceEnv([], {}, read)).toThrow(/usage/);
    expect(() => serviceEnv(argv, {}, read)).toThrow(/config: cannot read/);
  });
});

describe("satisfiesEngines", () => {
  test.each([
    ["v22.18.0", ">=22.18.0 <23", true],
    ["v22.23.4", ">=22.18.0 <23", true],
    ["v22.17.99", ">=22.18.0 <23", false],
    ["v21.99.0", ">=22.18.0 <23", false],
    ["v23.0.0", ">=22.18.0 <23", false],
    ["v26.13.1", ">=22.18.0 <23", false],
    ["v23.5.0", ">=22.18.0", true],
    ["22.18.0", ">=22.18.0 <23", true],
  ])("%s against %s is %s", (version, range, expected) => {
    expect(satisfiesEngines(version, range)).toBe(expected);
  });

  test.each(["^22", ">=22", "22.18.0", "", ">=22.18.0 <23 || >=24", ">22.18.0"])(
    "refuses the range %j it cannot read",
    (range) => {
      expect(() => satisfiesEngines("v22.18.0", range)).toThrow(/cannot read the node range/);
    },
  );

  test("refuses a version it cannot read", () => {
    expect(() => satisfiesEngines("latest", ">=22.18.0")).toThrow(/cannot read the node version/);
  });
});
