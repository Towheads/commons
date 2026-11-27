import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { botDirs } from "../helpers/bot.ts";
import {
  API,
  asksModel,
  chat,
  comments,
  files,
  holds,
  merge,
  merges,
  postComment,
  pulls,
  run,
} from "../helpers/botrun.ts";
import type { Exchange } from "../helpers/replay.ts";

describe("a pull request whose stages all pass", () => {
  const ex = [pulls("pulls.json"), files(7, "files-board.json"), chat, merge(7)];
  test("is squash merged through the API, pinned to the reviewed head, with a row per stage and the merge", async () => {
    // decision #3: the board is post files the bot merges after moderation; this is the bot's merge of a post's pull request.
    const r = await run(ex, asksModel);
    expect(r.result).toBeUndefined();
    const m = merges(r.calls);
    expect(m.map((c) => [c.method, c.url])).toEqual([["PUT", `${API}/pulls/7/merge`]]);
    expect(JSON.parse(m[0]?.body ?? "")).toEqual({ merge_method: "squash", sha: "a1b2c3d" });
    expect(r.log.map((l) => [l.stage, l.model, l.outcome, l.head, l.pr])).toEqual([
      ["first", null, "pass", "a1b2c3d", 7],
      ["second", "qwen-moderation", "pass", "a1b2c3d", 7],
      ["merge", null, "pass", "a1b2c3d", 7],
    ]);
    expect(r.log[1].reason).toBe('rulebook says {"postsPerDay":3}');
    expect(r.log.every((l) => /Z$/.test(l.at))).toBe(true);
  });
  test("is held, not merged, when the merge is refused", async () => {
    const r = await run(
      [
        ...ex.slice(0, 3),
        merge(7, 409, "merge-conflict.json"),
        comments(7, "comments-empty.json"),
        postComment(7),
      ],
      asksModel,
    );
    expect(r.log.at(-1)).toMatchObject({ stage: "merge", outcome: "hold" });
    expect(r.log.at(-1).reason).toContain("409");
  });
  test("is held, not merged, when the log row cannot be written", async () => {
    const dirs = botDirs();
    const cfg = (c: object) => ({ ...c, logPath: join(dirs.root, "gone", "log.jsonl") });
    const r = await run(
      [
        pulls("pulls.json"),
        files(7, "files-board.json"),
        chat,
        comments(7, "comments-empty.json"),
        postComment(7),
      ],
      asksModel,
      dirs,
      cfg,
    );
    expect(merges(r.calls)).toEqual([]);
    expect(r.calls.filter((c) => c.method === "POST" && c.url.endsWith("/comments"))).toHaveLength(
      1,
    );
  });
  test("is held, not merged, when the model is down", async () => {
    // decision #8: the model is on the Studio; with it off a post waits (held, not merged) as an open pull request.
    const down: Exchange = { ...chat, status: 503 };
    const r = await run(
      [
        pulls("pulls.json"),
        files(7, "files-board.json"),
        down,
        comments(7, "comments-empty.json"),
        postComment(7),
      ],
      asksModel,
    );
    expect(merges(r.calls)).toEqual([]);
    expect(r.log.map((l) => l.outcome)).toEqual(["pass", "hold"]);
    expect(r.log[1].reason).toContain("503");
  });
});

describe("a pull request a stage holds", () => {
  const ex = [
    pulls("pulls.json"),
    files(7, "files-board.json"),
    comments(7, "comments-empty.json"),
    postComment(7),
  ];
  test("stays open with one generic comment that carries no reason, and the reason goes to the log", async () => {
    // decision #15: only a post that passes every stage is merged into the clone; one a stage holds stays an open pull request.
    const r = await run(ex, holds);
    expect(merges(r.calls)).toEqual([]);
    const posted = r.calls.filter((c) => c.method === "POST");
    expect(posted).toHaveLength(1);
    expect(posted[0]?.body).not.toContain("secret");
    expect(r.log.at(-1)).toMatchObject({
      stage: "second",
      outcome: "hold",
      reason: "secret rule 12 failed",
    });
  });
  test("is not commented twice", async () => {
    const r = await run([ex[0], ex[1], comments(7, "comments-held.json")] as Exchange[], holds);
    expect(r.calls.filter((c) => c.method === "POST")).toEqual([]);
  });
  test("is not decided again while its hold is fresh", async () => {
    const dirs = botDirs();
    const now = new Date().toISOString();
    writeFileSync(
      dirs.logPath,
      `${JSON.stringify({ pr: 7, stage: "second", model: null, outcome: "hold", reason: "r", at: now, head: "a1b2c3d" })}\n`,
    );
    const r = await run([pulls("pulls.json")], holds, dirs);
    expect(r.result).toBeUndefined();
    expect(r.calls).toHaveLength(1);
  });
});
