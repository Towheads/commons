import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { botDirs } from "../../helpers/bot.ts";
import {
  comments,
  files,
  merge,
  merges,
  pass,
  postComment,
  pulls,
  run,
} from "../../helpers/botrun.ts";
import { EVENTS, SEARCH, USER } from "../../helpers/friction.ts";

const rules = { "friction.json": '{"minAgeDays":30,"newPostsPerDay":2,"approvedPostsPerDay":4}' };
const config = (c: object) => ({ ...c, stages: ["friction"], rulebookFiles: ["friction.json"] });

test("the bot started with friction in its stages quarantines a fresh account and does not merge", async () => {
  const dirs = botDirs(rules);
  const r = await run(
    [
      pulls("pulls.json"),
      files(7, "files-board.json"),
      SEARCH("ada", "search-none.json"),
      USER("ada", "user-future.json"),
      EVENTS("ada", "events-none.json"),
      comments(7, "comments-empty.json"),
      postComment(7),
    ],
    pass,
    dirs,
    config,
  );
  expect(r.result).toBeUndefined();
  expect(r.log).toEqual([
    expect.objectContaining({ stage: "friction", outcome: "quarantine", model: null }),
  ]);
  expect(merges(r.calls)).toEqual([]);
  expect(existsSync(join(dirs.clone, "state", "friction.json"))).toBe(false);
});

test("the bot started with friction merges an older account and counts it in the clone", async () => {
  const dirs = botDirs(rules);
  const r = await run(
    [
      pulls("pulls.json"),
      files(7, "files-board.json"),
      SEARCH("ada", "search-none.json"),
      USER("ada", "user-old.json"),
      merge(7),
    ],
    pass,
    dirs,
    config,
  );
  expect(r.result).toBeUndefined();
  expect(r.log.map((l) => l.stage)).toEqual(["friction", "merge"]);
  expect(merges(r.calls)).toHaveLength(1);
  const state = JSON.parse(readFileSync(join(dirs.clone, "state", "friction.json"), "utf8"));
  expect(state.logins).toEqual({ ada: [7] });
});

test("a missing friction.json in the rulebook holds the post with the reason in the log", async () => {
  const dirs = botDirs({ "friction.json": "{}" });
  const r = await run(
    [
      pulls("pulls.json"),
      files(7, "files-board.json"),
      comments(7, "comments-empty.json"),
      postComment(7),
    ],
    pass,
    dirs,
    config,
  );
  expect(r.log).toEqual([expect.objectContaining({ stage: "friction", outcome: "hold" })]);
  expect(r.log[0].reason).toContain("minAgeDays");
  expect(merges(r.calls)).toEqual([]);
});
