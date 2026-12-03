import { describe, expect, test } from "vitest";
import { admit } from "../../src/bot/queue.ts";
import { plainLine } from "../../src/bot/rank.ts";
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

describe("a model failure while ranking", () => {
  const ok = (extra: object) => JSON.stringify({ ranking: [], ...extra });
  const bad: [string, (m: never) => Promise<string>][] = [
    [
      "a thrown call",
      async () => {
        throw new Error("studio off");
      },
    ],
    ["a reply that is not JSON", async () => "no idea"],
    ["a reply with no ranking", async () => ok({ ranking: undefined })],
    [
      "a ranking that omits a post",
      async () =>
        JSON.stringify({
          ranking: [
            { pr: 1, reason: "x" },
            { pr: 2, reason: "x" },
          ],
        }),
    ],
    [
      "a ranking that repeats a post",
      async () => JSON.stringify({ ranking: [1, 1, 2].map((pr) => ({ pr, reason: "x" })) }),
    ],
    [
      "a ranking that names an unknown post",
      async () => JSON.stringify({ ranking: [1, 2, 99].map((pr) => ({ pr, reason: "x" })) }),
    ],
    [
      "a ranking entry with no reason",
      async () => JSON.stringify({ ranking: [1, 2, 3].map((pr) => ({ pr })) }),
    ],
  ];
  test.each(bad)(
    "%s orders the day's queue by posted and says so, dropping none",
    async (_name, chat) => {
      const w = holdWorld({
        pulls: [
          { number: 1, posted: "2026-11-07T03:00:00Z" },
          { number: 2, posted: "2026-11-07T01:00:00Z" },
          { number: 3, posted: "2026-11-07T02:00:00Z" },
        ],
        rows: numbers(3).map((i) => heldRow(i, "2026-11-07T06:00:00Z")),
        now: NOW,
        chat: chat as never,
      });
      await admit(w.world);
      const sent = comments(w.calls);
      expect(sent.map((c) => Number(/^comment (\d+) /.exec(c)?.[1]))).toEqual([2, 3, 1]);
      expect(
        sent.every((c) => c.includes("The model was unavailable") && !c.includes("Reason:")),
      ).toBe(true);
      expect(labels(w.calls)).toHaveLength(3);
    },
  );
  test("with eleven posts keeps the eleventh, waiting, in posted order", async () => {
    const w = holdWorld({ ...flood(11), now: NOW, chat: bad[0]?.[1] as never });
    await admit(w.world);
    expect(marks(w.rows).filter((m) => m.state === "waiting")).toHaveLength(1);
    expect(marks(w.rows).filter((m) => m.state === "shown")).toHaveLength(10);
  });
});

describe("what the public comment may say", () => {
  test("cuts the model's reason to one plain line without mentions or links", () => {
    const line = plainLine(
      "See [this](http://x.io) @travis\nhttps://evil.example/a <b>hi</b> `code` www.x.io  end",
    );
    expect(line).toBe("See this travis bhi/b code end");
  });
  test.each([
    ["a reason over 200 characters", "x".repeat(500), `${"x".repeat(200)}… (+300 chars)`],
    ["a reason of exactly 200 characters", "x".repeat(200), "x".repeat(200)],
    ["a short reason", "fine", "fine"],
  ])("%s: the cut says what it cut, an uncut one is unchanged", (_n, reason, want) => {
    expect(plainLine(reason)).toBe(want);
  });
  test("shows a long reason in the comment with its cut marked", async () => {
    const chat = async () =>
      JSON.stringify({ ranking: [{ pr: 1, reason: "r".repeat(250), duplicateOf: null }] });
    const w = holdWorld({ ...flood(1), now: NOW, chat });
    await admit(w.world);
    expect(comments(w.calls)[0]).toContain(`Reason: ${"r".repeat(200)}… (+50 chars)`);
  });
  test("names a duplicate only when it is another held post", async () => {
    // decision #23: near-duplicates in the first-post queue are marked.
    const chat = async () =>
      JSON.stringify({
        ranking: [
          { pr: 1, reason: "first", duplicateOf: 2 },
          { pr: 2, reason: "second", duplicateOf: 99 },
        ],
      });
    const w = holdWorld({ ...flood(2), now: NOW, chat });
    await admit(w.world);
    const [first, second] = comments(w.calls);
    expect(first).toContain("Nearly duplicates held post #2.");
    expect(second).not.toContain("Nearly duplicates");
  });
  test("leaves out an author who is already approved", async () => {
    const w = holdWorld({ ...flood(2), approved: ["user2"], now: NOW, chat: reverse });
    await admit(w.world);
    expect(labels(w.calls)).toEqual(["label 1 first-post-today"]);
  });
});

describe("the post text a held pull request is ranked on", () => {
  const sent = async (files: { path: string }[]) => {
    const seen: string[] = [];
    const w = holdWorld({
      pulls: [{ number: 7 }],
      rows: [heldRow(7, "2026-11-07T06:00:00Z")],
      files: { 7: files },
      chat: async (m) => {
        seen.push(...m.map((x) => x.content));
        return reverse(m);
      },
    });
    await admit(w.world);
    return seen.join("\n");
  };
  test("never includes an image or a wiki page", async () => {
    const got = await sent([{ path: "wiki/t/after.png" }, { path: "wiki/t/t.md" }]);
    expect(got).toContain("### PR 7");
    expect(got).not.toContain("CONTENT OF");
  });
  test("is the board post, not the file listed first, and not thread.md", async () => {
    const got = await sent([
      { path: "wiki/t/after.png" },
      { path: "board/t/thread.md" },
      { path: "board/t/7.md" },
    ]);
    expect(got).toContain("body of 7");
    expect(got).not.toContain("CONTENT OF");
  });
});
