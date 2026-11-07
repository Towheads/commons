import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadRulebook } from "../../src/bot/rulebook.ts";
import { botDirs } from "../helpers/bot.ts";

describe("loadRulebook", () => {
  test("reads each listed file, keyed by its name", async () => {
    const d = botDirs({ "a.json": '{"x":1}', "b.json": "[2]" });
    expect(await loadRulebook(d.clone, ["a.json", "b.json"])).toEqual({
      "a.json": { x: 1 },
      "b.json": [2],
    });
  });
  test("reads the files again on every call", async () => {
    const d = botDirs({ "a.json": '{"x":1}' });
    await loadRulebook(d.clone, ["a.json"]);
    writeFileSync(join(d.clone, "rulebook", "a.json"), '{"x":2}');
    expect(await loadRulebook(d.clone, ["a.json"])).toEqual({ "a.json": { x: 2 } });
  });
  test("refuses, naming the path, when the clone is absent", async () => {
    const d = botDirs();
    rmSync(d.clone, { recursive: true });
    await expect(loadRulebook(d.clone, ["limits.json"])).rejects.toThrow(d.clone);
  });
  test("refuses, naming the path, when the clone path is a file", async () => {
    const d = botDirs();
    await expect(loadRulebook(join(d.clone, "rulebook", "limits.json"), [])).rejects.toThrow(
      /not a directory/,
    );
  });
  test("refuses, naming the file, when a listed file is missing", async () => {
    const d = botDirs();
    await expect(loadRulebook(d.clone, ["gone.json"])).rejects.toThrow(
      join(d.clone, "rulebook", "gone.json"),
    );
  });
  test.each([
    ["empty", ""],
    ["truncated", '{"x":'],
    ["not JSON", "postsPerDay: 3"],
  ])("refuses, naming the file, when it is %s", async (_name, text) => {
    const d = botDirs({ "bad.json": text });
    await expect(loadRulebook(d.clone, ["bad.json"])).rejects.toThrow(
      `${join(d.clone, "rulebook", "bad.json")} does not parse`,
    );
  });
  test("a listed name that is a folder is refused", async () => {
    const d = botDirs();
    mkdirSync(join(d.clone, "rulebook", "dir.json"));
    await expect(loadRulebook(d.clone, ["dir.json"])).rejects.toThrow(/dir\.json/);
  });
});
