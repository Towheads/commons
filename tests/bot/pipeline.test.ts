import { describe, expect, test } from "vitest";
import { runPipeline } from "../../src/bot/pipeline.ts";
import {
  type DecisionRow,
  type ModelClient,
  type NamedStage,
  OUTCOMES,
  type Outcome,
  type Stage,
  type StageResult,
} from "../../src/bot/types.ts";

<<<<<<< HEAD
const pull = {
  number: 7,
  head: "abc",
  title: "t",
  author: "ada",
  files: [],
  rulebook: {},
  read: async () => "",
};
=======
const repo = { blob: async () => "", mainBoard: async () => [] };
const pull = { number: 7, head: "abc", title: "t", author: "ada", files: [], rulebook: {}, repo };
>>>>>>> origin/main
const model: ModelClient = { name: "qwen", chat: async () => "ok" };

function setup(appendRow?: (row: DecisionRow) => Promise<void>) {
  const rows: DecisionRow[] = [];
  const deps = {
    model,
    now: () => new Date("2026-11-07T08:00:00Z"),
    appendRow:
      appendRow ??
      (async (row: DecisionRow) => {
        rows.push(row);
      }),
  };
  return { rows, deps };
}

const says =
  (outcome: Outcome): Stage =>
  async () => ({ outcome, reason: `says ${outcome}` });
const named = (...stages: [string, Stage][]): NamedStage[] =>
  stages.map(([name, run]) => ({ name, run }));

describe("the stages run in order and stop at the first that does not pass", () => {
  // Typed over every Outcome: an outcome added to the type with no entry here fails the type check,
  // and the table below is driven by the outcome list itself, so it gets a row at every position.
  const stops: Record<Outcome, boolean> = {
    pass: false,
    hold: true,
    quarantine: true,
    reject: true,
  };
  const positions = [0, 1, 2];
  for (const at of positions) {
    for (const outcome of OUTCOMES) {
      test(`${outcome} at position ${at} ${stops[outcome] ? "decides, and later stages do not run" : "lets every stage run"}`, async () => {
        const ran: string[] = [];
        const stages = named(
          ...[0, 1, 2].map((i): [string, Stage] => [
            `s${i}`,
            async (ctx) => {
              ran.push(`s${i}`);
              return says(i === at ? outcome : "pass")(ctx);
            },
          ]),
        );
        const { rows, deps } = setup();
        const decision = await runPipeline(stages, pull, deps);
        const reached = stops[outcome] ? at + 1 : 3;
        expect(ran).toEqual(["s0", "s1", "s2"].slice(0, reached));
        expect(rows.map((r) => r.stage)).toEqual(["s0", "s1", "s2"].slice(0, reached));
        expect(rows[at]?.outcome).toBe(outcome);
        if (stops[outcome]) {
          expect(decision).toEqual({ stage: `s${at}`, outcome, reason: `says ${outcome}` });
        } else {
          expect(decision.outcome).toBe("pass");
        }
      });
    }
  }
<<<<<<< HEAD
  test("a stage's context holds the pull request, rulebook, model and a reader, and no merge, comment or log handle", async () => {
=======
  test("a stage's context holds the pull request, rulebook, model and a read-only repo reader, and no merge, comment or log handle", async () => {
>>>>>>> origin/main
    let keys: string[] = [];
    let modelKeys: string[] = [];
    let repoKeys: string[] = [];
    const spy: Stage = async (ctx) => {
      keys = Object.keys(ctx).sort();
      modelKeys = Object.keys(ctx.model).sort();
      repoKeys = Object.keys(ctx.repo).sort();
      return { outcome: "pass", reason: "seen" };
    };
    const { deps } = setup();
    await runPipeline(named(["spy", spy]), pull, deps);
    expect(keys).toEqual([
      "author",
      "files",
      "head",
      "model",
      "number",
<<<<<<< HEAD
      "read",
=======
      "repo",
>>>>>>> origin/main
      "rulebook",
      "title",
    ]);
    expect(modelKeys).toEqual(["chat", "name"]);
    expect(repoKeys).toEqual(["blob", "mainBoard"]);
  });
  test("all pass is a pass with one row per stage", async () => {
    const { rows, deps } = setup();
    const d = await runPipeline(named(["a", says("pass")], ["b", says("pass")]), pull, deps);
    expect(d.outcome).toBe("pass");
    expect(rows.map((r) => r.stage)).toEqual(["a", "b"]);
  });
  test("no stages is a hold, never a vacuous pass", async () => {
    const { deps } = setup();
    expect((await runPipeline([], pull, deps)).outcome).toBe("hold");
  });
});

describe("a failure is a hold, never a pass", () => {
  const bad: [string, Stage][] = [
    ["throws", async () => Promise.reject(new Error("boom"))],
    ["throws a non-error", async () => Promise.reject("plain")],
    ["returns nothing", (async () => undefined) as unknown as Stage],
    [
      "returns an unknown outcome",
      (async () => ({ outcome: "ok", reason: "" })) as unknown as Stage,
    ],
    ["returns no reason", (async () => ({ outcome: "pass" })) as unknown as Stage],
    [
      "passes after its model call failed",
      async (ctx) => {
        await ctx.model.chat([]).catch(() => undefined);
        return { outcome: "pass", reason: "swallowed" } satisfies StageResult;
      },
    ],
  ];
  test.each(bad)("a stage that %s", async (_name, run) => {
    const { rows, deps } = setup();
    deps.model = { name: "qwen", chat: async () => Promise.reject(new Error("timed out")) };
    const d = await runPipeline(named(["x", run], ["y", says("pass")]), pull, deps);
    expect(d.outcome).toBe("hold");
    expect(rows.map((r) => r.outcome)).toEqual(["hold"]);
  });
  test("the error is the reason", async () => {
    const { deps } = setup();
    const d = await runPipeline(named(["x", bad[0]?.[1] as Stage]), pull, deps);
    expect(d.reason).toContain("boom");
  });
  test("a model failure's error is the reason", async () => {
    const { deps } = setup();
    deps.model = { name: "qwen", chat: async () => Promise.reject(new Error("timed out")) };
    const d = await runPipeline(named(["x", bad[5]?.[1] as Stage]), pull, deps);
    expect(d.reason).toContain("timed out");
  });
  test("a row that cannot be written holds, even for a pass", async () => {
    const { deps } = setup(async () => Promise.reject(new Error("disk full")));
    const d = await runPipeline(named(["x", says("pass")]), pull, deps);
    expect(d).toMatchObject({ outcome: "hold", stage: "x" });
    expect(d.reason).toContain("disk full");
  });
});

describe("the log row", () => {
  test("names the model only for a stage that called it", async () => {
    const { rows, deps } = setup();
    const asks: Stage = async (ctx) => {
      await ctx.model.chat([]);
      return { outcome: "pass", reason: "asked" };
    };
    await runPipeline(named(["plain", says("pass")], ["asks", asks]), pull, deps);
    expect(rows.map((r) => r.model)).toEqual([null, "qwen"]);
    expect(rows[1]).toEqual({
      pr: 7,
      stage: "asks",
      model: "qwen",
      outcome: "pass",
      reason: "asked",
      at: "2026-11-07T08:00:00.000Z",
      head: "abc",
    });
  });
});
