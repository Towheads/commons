import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { type HandleDeps, handlePull } from "../../src/bot/handle.ts";
import { hold } from "../../src/bot/stages/hold.ts";
import type { Stage } from "../../src/bot/types.ts";
import { botDirs, heldRow, holdWorld } from "../helpers/bot.ts";
import {
  API,
  chat,
  comments,
  files,
  merge,
  merges,
  postComment,
  pulls,
  run,
} from "../helpers/botrun.ts";

const HELD = "2026-11-07T08:00:00Z";
const one = { pulls: [{ number: 7, author: "ada", posted: "2026-11-07T07:00:00Z" }] };

describe("the hold stage, run by the bot from its config", () => {
  const ex = (method: string, path: string, status: number, fixture: string) => ({
    method,
    url: `${API}${path}`,
    status,
    fixture,
  });
  const cfg = (c: object) => ({ ...c, stages: ["first", "hold"], approver: "travis" });
  const base = [pulls("pulls.json"), files(7, "files-board.json")];
  const read = ex(
    "GET",
    "/contents/board/hello/20261107T071000Z-ada.md?ref=a1b2c3d",
    200,
    "contents-post.json",
  );

  test("holds a new author's first post, ranks it, labels it and comments the rank", async () => {
    const dirs = botDirs();
    const r = await run(
      [
        ...base,
        read,
        { ...chat, fixture: "chat-rank.json" },
        comments(7, "comments-empty.json"),
        postComment(7),
        ex("POST", "/issues/7/labels", 200, "labels-added.json"),
      ],
      hold,
      dirs,
      cfg,
    );
    expect(r.result).toBeUndefined();
    expect(merges(r.calls)).toEqual([]);
    expect(
      r.log.map((l) => [l.stage, l.outcome, l.reason === "first-post" ? "first-post" : "-"]),
    ).toEqual([
      ["first", "pass", "-"],
      ["hold", "hold", "first-post"],
      ["queue", "hold", "-"],
    ]);
    const bodies = r.calls
      .filter((c) => c.method === "POST" && c.url.startsWith(API))
      .map((c) => c.body ?? "");
    const rank = bodies.find((b) => b.includes("Rank 1 in the queue")) ?? "";
    expect(rank).toContain("Reason: A short hello from a new member all");
    expect(bodies).toContain(JSON.stringify({ labels: ["first-post-today"] }));
  });

  test("merges the post on the approver's word and records the login, within the one cycle", async () => {
    const dirs = botDirs();
    writeFileSync(dirs.logPath, `${JSON.stringify(heldRow(7, HELD, "a1b2c3d"))}\n`);
    const r = await run([...base, comments(7, "comments-approve.json"), merge(7)], hold, dirs, cfg);
    expect(r.result).toBeUndefined();
    expect(merges(r.calls)).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dirs.clone, "approved", "logins.json"), "utf8"))).toEqual([
      "ada",
    ]);
    expect(r.log.map((l) => [l.stage, l.outcome])).toEqual([
      ["hold", "hold"],
      ["first", "pass"],
      ["hold", "pass"],
      ["merge", "pass"],
    ]);
  });
});

describe("the handler runs the stage, the cycle runs the queue", () => {
  const setup = (listOpenPulls: () => Promise<never>, onStage: Stage) => {
    const w = holdWorld(one);
    const github = { ...w.world.github, listOpenPulls };
    const deps: HandleDeps = {
      github,
      botLogin: "commons-bot",
      stages: [{ name: "hold", run: onStage }],
      model: w.world.model,
      rulebook: {},
      clonePath: w.dirs.clone,
      env: { privateClonePath: w.dirs.clone, approver: "travis", rows: w.world.rows },
      appendRow: w.world.appendRow,
      now: w.world.now,
      warn: w.world.warn,
    };
    return { w, deps, pull: { number: 7, head: "h7", title: "t", author: "ada" } };
  };
  test("a stage's context reads comments, events and files and holds no write handle", async () => {
    let seen: string[] = [];
    const spy: Stage = async (ctx) => {
      seen = [...Object.keys(ctx.world).sort(), ...Object.keys(ctx.world.github).sort()];
      return { outcome: "hold", reason: "first-post" };
    };
    const s = setup(async () => [] as never, spy);
    await handlePull(s.deps, s.pull);
    expect(seen).toEqual([
      "approver",
      "github",
      "privateClonePath",
      "rows",
      "fileText",
      "listComments",
      "listEvents",
    ]);
  });
  test("handlePull leaves the queue to the cycle: a first-post hold calls no GitHub list", async () => {
    const s = setup(async () => {
      throw new Error("GitHub is down");
    }, hold);
    const d = await handlePull(s.deps, s.pull);
    expect(d).toEqual({ stage: "hold", outcome: "hold", reason: "first-post" });
    expect(s.w.calls.filter((c) => c.startsWith("warn"))).toEqual([]);
  });
});
