import { describe, expect, test } from "vitest";
import { appendRow, readRows } from "../../src/bot/decision-log.ts";
import { type CycleDeps, runCycle, watch } from "../../src/bot/watch.ts";
import { botDirs, holdWorld, sampleConfig } from "../helpers/bot.ts";
import { stubGithub } from "../helpers/github.ts";

/** The most times a test's loop may ask whether to stop: a pass that never counts ends it with a failure, not a timeout. */
const MOST_STOP_CHECKS = 50;

/** A model the poll tests never reach: a call fails the pass loudly. */
const noModel: CycleDeps["model"] = {
  name: "none",
  chat: async () => {
    throw new Error("model was not stubbed");
  },
};

/** A watcher whose GitHub fails on its first pass and is empty after; `stop` flips after `passes`. */
function setup(passes: number, pollSeconds = 60) {
  const dirs = botDirs();
  const state = { passes: 0, sleeps: [] as number[], warnings: [] as string[] };
  const deps = {
    config: { ...sampleConfig(dirs.clone, dirs.logPath), pollSeconds },
    github: stubGithub({
      login: async () => "commons-bot",
      listCommentsSince: async () => [],
      mainHead: async () => "c0ffee",
      tree: async () => [],
      async listOpenPulls() {
        state.passes++;
        if (state.passes === 1) throw new Error("GitHub is down");
        return [];
      },
    }),
    stages: [],
    model: noModel,
    appendRow: async () => {},
    warn: (m: string) => state.warnings.push(m),
    now: () => new Date(),
  } satisfies CycleDeps;
  const sleep = async (ms: number) => {
    state.sleeps.push(ms);
  };
  let asked = 0;
  const stop = () => state.passes >= passes || ++asked > MOST_STOP_CHECKS;
  return { deps, sleep, state, stop };
}

describe("watch, the polling loop", () => {
  test("keeps going after a pass that throws, and says so", async () => {
    const s = setup(2);
    await watch(s.deps, s.sleep, s.stop);
    expect(s.state.passes).toBe(2);
    expect(s.state.warnings).toEqual(["pass failed: GitHub is down"]);
  });
  test("sleeps pollSeconds in milliseconds between passes, and not after the last", async () => {
    const s = setup(3, 90);
    await watch(s.deps, s.sleep, s.stop);
    expect(s.state.passes).toBe(3);
    expect(s.state.sleeps).toEqual([90_000, 90_000]);
  });
  test("makes no pass when asked to stop before the first", async () => {
    const s = setup(0);
    await watch(s.deps, s.sleep, s.stop);
    expect(s.state.passes).toBe(0);
    expect(s.state.sleeps).toEqual([]);
  });
});

describe("runCycle when the derive pass fails", () => {
  test("warns, and still reads and decides the open pull requests", async () => {
    const dirs = botDirs();
    const listed: string[] = [];
    const warnings: string[] = [];
    const deps = {
      config: sampleConfig(dirs.clone, dirs.logPath),
      github: stubGithub({
        login: async () => "commons-bot",
        listCommentsSince: async () => [],
        mainHead: async () => {
          throw new Error("main unreadable");
        },
        tree: async () => [],
        async listOpenPulls() {
          listed.push("listOpenPulls");
          return [{ number: 9, head: "abc123", title: "t", author: "someone", draft: false }];
        },
      }),
      stages: [],
      model: noModel,
      appendRow: async () => {},
      warn: (m: string) => warnings.push(m),
      now: () => new Date(),
    } satisfies CycleDeps;
    const handled = await runCycle(deps);
    expect(listed).toEqual(["listOpenPulls"]);
    expect(warnings[0]).toBe("derive failed: main unreadable");
    expect(warnings[1]).toMatch(/^#9 not decided: /);
    expect(handled).toBe(0);
  });
});

describe("a pull request that is behind main, over two passes", () => {
  test("the first pass updates its branch; the second reads the new head clean, and merges it there", async () => {
    const w = holdWorld({ pulls: [{ number: 7, head: "old1" }] });
    const log: string[] = [];
    let head = "old1";
    let state = "behind";
    const github = {
      ...w.world.github,
      listCommentsSince: async () => [],
      login: async () => "commons-bot",
      mainHead: async () => "c0ffee",
      tree: async () => [],
      listOpenPulls: async () => [{ number: 7, head, title: "t", author: "ada" }],
      mergeState: async () => state,
      updateBranch: async (pr: number, expected: string) => {
        log.push(`update ${pr} ${expected}`);
        head = "new2";
        state = "clean";
      },
      squashMerge: async (pr: number, h: string) => {
        log.push(`merge ${pr} ${h}`);
      },
    };
    const deps: CycleDeps = {
      config: { ...sampleConfig(w.dirs.clone, w.dirs.logPath), stages: ["first"] },
      github,
      stages: [{ name: "first", run: async () => ({ outcome: "pass", reason: "ok" }) }],
      model: noModel,
      appendRow: (row) => appendRow(w.dirs.logPath, row),
      now: () => new Date("2026-11-27T10:00:00Z"),
      warn: (m) => log.push(`warn ${m}`),
    };
    expect(await runCycle(deps)).toBe(1);
    expect(log).toEqual(["update 7 old1"]);
    expect(w.calls.filter((c) => c.startsWith("comment"))).toEqual([]);
    expect(await runCycle(deps)).toBe(1);
    expect(log).toEqual(["update 7 old1", "merge 7 new2"]);
    const rows = (await readRows(w.dirs.logPath))
      .filter((r) => r.stage !== "comments")
      .map((r) => [r.stage, r.outcome, r.head]);
    expect(rows).toEqual([
      ["first", "pass", "old1"],
      ["update", "pass", "old1"],
      ["first", "pass", "new2"],
      ["merge", "pass", "new2"],
    ]);
  });
});

describe("watch with a self-update step", () => {
  test("ends before any pass when the step says newer code is in place", async () => {
    const { deps, sleep, state, stop } = setup(1);
    const ended = await watch(deps, sleep, stop, () => true);
    expect(ended).toBe("updated");
    expect(state.passes).toBe(0);
    expect(state.sleeps).toEqual([]);
  });

  test("asks before each pass, and ends at the first yes with the earlier passes done", async () => {
    const { deps, sleep, state, stop } = setup(5);
    let asks = 0;
    const ended = await watch(deps, sleep, stop, () => ++asks === 3);
    expect(ended).toBe("updated");
    expect(state.passes).toBe(2);
    expect(state.sleeps).toEqual([60_000, 60_000]);
  });

  test("keeps polling when the step never says yes", async () => {
    const { deps, sleep, state, stop } = setup(2);
    expect(await watch(deps, sleep, stop, () => false)).toBe("stopped");
    expect(state.passes).toBe(2);
  });
});
