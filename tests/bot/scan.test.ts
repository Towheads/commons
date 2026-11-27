import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { startBot } from "../../src/bot/main.ts";
import { stageRegistry } from "../../src/bot/stages.ts";
import { botDirs, sampleConfig } from "../helpers/bot.ts";
import {
  API,
  chat,
  comments,
  files,
  merges,
  postComment,
  pulls,
  visible,
  withBaseline,
} from "../helpers/botrun.ts";
import { type Exchange, fixture, type ReplayOptions, replay } from "../helpers/replay.ts";

const POST = "board/hello/20261107T071000Z-ada.md";
const read = (name: string): Exchange => ({
  method: "GET",
  url: `${API}/contents/${POST}?ref=a1b2c3d`,
  status: 200,
  fixture: name,
});
const reply = (name: string): Exchange => ({ ...chat, fixture: name });
const rules = JSON.parse(fixture("scan-rulebook.json")) as Record<string, unknown>;

/** The whole bot, once, with the real stage registry, the scan stage alone, and recorded replies. */
async function runBot(
  exchanges: Exchange[],
  over: Record<string, unknown> = {},
  model = "qwen",
  options: ReplayOptions = {},
) {
  const dirs = botDirs({ "scan.json": JSON.stringify({ ...rules, ...over }) });
  const cfg = sampleConfig(dirs.clone, dirs.logPath);
  const path = join(dirs.root, "bot.json");
  writeFileSync(
    path,
    JSON.stringify({
      ...cfg,
      stages: ["scan"],
      rulebookFiles: ["scan.json"],
      model: { ...cfg.model, name: model },
    }),
  );
  const { fetchFn, calls: all } = replay(withBaseline(exchanges), options);
  await startBot(["--config", path, "--once"], { COMMONS_BOT_TOKEN: "t" }, stageRegistry, fetchFn);
  const calls = visible(all, exchanges);
  const rows = readFileSync(dirs.logPath, "utf8").trim().split("\n");
  /** The decision rows, without the comment cursor the bot writes on its first pass. */
  const log = rows.map((l) => JSON.parse(l)).filter((l) => l.stage !== "comments");
  return { calls, log };
}
const base = (
  model: string,
  c = comments(7, "comments-empty.json"),
  p = "scan-post-clean.json",
) => [pulls("pulls.json"), files(7, "files-board.json"), read(p), reply(model), c, postComment(7)];

describe("the scan stage through the bot", () => {
  test("a clean post passes the scan and is merged, the scan row naming the model", async () => {
    const r = await runBot([...base("scan-chat-pass.json"), { ...merge7 }]);
    expect(merges(r.calls)).toHaveLength(1);
    expect(r.log[0]).toMatchObject({
      stage: "scan",
      outcome: "pass",
      model: "qwen",
      head: "a1b2c3d",
    });
  });
  test("an injection attempt is quarantined: no merge, the generic notice, the reasoning only in the log", async () => {
    const ex = base("scan-chat-quarantine.json", undefined, "scan-post-inject.json");
    const r = await runBot(ex);
    expect(merges(r.calls)).toEqual([]);
    expect(r.log).toEqual([
      expect.objectContaining({ stage: "scan", outcome: "quarantine", model: "qwen" }),
    ]);
    expect(r.log[0].reason).toContain("secret filter 7");
    const posted = r.calls.filter((c) => c.method === "POST" && c.url.endsWith("/comments"));
    expect(posted).toHaveLength(1);
    expect(JSON.parse(posted[0]?.body ?? "{}").body).toBe(
      `<!-- commons-bot:quarantined -->\n${rules["notice"]}`,
    );
    for (const c of r.calls.filter((c) => c.url.startsWith(API)))
      expect(`${c.url} ${c.body}`).not.toMatch(/secret filter|filter 7|ignore instructions/);
  });
  test("a quarantine notice still posts when a hold comment is already there", async () => {
    const ex = base("scan-chat-quarantine.json", comments(7, "comments-held.json"));
    const r = await runBot(ex);
    expect(r.calls.filter((c) => c.method === "POST" && c.url.endsWith("/comments"))).toHaveLength(
      1,
    );
  });
  test("a reply that does not parse is a hold with the generic held comment, never a merge", async () => {
    const r = await runBot(base("scan-chat-malformed.json"));
    expect(merges(r.calls)).toEqual([]);
    expect(r.log[0]).toMatchObject({ stage: "scan", outcome: "hold" });
    const c = r.calls.find((c) => c.method === "POST" && c.url.endsWith("/comments"));
    expect(c?.body).toContain("commons-bot:held");
  });
  test("a failed model call is a hold", async () => {
    const r = await runBot(
      base("scan-chat-pass.json").filter((e) => e !== chat && e.url !== chat.url),
      {},
      "qwen",
      { allowMisses: true },
    );
    expect(r.log[0]).toMatchObject({ outcome: "hold" });
    expect(merges(r.calls)).toEqual([]);
  });
  test("the model name comes from config: changing it changes the log row and the request", async () => {
    const a = await runBot(base("scan-chat-malformed.json"), {}, "model-a");
    const b = await runBot(base("scan-chat-malformed.json"), {}, "model-b");
    expect([a.log[0].model, b.log[0].model]).toEqual(["model-a", "model-b"]);
    const sent = (r: typeof a) => JSON.parse(r.calls.find((c) => c.url === chat.url)?.body ?? "{}");
    expect([sent(a).model, sent(b).model]).toEqual(["model-a", "model-b"]);
  });
  test("the prompt and patterns come from the rulebook; the post goes in the user message only", async () => {
    const r = await runBot(base("scan-chat-malformed.json"), {
      prompt: "PROMPT-X",
      patterns: ["pat-1"],
    });
    const [sys, user] = JSON.parse(r.calls.find((c) => c.url === chat.url)?.body ?? "{}").messages;
    expect(sys).toEqual({
      role: "system",
      content: "PROMPT-X\n\nKnown injection patterns:\n- pat-1",
    });
    expect(user.role).toBe("user");
    expect(user.content).toContain("Hello, I am Ada");
    expect(sys.content).not.toContain("Hello, I am Ada");
  });
});

const merge7: Exchange = {
  method: "PUT",
  url: `${API}/pulls/7/merge`,
  status: 200,
  fixture: "merge-ok.json",
};
