import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { appendRow, needsDecision, readRows } from "../../src/bot/decision-log.ts";
import { outOfScopePaths } from "../../src/bot/scope.ts";
import type { DecisionRow, Outcome } from "../../src/bot/types.ts";
import { botDirs } from "../helpers/bot.ts";

const row = (outcome: Outcome, at = "2026-11-07T08:00:00.000Z", head = "abc"): DecisionRow => ({
  pr: 7,
  stage: "s",
  model: null,
  outcome,
  reason: "r",
  at,
  head,
});

describe("the decision log", () => {
  test("appends one JSON line per row with every field", async () => {
    const d = botDirs();
    await appendRow(d.logPath, row("pass"));
    await appendRow(d.logPath, { ...row("hold"), model: "qwen" });
    const lines = readFileSync(d.logPath, "utf8").split("\n");
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[1] ?? "")).toEqual({ ...row("hold"), model: "qwen" });
    expect(Object.keys(JSON.parse(lines[0] ?? "")).sort()).toEqual([
      "at",
      "head",
      "model",
      "outcome",
      "pr",
      "reason",
      "stage",
    ]);
  });
  test("a row that cannot be written throws", async () => {
    const d = botDirs();
    await expect(appendRow(join(d.root, "no-such-dir", "log"), row("pass"))).rejects.toThrow();
  });
  test("a missing log reads as empty; a damaged line is skipped", async () => {
    const d = botDirs();
    expect(await readRows(d.logPath)).toEqual([]);
    writeFileSync(d.logPath, `${JSON.stringify(row("pass"))}\nnot json\n{"pr":1}\n\n`);
    expect(await readRows(d.logPath)).toEqual([row("pass")]);
  });
  test("a log that cannot be read at all throws", async () => {
    await expect(readRows(botDirs().logDir)).rejects.toThrow();
  });
});

describe("needsDecision", () => {
  const now = new Date("2026-11-07T09:00:00.000Z");
  const hour = 3_600_000;
  const cases: [string, DecisionRow[], string, number, boolean][] = [
    ["no rows", [], "abc", 7, true],
    ["a reject on this head", [row("reject")], "abc", 7, false],
    ["a quarantine on this head", [row("quarantine")], "abc", 7, false],
    ["a hold less than the retry ago", [row("hold", "2026-11-07T08:30:00.000Z")], "abc", 7, false],
    ["a hold the retry ago", [row("hold", "2026-11-07T08:00:00.000Z")], "abc", 7, true],
    ["a reject on an older head", [row("reject", undefined, "old")], "abc", 7, true],
    ["a reject on another pull request", [{ ...row("reject"), pr: 8 }], "abc", 7, true],
    ["a pass that never reached the merge", [row("pass")], "abc", 7, true],
    [
      "a hold after a pass",
      [row("pass"), row("hold", "2026-11-07T08:59:00.000Z")],
      "abc",
      7,
      false,
    ],
  ];
  test.each(cases)("%s", (_name, rows, head, pr, expected) => {
    expect(needsDecision(rows, pr, head, now, hour)).toBe(expected);
  });
});

describe("outOfScopePaths", () => {
  const paths = (...p: string[]) => p.map((path) => ({ path }));
  test.each([
    [paths("board/a/b.md", "wiki/t/t.md", "wiki/index.md"), []],
    [paths("board/a/b.md", "src/bot/main.ts"), ["src/bot/main.ts"]],
    [paths(".github/workflows/check.yml"), [".github/workflows/check.yml"]],
    [
      paths("boards/x.md", "wikis/x.md", "board", "README.md"),
      ["boards/x.md", "wikis/x.md", "board", "README.md"],
    ],
    [[{ path: "board/a/b.md", previous: "docs/x.md" }], ["docs/x.md"]],
    [[{ path: "docs/x.md", previous: "board/a/b.md" }], ["docs/x.md"]],
    [[], []],
  ])("%j", (files, expected) => {
    expect(outOfScopePaths(files)).toEqual(expected);
  });
});
