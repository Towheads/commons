import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadConfig, parseConfig } from "../../src/bot/config.ts";
import { resolveStages, stageRegistry } from "../../src/bot/stages.ts";
import type { Stage } from "../../src/bot/types.ts";
import { sampleConfig } from "../helpers/bot.ts";

const base = sampleConfig("/priv", "/log/decisions.jsonl");
const without = (key: string) => {
  const { [key]: _gone, ...rest } = base as unknown as Record<string, unknown>;
  return rest;
};

describe("parseConfig", () => {
  test("reads every key, the model from config", () => {
    expect(parseConfig(JSON.stringify(base))).toEqual(base);
  });
  test.each([
    "repo",
    "owner",
    "tokenEnv",
    "pollSeconds",
    "retryHoldMinutes",
    "stages",
    "privateClonePath",
    "rulebookFiles",
    "logPath",
    "model",
  ])("refuses a config without %s", (key) => {
    expect(() => parseConfig(JSON.stringify(without(key)))).toThrow(/config/);
  });
  test("reads the optional model.maxInputChars, and leaves it out when unset", () => {
    const model = { ...base.model, maxInputChars: 20000 };
    expect(parseConfig(JSON.stringify({ ...base, model })).model.maxInputChars).toBe(20000);
    expect("maxInputChars" in parseConfig(JSON.stringify(base)).model).toBe(false);
  });
  test.each([0, -1, 1.5, "20000", null])("refuses model.maxInputChars %j", (v) => {
    const model = { ...base.model, maxInputChars: v };
    expect(() => parseConfig(JSON.stringify({ ...base, model }))).toThrow("model.maxInputChars");
  });
  test.each(["baseUrl", "name", "timeoutMs"])("refuses a model without %s", (key) => {
    const { [key]: _gone, ...model } = base.model as unknown as Record<string, unknown>;
    expect(() => parseConfig(JSON.stringify({ ...base, model }))).toThrow(`model.${key}`);
  });
  test.each([
    ["not JSON", "{"],
    ["not an object", "[]"],
    ["a repo that is not owner/name", JSON.stringify({ ...base, repo: "commons" })],
    ["an owner that is not a login", JSON.stringify({ ...base, owner: "a/b" })],
    ["a zero poll interval", JSON.stringify({ ...base, pollSeconds: 0 })],
    [
      "a rulebook file outside the rulebook folder",
      JSON.stringify({ ...base, rulebookFiles: ["../x.json"] }),
    ],
    ["an absolute rulebook file", JSON.stringify({ ...base, rulebookFiles: ["/etc/passwd"] })],
    ["a stage list of numbers", JSON.stringify({ ...base, stages: [1] })],
  ])("refuses %s", (_name, text) => {
    expect(() => parseConfig(text)).toThrow(/config/);
  });
  test("loadConfig names a file it cannot read", () => {
    const path = join(mkdtempSync(join(tmpdir(), "bot-cfg-")), "missing.json");
    expect(() => loadConfig(path)).toThrow(path);
  });
  test("loadConfig reads a file", () => {
    const path = join(mkdtempSync(join(tmpdir(), "bot-cfg-")), "bot.json");
    writeFileSync(path, JSON.stringify(base));
    expect(loadConfig(path)).toEqual(base);
  });
});

describe("the approver key and the hold stage", () => {
  const withHold = { ...base, stages: ["first", "hold"], approver: "travis" };
  test("is read when given, and absent from a config that does not list hold", () => {
    expect(parseConfig(JSON.stringify(withHold)).approver).toBe("travis");
    expect("approver" in parseConfig(JSON.stringify(base))).toBe(false);
  });
  test.each([
    ["hold listed with no approver", { ...withHold, approver: undefined }, /approver is required/],
    ["hold listed with an empty approver", { ...withHold, approver: " " }, /approver/],
    ["hold listed with an approver that is not a string", { ...withHold, approver: 7 }, /approver/],
    ["hold not last", { ...withHold, stages: ["hold", "first"] }, /last stage/],
  ])("refuses %s", (_name, cfg, message) => {
    expect(() => parseConfig(JSON.stringify(cfg))).toThrow(message);
  });
});

describe("resolveStages", () => {
  const ok: Stage = async () => ({ outcome: "pass", reason: "" });
  test("returns the stages in the configured order", () => {
    expect(resolveStages(["b", "a"], { a: ok, b: ok }).map((s) => s.name)).toEqual(["b", "a"]);
  });
  test("refuses an empty list", () => {
    expect(() => resolveStages([], { a: ok })).toThrow(/empty/);
  });
  test.each(["nope", "toString", "__proto__"])("refuses the unknown stage %s", (name) => {
    expect(() => resolveStages([name], { a: ok })).toThrow(/unknown stage/);
  });
  test("the shipped registry holds the landed stages, and a stage not in it cannot start", () => {
    // decision #4: moderation is minimal and built in stages: the registry holds only the stages landed so far, and a stage not in it cannot start.
    expect(Object.keys(stageRegistry)).toEqual(["format", "scan", "agent-loop", "hold"]);
    expect(
      resolveStages(["format", "scan", "agent-loop", "hold"], stageRegistry).map((s) => s.name),
    ).toEqual(["format", "scan", "agent-loop", "hold"]);
    expect(() => resolveStages(["friction"], stageRegistry)).toThrow(/unknown stage/);
  });
});

describe("bot.config.example.json", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const exampleText = read("../../bot.config.example.json");
  const example = JSON.parse(exampleText) as Record<string, unknown>;
  /** The key names parseConfig reads: str/positive/positiveInt/strings calls and o["..."] reads. */
  const parserSource = read("../../src/bot/config.ts");
  const keysRead = (pattern: RegExp) =>
    new Set([...parserSource.matchAll(pattern)].map((m) => m[1] as string));
  const modelKeys = keysRead(/(?:str|positive|positiveInt)\(m, "(\w+)"/g);
  const topKeys = new Set([
    ...keysRead(/(?:str|positive|positiveInt|strings)\(o, "(\w+)"/g),
    ...keysRead(/\bo\["(\w+)"\]/g),
  ]);
  for (const k of keysRead(/\bm\["(\w+)"\]/g)) modelKeys.add(k);

  test("loads with parseConfig, and every stage in it is in the registry", () => {
    const cfg = parseConfig(exampleText);
    expect(cfg.stages).toEqual(["format", "scan", "agent-loop", "hold"]);
    expect(resolveStages(cfg.stages, stageRegistry).map((s) => s.name)).toEqual(cfg.stages);
  });
  test("holds every key parseConfig reads, top level and under model, and no other", () => {
    expect(topKeys.size).toBeGreaterThan(10);
    expect(modelKeys.size).toBeGreaterThanOrEqual(4);
    const { model, ...top } = example;
    expect(new Set(Object.keys(top))).toEqual(new Set([...topKeys].filter((k) => k !== "model")));
    expect(new Set(Object.keys(model as object))).toEqual(modelKeys);
  });
  test("holds no token and no real host path", () => {
    expect(exampleText).not.toMatch(/\/(?:Users|home)\/|gh[pousr]_|github_pat_/);
  });
});
