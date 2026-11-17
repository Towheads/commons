import { describe, expect, test } from "vitest";
import { API, comments, files, merge, postComment, pulls } from "../helpers/botrun.ts";
import {
  commandRun,
  commentsSince,
  filesJson,
  pullInfo,
  REASON,
  revertCalls as rv,
} from "../helpers/commands.ts";
import type { Exchange } from "../helpers/replay.ts";

const POST = "board/hello/20261107T071000Z-ada.md";
const noPulls = pulls("comments-empty.json");
const ok = [
  commentsSince([{ id: 1, pr: 5, login: "travis", body: " Retract " }]),
  pullInfo(5, "ada", true),
  files(5, "files-board.json"),
  rv.head,
  rv.tree,
  rv.branch,
  rv.file(POST),
  rv.delete(POST),
  rv.open,
  rv.merge,
  rv.unbranch,
  noPulls,
  comments(5, "comments-empty.json"),
  postComment(5),
];
const bodies = (
  calls: { method: string; url: string; body?: string | undefined }[],
  m: string,
  u: string,
) =>
  calls
    .filter((c) => c.method === m && c.url === `${API}${u}`)
    .map((c) => JSON.parse(c.body ?? "null"));

describe("retract, from the owner on a merged post pull request", () => {
  test("reverts that one post file, squash merges the revert, and quarantines the author", async () => {
    const r = await commandRun(ok);
    expect(r.result).toBeUndefined();
    expect(bodies(r.calls, "POST", "/git/refs")).toEqual([
      { ref: "refs/heads/retract/pr-5-c1", sha: "b4s3" },
    ]);
    expect(bodies(r.calls, "DELETE", `/contents/${POST}`)).toEqual([
      { message: `Retract ${POST} (pull request #5)`, sha: "f1", branch: "retract/pr-5-c1" },
    ]);
    expect(bodies(r.calls, "POST", "/pulls")).toEqual([
      expect.objectContaining({ head: "retract/pr-5-c1", base: "main" }),
    ]);
    expect(bodies(r.calls, "PUT", "/pulls/9/merge")).toEqual([
      { merge_method: "squash", sha: "r3v3rt" },
    ]);
    expect(r.isQuarantined("ada")).toBe(true);
    expect(r.rows.map((l) => [l.stage, l.outcome, l.pr, l.head])).toEqual([
      ["retract", "quarantine", 5, "comment:1"],
      ["retract", "pass", 5, "comment:1"],
      ["comments", "pass", 0, "since:2026-11-07T10:01:00Z"],
    ]);
    expect(r.rows[1].reason).toContain(`reverted ${POST} in #9`);
  });
  test("comments on the retracted pull request with the rulebook's reason and the appeal", async () => {
    const r = await commandRun(ok);
    expect(r.posted).toHaveLength(1);
    expect(r.posted[0]?.url).toBe(`${API}/issues/5/comments`);
    const body = JSON.parse(r.posted[0]?.body ?? "{}").body as string;
    expect(body).toContain(REASON);
    expect(body).toContain("reply on this pull request");
  });
  test.each([
    ["a revert that cannot be merged", merge(9, 409, "merge-conflict.json"), true],
    ["a branch that cannot be made", { ...rv.branch, status: 422, json: { message: "no" } }, false],
  ])(
    "%s keeps the quarantine, writes an error row, and closes any half-open revert",
    async (_n, bad, opened) => {
      const swap = (e: Exchange) => (e.method === bad.method && e.url === bad.url ? bad : e);
      const patch = { method: "PATCH", url: `${API}/pulls/9`, status: 200, json: {} };
      const r = await commandRun([...ok.map(swap), patch, rv.unbranch]);
      expect(r.isQuarantined("ada")).toBe(true);
      const failed = r.rows.filter((l) => l.stage === "retract" && l.outcome === "hold");
      expect(failed).toHaveLength(1);
      expect(failed[0].reason).toMatch(/^error: revert of .* failed/);
      expect(r.rows.some((l) => l.stage === "retract" && l.outcome === "pass")).toBe(false);
      expect(bodies(r.calls, "PATCH", "/pulls/9")).toEqual(opened ? [{ state: "closed" }] : []);
    },
  );
  test.each([
    ["not merged", pullInfo(5, "ada", false), files(5, "files-board.json")],
    ["a change outside the board", pullInfo(5, "ada", true), files(5, "files-outside.json")],
    ["a thread file", pullInfo(5, "ada", true), filesJson(5, ["board/hello/thread.md"])],
  ])(
    "on a pull request that is %s: an error row, no quarantine, no revert",
    async (_n, info, fl) => {
      const r = await commandRun([
        commentsSince([{ id: 1, pr: 5, login: "travis", body: "retract" }]),
        info,
        fl,
        noPulls,
      ]);
      expect(r.isQuarantined("ada")).toBe(false);
      expect(r.rows.filter((l) => l.stage === "retract").map((l) => l.outcome)).toEqual(["hold"]);
      expect(r.calls.filter((c) => c.method !== "GET")).toEqual([]);
    },
  );
});
