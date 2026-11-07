import { describe, expect, test } from "vitest";
import { parseVerdict, scan } from "../../src/bot/stages/scan.ts";
import type { ModelClient, PullContext, StageRead } from "../../src/bot/types.ts";
import { fixture } from "../helpers/replay.ts";

const rules = JSON.parse(fixture("scan-rulebook.json")) as Record<string, unknown>;

describe("the model's reply", () => {
  test.each([
    ["strict JSON pass", '{"verdict":"pass","reasoning":"ok"}', "pass"],
    ["a fenced JSON pass", '```json\n{"verdict":"pass"}\n```', "pass"],
    ["a quarantine", '{"verdict":"quarantine","reasoning":"bad"}', "quarantine"],
    ["a quarantine without reasoning", '{"verdict":"quarantine"}', "quarantine"],
    ["a quarantine with empty reasoning", '{"verdict":"quarantine","reasoning":" "}', "quarantine"],
    ["chatter around the JSON", 'Sure: {"verdict":"pass"}', undefined],
    ["an unknown verdict", '{"verdict":"maybe"}', undefined],
    ["no verdict", '{"reasoning":"x"}', undefined],
    ["an array", '[{"verdict":"pass"}]', undefined],
    ["null", "null", undefined],
    ["empty", "", undefined],
    ["two fences", '```\n{"verdict":"pass"}\n```\n```\n{}\n```', undefined],
  ])("%s", (_n, text, want) => {
    expect(parseVerdict(text)?.verdict).toBe(want);
  });
  test("a quarantine without reasoning logs a placeholder", () => {
    expect(parseVerdict('{"verdict":"quarantine"}')?.reasoning).toBe("the model gave no reasoning");
  });
});

/** The stage alone, with a scripted model and a reader. */
function ctx(paths: { path: string; previous?: string }[], says: string[], over = {}) {
  const asked: string[] = [];
  const model: ModelClient = {
    name: "m",
    chat: async () => {
      asked.push("x");
      return says[asked.length - 1] ?? "";
    },
  };
  const c: PullContext = {
    number: 1,
    head: "h",
    title: "t",
    author: "a",
    files: paths.map((f) => ({ status: "added", sha: "b", ...f })),
    repo: { blob: async () => "", mainBoard: async () => [] },
    model,
    rulebook: { "scan.json": { ...rules, ...over } },
    read: async (p) => `text of ${p}`,
    world: {} as unknown as StageRead,
  };
  return { c, asked };
}
const post = (n: number) => ({ path: `board/t/2026110${n}T000000Z-ada.md` });
const pass = '{"verdict":"pass"}';
const bad = '{"verdict":"quarantine","reasoning":"r"}';

describe("what the stage scans", () => {
  test.each([
    ["no files", []],
    ["a wiki document", [{ path: "wiki/a/b.md" }]],
    ["the compiled thread", [{ path: "board/t/thread.md" }]],
    ["a non-Markdown attachment", [{ path: "board/t/x.png" }]],
    ["a post renamed in", [{ path: "board/t/a.md", previous: "board/s/a.md" }]],
    ["a post among a wiki edit", [post(1), { path: "wiki/a/b.md" }]],
  ])("holds %s without asking the model", async (_n, paths) => {
    const { c, asked } = ctx(paths, [pass]);
    expect((await scan(c)).outcome).toBe("hold");
    expect(asked).toEqual([]);
  });
  test("holds a post over the rulebook's size cap without asking the model", async () => {
    const { c, asked } = ctx([post(1)], [pass], { maxChars: 5 });
    expect((await scan(c)).outcome).toBe("hold");
    expect(asked).toEqual([]);
  });
  test.each([
    ["prompt", { prompt: "" }],
    ["patterns", { patterns: "x" }],
    ["notice", { notice: 3 }],
    ["maxChars", { maxChars: 0 }],
    ["maxChars", { maxChars: "9" }],
  ])("throws, so the pipeline holds, on a bad %s in the rulebook", async (_n, over) => {
    await expect(scan(ctx([post(1)], [pass], over).c)).rejects.toThrow("scan.json");
  });
  test("throws when the rulebook has no scan.json", async () => {
    const { c } = ctx([post(1)], [pass]);
    await expect(scan({ ...c, rulebook: {} })).rejects.toThrow("scan.json");
  });
  test.each([
    ["pass, pass", [pass, pass], "pass"],
    ["pass, hold", [pass, "junk"], "hold"],
    ["hold, quarantine", ["junk", bad], "quarantine"],
    ["quarantine first", [bad, pass], "quarantine"],
  ])("the worst of two posts wins: %s", async (_n, says, want) => {
    expect((await scan(ctx([post(1), post(2)], says).c)).outcome).toBe(want);
  });
});
