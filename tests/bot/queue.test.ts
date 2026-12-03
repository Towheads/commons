import { describe, expect, test } from "vitest";
import { admit, DAILY_CAP, shownOn } from "../../src/bot/queue.ts";
import type { DecisionRow } from "../../src/bot/types.ts";
import { heldRow, holdWorld } from "../helpers/bot.ts";

const DAY = "2026-11-07";
const NOW = `${DAY}T10:00:00Z`;
const numbers = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
/** n held first posts, posted in reverse number order so `posted` and arrival order disagree. */
const flood = (n: number) => ({
  pulls: numbers(n).map((i) => ({ number: i, posted: `2026-11-07T0${9 - (i % 9)}:00:00Z` })),
  rows: numbers(n).map((i) => heldRow(i, "2026-11-07T06:00:00Z")),
});
/** A model that ranks the numbers it is shown in reverse, with a reason each. */
const reverse = async (m: { content: string }[]) => {
  const batch = (m[1]?.content.split("Already queued")[0] ?? "").matchAll(/### PR (\d+)/g);
  const prs = [...batch].map((x) => Number(x[1])).reverse();
  return JSON.stringify({
    ranking: prs.map((pr) => ({ pr, reason: `reason ${pr}`, duplicateOf: null })),
  });
};
const labels = (calls: string[]) => calls.filter((c) => c.startsWith("label "));
const comments = (calls: string[]) => calls.filter((c) => c.startsWith("comment "));
const marks = (rows: DecisionRow[]) =>
  rows.filter((r) => r.stage === "queue").map((r) => ({ pr: r.pr, ...JSON.parse(r.reason) }));

describe("the daily queue at the cap of ten", () => {
  test("the cap is ten", () => expect(DAILY_CAP).toBe(10));
  test.each([
    [9, 9, 0],
    [10, 10, 0],
    [11, 10, 1],
  ])("%i held posts: %i shown, %i waiting", async (held, shown, waiting) => {
    const w = holdWorld({ ...flood(held), now: NOW, chat: reverse });
    await admit(w.world);
    expect(labels(w.calls)).toHaveLength(shown);
    expect(comments(w.calls)).toHaveLength(shown);
    expect(new Set(labels(w.calls)).size).toBe(shown);
    expect(marks(w.rows).filter((m) => m.state === "waiting")).toHaveLength(waiting);
    expect([...shownOn(w.rows, DAY)]).toHaveLength(shown);
    const ranks = marks(w.rows)
      .filter((m) => m.state === "shown")
      .map((m) => m.rank);
    expect(ranks).toEqual(numbers(shown));
  });
  test("the model's order is the rank, with its reason in each comment; the eleventh has no label", async () => {
    // decision #23: the first-post queue shows at most ten a day, ordered by the model with a one-line reason each; the rest wait.
    const w = holdWorld({ ...flood(11), now: NOW, chat: reverse });
    await admit(w.world);
    expect(w.calls[0]).toContain("Rank 1 in the queue for 2026-11-07");
    expect(w.calls[0]).toMatch(/^comment 11 /);
    expect(w.calls[0]).toContain("Reason: reason 11");
    expect(labels(w.calls)).not.toContain("label 1 first-post-today");
    expect(marks(w.rows).find((m) => m.state === "waiting")?.pr).toBe(1);
  });
  test("a second run the same day shows nothing again", async () => {
    const w = holdWorld({ ...flood(11), now: NOW, chat: reverse });
    await admit(w.world);
    const before = w.calls.length;
    await admit(w.world);
    expect(w.calls).toHaveLength(before);
  });
  test("tops up through the day: a late arrival is shown while slots remain", async () => {
    const w = holdWorld({ ...flood(3), now: NOW, chat: reverse });
    await admit(w.world);
    expect(labels(w.calls)).toHaveLength(3);
    const late = holdWorld({
      pulls: [...flood(3).pulls, { number: 4, posted: "2026-11-07T01:00:00Z" }],
      rows: [...w.rows, heldRow(4, NOW)],
      now: NOW,
      chat: reverse,
    });
    await admit(late.world);
    expect(labels(late.calls)).toEqual(["label 4 first-post-today"]);
    expect(comments(late.calls)[0]).toContain("Rank 4 ");
  });
});

describe("the next day", () => {
  const second = async () => {
    const day1 = holdWorld({ ...flood(12), now: NOW, chat: reverse });
    await admit(day1.world);
    const day2 = holdWorld({
      ...flood(12),
      rows: day1.rows,
      now: "2026-11-08T00:05:00Z",
      chat: reverse,
    });
    await admit(day2.world);
    return { day1, day2 };
  };
  test("removes yesterday's label from open posts and expires them, never showing them again", async () => {
    const { day1, day2 } = await second();
    const yesterday = marks(day1.rows)
      .filter((m) => m.state === "shown")
      .map((m) => m.pr);
    expect(day2.calls.filter((c) => c.startsWith("unlabel "))).toHaveLength(10);
    expect(yesterday).toHaveLength(10);
    const shownToday = marks(day2.rows).filter(
      (m) => m.state === "shown" && m.day === "2026-11-08",
    );
    expect(shownToday.map((m) => m.pr).sort()).toEqual(
      numbers(12).filter((n) => !yesterday.includes(n)),
    );
    expect(shownToday.map((m) => m.rank)).toEqual([1, 2]);
  });
  test("the waiting keep their order and go first; new posts are ranked after them", async () => {
    const day1 = holdWorld({ ...flood(11), now: NOW, chat: reverse });
    await admit(day1.world);
    const waiting = marks(day1.rows).find((m) => m.state === "waiting")?.pr;
    const rows = [...day1.rows, ...[12, 13].map((i) => heldRow(i, "2026-11-07T20:00:00Z"))];
    const pulls = [...flood(11).pulls, { number: 12 }, { number: 13 }];
    const day2 = holdWorld({ pulls, rows, now: "2026-11-08T00:05:00Z", chat: reverse });
    await admit(day2.world);
    const order = comments(day2.calls).map((c) => Number(/^comment (\d+) /.exec(c)?.[1]));
    expect(order).toEqual([waiting, 13, 12]);
  });
});
