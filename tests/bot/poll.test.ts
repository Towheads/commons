import { describe, expect, test } from "vitest";
import { type CycleDeps, runCycle, watch } from "../../src/bot/watch.ts";
import { botDirs, sampleConfig } from "../helpers/bot.ts";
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
