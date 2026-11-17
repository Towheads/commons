import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startBot } from "../../src/bot/main.ts";
import { stageRegistry } from "../../src/bot/stages.ts";
import { botDirs, sampleConfig } from "./bot.ts";
import { API, baseline, comments, files, pulls } from "./botrun.ts";
import { SEARCH, USER } from "./friction.ts";
import { type Call, type Exchange, fixture, type ReplayOptions, replay } from "./replay.ts";

const MODEL_URL = "http://studio.tailnet:1234/v1/chat/completions";

/**
 * The recorded GitHub double plus a recorded model endpoint that serves its replies in call order
 * (the scan verdict, then the queue ranking, at one address). A call nobody recorded throws.
 */
export function recorded(github: Exchange[], modelReplies: string[], options: ReplayOptions = {}) {
  const gh = replay(github, options);
  const model: Call[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (`${url.origin}${url.pathname}` !== MODEL_URL) return gh.fetchFn(input, init);
    const reply = modelReplies[model.length];
    const body = typeof init?.body === "string" ? init.body : undefined;
    model.push({ method: init?.method ?? "GET", url: MODEL_URL, body });
    if (reply === undefined) throw new Error(`no recorded model reply for call ${model.length}`);
    return new Response(fixture(reply), { status: 200 });
  }) as typeof fetch;
  return { fetchFn, github: gh.calls, model };
}

/** The stages the scenario runs, in order: the real friction, scan and hold. */
const STAGES = ["friction", "scan", "hold"];
const FRICTION_RULES = { minAgeDays: 30, newPostsPerDay: 1, approvedPostsPerDay: 5 };

/** One pass of the real bot over a never-seen account's first post, GitHub and the model replayed. */
export async function firstPostPass() {
  const dirs = botDirs({
    "friction.json": JSON.stringify(FRICTION_RULES),
    "scan.json": fixture("scan-rulebook.json"),
  });
  const cfgPath = join(dirs.root, "bot.json");
  const config = {
    ...sampleConfig(dirs.clone, dirs.logPath),
    stages: STAGES,
    approver: "travis",
    rulebookFiles: ["friction.json", "scan.json"],
  };
  writeFileSync(cfgPath, JSON.stringify(config));
  const label = (path: string, status: number, name: string): Exchange => ({
    method: "POST",
    url: `${API}${path}`,
    status,
    fixture: name,
  });
  const exchanges: Exchange[] = [
    ...baseline,
    pulls("pulls.json"),
    files(7, "files-board.json"),
    SEARCH("ada", "search-none.json"),
    USER("ada", "user-old.json"),
    {
      method: "GET",
      url: `${API}/contents/board/hello/20261107T071000Z-ada.md?ref=a1b2c3d`,
      status: 200,
      fixture: "contents-post.json",
    },
    comments(7, "comments-empty.json"),
    label("/issues/7/comments", 201, "comment-created.json"),
    label("/issues/7/labels", 200, "labels-added.json"),
  ];
  const world = recorded(exchanges, ["scan-chat-pass.json", "chat-rank.json"]);
  await startBot(
    ["--config", cfgPath, "--once"],
    { COMMONS_BOT_TOKEN: "test-token" },
    stageRegistry,
    world.fetchFn,
  );
  const log = readFileSync(dirs.logPath, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as { stage: string; outcome: string; reason: string });
  return { ...world, log: log.filter((l) => l.stage !== "comments"), dirs };
}
