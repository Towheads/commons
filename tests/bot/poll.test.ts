import { writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { type CycleDeps, watch } from "../../src/bot/watch.ts";
import { botDirs, heldRow, sampleConfig } from "../helpers/bot.ts";
import { API, comments, files, holds, pulls, run } from "../helpers/botrun.ts";

/** A watcher whose GitHub fails on its first pass and is empty after; `stop` flips after `passes`. */
function setup(passes: number, pollSeconds = 60) {
  const dirs = botDirs();
  const state = { passes: 0, sleeps: [] as number[], warnings: [] as string[] };
  const deps = {
    config: { ...sampleConfig(dirs.clone, dirs.logPath), pollSeconds },
    github: {
      async listOpenPulls() {
        state.passes++;
        if (state.passes === 1) throw new Error("GitHub is down");
        return [];
      },
    },
    appendRow: async () => {},
    warn: (m: string) => state.warnings.push(m),
    now: () => new Date(),
  } as unknown as CycleDeps;
  const sleep = async (ms: number) => {
    state.sleeps.push(ms);
  };
  return { deps, sleep, state, stop: () => state.passes >= passes };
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

describe("a post shown in today's queue", () => {
  const stamp = (d: Date) => d.toISOString();
  const seeded = (shown: boolean) => {
    const dirs = botDirs();
    const now = new Date();
    const rows = [
      { ...heldRow(7, stamp(new Date(now.getTime() - 60_000)), "a1b2c3d"), stage: "second" },
    ];
    if (shown)
      rows.push({
        ...rows[0],
        stage: "queue",
        reason: JSON.stringify({ state: "shown", day: stamp(now).slice(0, 10), pos: 1, rank: 1 }),
      } as never);
    writeFileSync(dirs.logPath, rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
    return dirs;
  };
  const ex = [pulls("pulls.json"), files(7, "files-board.json"), comments(7, "comments-held.json")];
  test("is decided again on the next pass, before the hourly retry, so the word lands within a cycle", async () => {
    const r = await run(ex, holds, seeded(true));
    expect(r.calls.map((c) => c.url)).toContain(`${API}/pulls/7/files?per_page=100&page=1`);
  });
  test("a held post not in today's queue waits for the hourly retry", async () => {
    const r = await run(ex, holds, seeded(false));
    expect(r.calls.map((c) => c.url)).not.toContain(`${API}/pulls/7/files?per_page=100&page=1`);
  });
});
