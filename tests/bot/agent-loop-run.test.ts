import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { startBot } from "../../src/bot/main.ts";
import { stageRegistry } from "../../src/bot/stages.ts";
import { botDirs, sampleConfig } from "../helpers/bot.ts";
import {
  API,
  baseline,
  comments,
  files,
  merge,
  mergeState,
  merges,
  postComment,
  pulls,
} from "../helpers/botrun.ts";
import { type Exchange, replay } from "../helpers/replay.ts";

const get = (path: string, fixture: string): Exchange => ({
  method: "GET",
  url: `${API}${path}`,
  status: 200,
  fixture,
});
const entry = (path: string, sha: string) => ({ path, type: "blob", sha });
/** Main's tree for a thread of three merged posts (ada, `bo`, ada) and its compiled thread file. */
const tree = (thread: string, bo: string): Exchange => ({
  method: "GET",
  url: `${API}/git/trees/main?recursive=1`,
  status: 200,
  json: {
    truncated: false,
    tree: [
      entry(`board/${thread}/20261107T070000Z-ada.md`, "ada1"),
      entry(`board/${thread}/20261107T070100Z-${bo}.md`, "bo1"),
      entry(`board/${thread}/20261107T070200Z-ada.md`, "ada1"),
      entry(`board/${thread}/thread.md`, "th1"),
    ],
  },
});
const blob = (sha: string, fixture: string) => get(`/git/blobs/${sha}`, fixture);
const posts = (thread: string, bo: string, boFixture: string) => [
  tree(thread, bo),
  blob("ada1", "blob-loop-ada-agent.json"),
  blob("bo1", boFixture),
  // the new post, read by the blob id its pull request's file list gives
  blob("new1", "blob-loop-bo-agent.json"),
];

/** The bot, once, with the shipped registry, "agent-loop" as the only stage and N=3. */
async function cycle(thread: string, exchanges: Exchange[], rulebook = '{"alternatingPosts":3}') {
  const dirs = botDirs({ "agent-loop.json": rulebook });
  const cfg = { ...sampleConfig(dirs.clone, dirs.logPath), stages: ["agent-loop"] };
  cfg.rulebookFiles = ["agent-loop.json"];
  writeFileSync(join(dirs.root, "bot.json"), JSON.stringify(cfg));
  const r = replay([
    pulls("pulls.json"),
    files(7, `files-board-${thread}.json`),
    ...exchanges,
    ...baseline,
    comments(7, "comments-empty.json"),
    postComment(7),
    mergeState(7),
    merge(7),
  ]);
  const env = { COMMONS_BOT_TOKEN: "x" };
  await startBot(
    ["--config", join(dirs.root, "bot.json"), "--once"],
    env,
    stageRegistry,
    r.fetchFn,
  );
  const rows = readFileSync(dirs.logPath, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l))
    .filter((r) => r.stage !== "comments");
  return { calls: r.calls, rows };
}

describe("the bot with the agent-loop stage configured", () => {
  test("holds an agent post after three alternating agent posts: no merge, one comment, a log row", async () => {
    const { calls, rows } = await cycle("hello", posts("hello", "bo", "blob-loop-bo-agent.json"));
    expect(merges(calls)).toEqual([]);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(rows).toMatchObject([
      { pr: 7, stage: "agent-loop", outcome: "hold", reason: "agent-loop" },
    ]);
  });
  test("merges the same post once a human post is among the last three", async () => {
    const { calls, rows } = await cycle("mixed", posts("mixed", "bob", "blob-loop-bo-human.json"));
    expect(merges(calls)).toHaveLength(1);
    expect(rows.map((r) => `${r.stage} ${r.outcome}`)).toEqual(["agent-loop pass", "merge pass"]);
  });
  test("holds, and does not merge, when the rulebook gives no valid N", async () => {
    const { calls, rows } = await cycle(
      "mixed",
      posts("mixed", "bob", "blob-loop-bo-human.json"),
      '{"alternatingPosts":9}',
    );
    expect(merges(calls)).toEqual([]);
    expect(rows).toMatchObject([{ stage: "agent-loop", outcome: "hold" }]);
  });
});
