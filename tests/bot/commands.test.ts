import { describe, expect, test, vi } from "vitest";
import { API, files, merge, merges, pulls, run } from "../helpers/botrun.ts";
import { commandRun, commentsSince, inline, pullInfo } from "../helpers/commands.ts";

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

/** The comment listing the pass reads, answered with a server error. */
const listingFails = inline(
  "GET",
  "/issues/comments?since=2026-11-07T10:00:00Z&per_page=100&page=1",
  500,
  {},
);

describe("a handler that throws", () => {
  const gone = inline("GET", "/pulls/5", 404, {});
  test.each([
    ["lift", "travis", "ada", "lift"],
    ["retract", "travis", "ada", "retract"],
    ["a reply", "ada", "ada", "appeal"],
  ])(
    "%s leaves one error row under its own stage, handled once, and the cursor moves",
    async (_n, login, quarantined, stage) => {
      const body = stage === "appeal" ? "please look again" : stage;
      const r = await commandRun([commentsSince([{ id: 1, pr: 5, login, body }]), gone, noPulls], {
        quarantined: [quarantined],
      });
      expect(r.rows.map((l) => [l.stage, l.outcome, l.head])).toEqual([
        [stage, "hold", "comment:1"],
        ["comments", "pass", "since:2026-11-07T10:01:00Z"],
      ]);
      expect(r.rows[0].reason).toMatch(/^error: .*404/);
      expect(r.isQuarantined("ada")).toBe(true);
    },
  );
  test("a comment listing that fails leaves the cursor where it was", async () => {
    const r = await commandRun([listingFails, noPulls]);
    expect(r.rows).toEqual([]);
  });
});

describe("a comment pass that fails", () => {
  test("is reported, and the open pull requests are still decided", async () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const r = await commandRun([
        listingFails,
        pulls("pulls.json"),
        files(7, "files-board.json"),
        merge(7),
      ]);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^bot: comments not handled: /));
      expect(merges(r.calls)).toHaveLength(1);
      expect(r.rows.map((l) => l.stage)).toEqual(["first", "second", "merge"]);
    } finally {
      warn.mockRestore();
    }
  });
});
