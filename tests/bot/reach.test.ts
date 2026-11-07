import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { startBot } from "../../src/bot/main.ts";
import { botDirs, sampleConfig } from "../helpers/bot.ts";
import {
  API,
  asksModel,
  chat,
  comments,
  files,
  merge,
  merges,
  pass,
  postComment,
  pulls,
  registry,
  run,
} from "../helpers/botrun.ts";
import { replay } from "../helpers/replay.ts";

describe("the bot's reach", () => {
  const ex = [
    pulls("pulls-two.json"),
    files(7, "files-board.json"),
    chat,
    merge(7),
    files(8, "files-outside.json"),
    comments(8, "comments-empty.json"),
    postComment(8),
  ];
  test("refuses a pull request that changes a path outside board/ and wiki/", async () => {
    const r = await run(ex, asksModel);
    expect(merges(r.calls).map((c) => c.url)).toEqual([`${API}/pulls/7/merge`]);
    expect(r.log.filter((l) => l.pr === 8)).toEqual([
      expect.objectContaining({ stage: "scope", outcome: "reject", model: null, head: "e4f5a6b" }),
    ]);
    expect(r.log.find((l) => l.pr === 8).reason).toContain(".github/workflows/check.yml");
  });
  test("every recorded call is to GitHub or the model; every write is to Towheads/commons; the disk gets only the log", async () => {
    const r = await run(ex, asksModel);
    for (const c of r.calls) {
      const model = c.url.startsWith("http://studio.tailnet:1234/v1/chat/completions");
      expect(model || c.url.startsWith("https://api.github.com/repos/Towheads/commons/")).toBe(
        true,
      );
      if (c.method !== "GET" && !model) expect(c.url.startsWith(`${API}/`)).toBe(true);
    }
    expect(r.calls.some((c) => c.method !== "GET")).toBe(true);
    expect(readdirSync(r.dirs.logDir)).toEqual(["decisions.jsonl"]);
    expect(readdirSync(r.dirs.clone)).toEqual(["rulebook"]);
    expect(readdirSync(join(r.dirs.clone, "rulebook"))).toEqual(["limits.json"]);
  });
});

describe("the bot refuses to run", () => {
  const ex = [pulls("pulls.json"), files(7, "files-board.json")];
  test("when the rulebook clone is absent, before it reads a single pull request", async () => {
    const dirs = botDirs();
    const r = await run(ex, pass, dirs, (c) => ({
      ...c,
      privateClonePath: join(dirs.root, "absent"),
    }));
    expect(r.result?.message).toContain(join(dirs.root, "absent"));
    expect(r.calls).toEqual([]);
  });
  test("when a rulebook file does not parse", async () => {
    const r = await run(ex, pass, botDirs({ "limits.json": "{" }));
    expect(r.result?.message).toContain("limits.json does not parse");
    expect(r.calls).toEqual([]);
  });
  test("without a token", async () => {
    const dirs = botDirs();
    const cfg = join(dirs.root, "bot.json");
    writeFileSync(cfg, JSON.stringify(sampleConfig(dirs.clone, dirs.logPath)));
    const { fetchFn } = replay([]);
    await expect(
      startBot(["--config", cfg, "--once"], {}, registry(pass), fetchFn),
    ).rejects.toThrow("COMMONS_BOT_TOKEN");
  });
  test.each([[[]], [["--once"]]])("without --config (%j)", async (argv) => {
    await expect(startBot(argv, {}, {}, replay([]).fetchFn)).rejects.toThrow(/usage/);
  });
  test.each([
    ["an empty stage list", []],
    ["an unknown stage", ["first", "nope"]],
  ])("with %s", async (_n, stages) => {
    const r = await run(ex, pass, botDirs(), (c) => ({ ...c, stages }));
    expect(r.result?.message).toMatch(/empty|unknown stage/);
    expect(r.calls).toEqual([]);
  });
});
