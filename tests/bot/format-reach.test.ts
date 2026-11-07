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
  merges,
  postComment,
  pulls,
  visible,
} from "../helpers/botrun.ts";
import { type Exchange, replay } from "../helpers/replay.ts";

const get = (path: string, fixture: string): Exchange => ({
  method: "GET",
  url: `${API}${path}`,
  status: 200,
  fixture,
});
const tree = get("/git/trees/main?recursive=1", "tree-main.json");
const grace = get("/git/blobs/g1g1g1", "blob-grace-intro.json");

/** The bot as launched with the shipped registry and `format` the only stage, over recorded GitHub replies. */
async function launch(exchanges: Exchange[], rulebook = { "format.json": '{"owner":"towner"}' }) {
  const dirs = botDirs(rulebook);
  const cfg = join(dirs.root, "bot.json");
  const config = {
    ...sampleConfig(dirs.clone, dirs.logPath),
    stages: ["format"],
    rulebookFiles: ["format.json"],
  };
  writeFileSync(cfg, JSON.stringify(config));
  const { fetchFn, calls: all } = replay([...exchanges, ...baseline]);
  const env = { COMMONS_BOT_TOKEN: "t" };
  const error = await startBot(["--config", cfg, "--once"], env, stageRegistry, fetchFn).then(
    () => undefined,
    (e: Error) => e,
  );
  const rows = readFileSync(dirs.logPath, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l))
    // The comment cursor the bot writes on its first pass is not a decision.
    .filter((l) => l.stage !== "comments");
  return { calls: visible(all, exchanges), rows, error };
}

describe("the bot launched with the format stage first", () => {
  test("merges a post written by its author that mentions an introduced member", async () => {
    const r = await launch([
      pulls("pulls.json"),
      files(7, "files-board.json"),
      get("/git/blobs/a1a1a1", "blob-ada-post.json"),
      tree,
      grace,
      merge(7),
    ]);
    expect(r.error).toBeUndefined();
    expect(r.rows.map((x) => [x.stage, x.outcome])).toEqual([
      ["format", "pass"],
      ["merge", "pass"],
    ]);
    expect(merges(r.calls)).toHaveLength(1);
  });
  test("rejects a post written under another login: no merge, the reason in the log, one generic comment", async () => {
    const r = await launch([
      pulls("pulls.json"),
      files(7, "files-board-forged.json"),
      get("/git/blobs/f0f0f0", "blob-forged-post.json"),
      tree,
      comments(7, "comments-empty.json"),
      postComment(7),
    ]);
    expect(merges(r.calls)).toEqual([]);
    expect(r.rows).toEqual([
      expect.objectContaining({ stage: "format", outcome: "reject", model: null, head: "a1b2c3d" }),
    ]);
    expect(r.rows[0].reason).toContain("grace");
    const posted = r.calls.find((c) => c.method === "POST");
    expect(posted?.body).not.toContain("grace");
  });
  test("holds, merging nothing, when the rulebook has no format.json owner", async () => {
    const r = await launch(
      [
        pulls("pulls.json"),
        files(7, "files-board.json"),
        get("/git/blobs/a1a1a1", "blob-ada-post.json"),
        comments(7, "comments-empty.json"),
        postComment(7),
      ],
      { "format.json": "{}" },
    );
    expect(merges(r.calls)).toEqual([]);
    expect(r.rows[0]).toMatchObject({ stage: "format", outcome: "hold" });
    expect(r.rows[0].reason).toContain("format.json has no owner");
  });
});
