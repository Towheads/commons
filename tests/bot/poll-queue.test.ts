import { writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { appendRow, readRows } from "../../src/bot/decision-log.ts";
import { hold } from "../../src/bot/stages/hold.ts";
import { type CycleDeps, runCycle } from "../../src/bot/watch.ts";
import { botDirs, heldRow, holdWorld, sampleConfig } from "../helpers/bot.ts";
import { API, comments, files, holds, pulls, run } from "../helpers/botrun.ts";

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

describe("the daily queue, run once by each pass", () => {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  /** A model that ranks the numbers it is shown in reverse, and counts its calls. */
  const reversing = (seen: string[][]) => async (m: { content: string }[]) => {
    const text = m[1]?.content.split("Already queued")[0] ?? "";
    const prs = [...text.matchAll(/### PR (\d+)/g)].map((x) => Number(x[1]));
    seen.push(prs.map(String));
    const ranking = prs.reverse().map((pr) => ({ pr, reason: `reason ${pr}`, duplicateOf: null }));
    return JSON.stringify({ ranking });
  };
  /** A pass over `n` new first posts, on a clock the test moves; the log is the real file. */
  function cycle(n: number, seen: string[][]) {
    const w = holdWorld({
      pulls: nums(n).map((i) => ({ number: i, posted: `2026-11-07T0${i % 9}:00:00Z` })),
      chat: reversing(seen),
    });
    const clock = { at: "2026-11-07T10:00:00Z" };
    const deps: CycleDeps = {
      config: {
        ...sampleConfig(w.dirs.clone, w.dirs.logPath),
        stages: ["hold"],
        approver: "travis",
        retryHoldMinutes: 100_000,
      },
      github: {
        ...w.world.github,
        listCommentsSince: async () => [],
        login: async () => "commons-bot",
        mainHead: async () => "c0ffee",
        tree: async () => [],
      },
      stages: [{ name: "hold", run: hold }],
      model: w.world.model,
      appendRow: (row) => appendRow(w.dirs.logPath, row),
      now: () => new Date(clock.at),
      warn: w.world.warn,
    };
    const ranks = () => w.calls.filter((c) => /^comment \d+ .*\bRank \d+/s.test(c));
    return { w, deps, clock, ranks, labels: () => w.calls.filter((c) => c.startsWith("label ")) };
  }

  test("eleven first posts held in one pass are ranked in one batch, and the model's order picks the ten", async () => {
    const seen: string[][] = [];
    const c = cycle(11, seen);
    expect(await runCycle(c.deps)).toBe(11);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.sort()).toEqual(nums(11).map(String).sort());
    // the model reverses the batch, so pull 1 is last: it alone is not shown
    expect(c.labels().sort()).toEqual(
      nums(11)
        .slice(1)
        .map((i) => `label ${i} first-post-today`)
        .sort(),
    );
    expect(c.ranks()).toHaveLength(10);
    const marks = (await readRows(c.w.dirs.logPath)).filter((r) => r.stage === "queue");
    const waiting = marks.filter((r) => JSON.parse(r.reason).state === "waiting");
    expect(waiting.map((r) => r.pr)).toEqual([1]);
  });

  test("the first pass of a new UTC day, with no pull request due, unlabels yesterday's posts and shows the waiting", async () => {
    const c = cycle(12, []);
    await runCycle(c.deps);
    expect(c.labels()).toHaveLength(10);
    c.clock.at = "2026-11-08T00:05:00Z";
    const before = c.w.calls.length;
    expect(await runCycle(c.deps)).toBe(0);
    const added = c.w.calls.slice(before);
    expect(added.filter((x) => x.startsWith("unlabel "))).toHaveLength(10);
    const shown = added.filter((x) => x.startsWith("label "));
    expect(shown).toHaveLength(2);
    expect(added.filter((x) => x.includes("Rank 1 in the queue for 2026-11-08"))).toHaveLength(1);
    expect(added.some((x) => x.startsWith("warn"))).toBe(false);
  });

  test("a queue that fails is reported and does not fail the pass or release a hold", async () => {
    const c = cycle(2, []);
    const github = {
      ...c.deps.github,
      removeLabel: async () => {},
      addLabel: async () => {
        throw new Error("labels are down");
      },
    };
    const deps = { ...c.deps, github };
    expect(await runCycle(deps)).toBe(2);
    expect(c.w.calls).toContain("warn queue not run: labels are down");
    expect((await readRows(c.w.dirs.logPath)).filter((r) => r.stage === "merge")).toEqual([]);
  });

  test("no hold stage, no queue: the pass makes no extra GitHub call", async () => {
    const c = cycle(1, []);
    let lists = 0;
    const github = { ...c.deps.github, listOpenPulls: async () => (lists++, []) };
    const deps = { ...c.deps, github, config: { ...c.deps.config, stages: ["first"] } };
    await runCycle(deps);
    expect(lists).toBe(1);
  });
});
