import { readdirSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Stage } from "../../src/bot/types.ts";
import { API, comments, files, merge, merges, postComment, pulls } from "../helpers/botrun.ts";
import { commandRun, commentsSince, inline, pullInfo, REASON } from "../helpers/commands.ts";

const never: Stage = async () => {
  throw new Error("a stage ran for a quarantined login");
};
const noPulls = pulls("comments-empty.json");
const MARKER = "<!-- commons-bot:quarantine -->";

describe("a quarantined login's pull request", () => {
  test.each([
    ["a post", files(7, "files-board.json")],
    ["a change outside board/ and wiki/", files(7, "files-outside.json")],
  ])("is quarantine before any other stage, even for %s, and never merged", async (_n, fl) => {
    const r = await commandRun(
      [pulls("pulls.json"), fl, comments(7, "comments-empty.json"), postComment(7), merge(7)],
      { quarantined: ["ada"], stage: never },
    );
    expect(r.rows.map((l) => [l.stage, l.outcome, l.pr, l.head])).toEqual([
      ["quarantine", "quarantine", 7, "a1b2c3d"],
    ]);
    expect(merges(r.calls)).toEqual([]);
    expect(r.calls.some((c) => c.url.includes("/files"))).toBe(false);
  });
  test("is told once, with the rulebook's reason and that a reply is the appeal", async () => {
    const r = await commandRun(
      [pulls("pulls.json"), comments(7, "comments-empty.json"), postComment(7)],
      { quarantined: ["ada"] },
    );
    expect(r.posted).toHaveLength(1);
    const body = JSON.parse(r.posted[0]?.body ?? "{}").body as string;
    expect(body).toContain(MARKER);
    expect(body).toContain(REASON);
    expect(body).toContain("reply on this pull request");
  });
  test("is not told twice", async () => {
    const seen = inline("GET", "/issues/7/comments?per_page=100&page=1", 200, [{ body: MARKER }]);
    const r = await commandRun([pulls("pulls.json"), seen], { quarantined: ["ada"] });
    expect(r.posted).toEqual([]);
    expect(r.rows.map((l) => l.outcome)).toEqual(["quarantine"]);
  });
  test("with no reason in the rulebook posts nothing and writes an error row; still quarantine", async () => {
    const r = await commandRun([pulls("pulls.json")], { quarantined: ["ada"], reason: null });
    expect(r.posted).toEqual([]);
    expect(r.rows.map((l) => [l.stage, l.outcome])).toEqual([
      ["quarantine", "quarantine"],
      ["quarantine", "hold"],
    ]);
    expect(r.rows[1].reason).toMatch(/^error: /);
  });
  test("reads the record without making the quarantine folder", async () => {
    const r = await commandRun([noPulls]);
    expect(readdirSync(r.dirs.clone).sort()).toEqual(["quarantine", "rulebook"]);
    expect(r.isQuarantined("ada")).toBe(false);
  });
});

describe("lift, from the owner", () => {
  const lift = commentsSince([{ id: 2, pr: 7, login: "travis", body: "LIFT" }]);
  test("clears the quarantine, and the lifted open pull request is decided afresh and merged", async () => {
    // decision #24: the owner lifts a quarantine with one word, and the account's pull request is decided afresh.
    const r = await commandRun(
      [
        lift,
        pullInfo(7, "ada", false),
        pulls("pulls.json"),
        files(7, "files-board.json"),
        merge(7),
      ],
      { quarantined: ["ada"] },
    );
    expect(r.isQuarantined("ada")).toBe(false);
    expect(r.rows.map((l) => [l.stage, l.outcome, l.pr, l.head])).toEqual([
      ["lift", "pass", 7, "comment:2"],
      ["lift", "pass", 7, "a1b2c3d"],
      ["comments", "pass", 0, "since:2026-11-07T10:02:00Z"],
      ["first", "pass", 7, "a1b2c3d"],
      ["second", "pass", 7, "a1b2c3d"],
      ["merge", "pass", 7, "a1b2c3d"],
    ]);
    expect(merges(r.calls).map((c) => c.url)).toEqual([`${API}/pulls/7/merge`]);
  });
  test("on an author who is not quarantined is an error row", async () => {
    const r = await commandRun([lift, pullInfo(7, "ada", false), noPulls]);
    expect(r.rows.map((l) => [l.stage, l.outcome])).toEqual([
      ["lift", "hold"],
      ["comments", "pass"],
    ]);
    expect(r.rows[0].reason).toMatch(/^error: /);
  });
});
