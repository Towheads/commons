import { describe, expect, test } from "vitest";
import { API, pulls, run } from "../helpers/botrun.ts";
import { commandRun, commentsSince, pullInfo } from "../helpers/commands.ts";

const noPulls = pulls("comments-empty.json");

describe("retract and lift from anyone but the owner, and words that are not the whole text", () => {
  test.each([
    ["retract", "mallory", "retract"],
    ["lift", "mallory", "lift"],
    ["a quarantined poster's own lift", "ada", "lift"],
    ["retract with more words", "travis", "retract please"],
    ["lift with more words", "travis", "please lift"],
  ])("%s does nothing", async (_n, login, body) => {
    const r = await commandRun([commentsSince([{ id: 1, pr: 5, login, body }]), noPulls], {
      quarantined: ["ada"],
    });
    expect(r.isQuarantined("ada")).toBe(true);
    expect(r.calls.map((c) => `${c.method} ${c.url.slice(API.length)}`)).toEqual([
      "GET /issues/comments?since=2026-11-07T10:00:00Z&per_page=100&page=1",
      "GET /pulls?state=open&per_page=100&page=1",
    ]);
    expect(r.rows.map((l) => l.stage)).toEqual(["comments"]);
  });
});

describe("the comment cursor", () => {
  test("the first pass starts at now: it reads no comments, and writes the cursor", async () => {
    const r = await run([noPulls], async () => ({ outcome: "pass", reason: "ok" }));
    expect(r.calls.some((c) => c.url.includes("/issues/comments"))).toBe(false);
    expect(r.rows).toEqual([expect.objectContaining({ stage: "comments", pr: 0 })]);
  });
  test("a command already in the log is not acted on again", async () => {
    const done = {
      pr: 5,
      stage: "lift",
      model: null,
      outcome: "pass",
      reason: "x",
      at: "2026-11-07T10:01:00Z",
      head: "comment:1",
    };
    const r = await commandRun(
      [
        commentsSince([{ id: 1, pr: 5, login: "travis", body: "lift" }]),
        pullInfo(5, "ada", false),
        noPulls,
      ],
      { quarantined: ["ada"], rows: [done] },
    );
    expect(r.isQuarantined("ada")).toBe(true);
    expect(r.rows.map((l) => l.stage)).toEqual(["lift", "comments"]);
  });
});
