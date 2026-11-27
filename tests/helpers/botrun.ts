import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startBot } from "../../src/bot/main.ts";
import type { Stage } from "../../src/bot/types.ts";
import { botDirs, sampleConfig } from "./bot.ts";
import { type Call, type Exchange, replay } from "./replay.ts";

export const API = "https://api.github.com/repos/Towheads/commons";
const gh = (method: string, path: string, status: number, fixture: string): Exchange => ({
  method,
  url: `${API}${path}`,
  status,
  fixture,
});
export const pulls = (name: string) =>
  gh("GET", "/pulls?state=open&per_page=100&page=1", 200, name);
export const files = (n: number, name: string) =>
  gh("GET", `/pulls/${n}/files?per_page=100&page=1`, 200, name);
export const comments = (n: number, name: string) =>
  gh("GET", `/issues/${n}/comments?per_page=100&page=1`, 200, name);
export const postComment = (n: number) =>
  gh("POST", `/issues/${n}/comments`, 201, "comment-created.json");
export const merge = (n: number, status = 200, name = "merge-ok.json") =>
  gh("PUT", `/pulls/${n}/merge`, status, name);
/** The merge state the bot reads before a merge. */
export const mergeState = (n: number, state: unknown = "clean"): Exchange => ({
  method: "GET",
  url: `${API}/pulls/${n}`,
  status: 200,
  json: { mergeable_state: state },
});
export const chat: Exchange = {
  method: "POST",
  url: "http://studio.tailnet:1234/v1/chat/completions",
  status: 200,
  fixture: "chat-ok.json",
};

/** What every pass reads before it looks at pull requests: the bot's login and an empty main. */
export const baseline: Exchange[] = [
  { method: "GET", url: "https://api.github.com/user", status: 200, fixture: "user.json" },
  gh("GET", "/git/ref/heads/main", 200, "ref-main.json"),
  gh("GET", "/git/trees/c0ffee?recursive=1", 200, "tree-empty.json"),
];

export { gh };

/**
 * The scripted exchanges plus the baseline reads they did not script. A test's own exchange for a
 * baseline URL replaces the baseline's, so it answers every read as it did when the first match won.
 */
export function withBaseline(exchanges: Exchange[]): Exchange[] {
  const own = new Set(exchanges.map((e) => `${e.method} ${e.url}`));
  const reads = [...baseline, ...stateReads(exchanges)];
  return [...exchanges, ...reads.filter((b) => !own.has(`${b.method} ${b.url}`))];
}

/** The merge state read the bot makes before each merge a test scripts: `clean`, unless the test reads it itself. */
function stateReads(exchanges: Exchange[]): Exchange[] {
  return exchanges.flatMap((e) => {
    const n = e.method === "PUT" ? /\/pulls\/(\d+)\/merge$/.exec(e.url)?.[1] : undefined;
    return n === undefined ? [] : [mergeState(Number(n))];
  });
}

/** The calls a test scripted, without the per-pass reads of `baseline` it did not ask for. */
export function visible(all: Call[], exchanges: Exchange[]): Call[] {
  const same = (a: Call | Exchange, c: Call) => a.method === c.method && a.url === c.url;
  const hidden = [...baseline, ...stateReads(exchanges)];
  return all.filter((c) => exchanges.some((e) => same(e, c)) || !hidden.some((b) => same(b, c)));
}

export const pass: Stage = async () => ({ outcome: "pass", reason: "ok" });
export const asksModel: Stage = async (ctx) => {
  await ctx.model.chat([{ role: "user", content: ctx.title }]);
  return {
    outcome: "pass",
    reason: `rulebook says ${JSON.stringify(ctx.rulebook["limits.json"])}`,
  };
};
export const holds: Stage = async () => ({ outcome: "hold", reason: "secret rule 12 failed" });
export const registry = (second: Stage) => ({ first: pass, second, hold: second });

export async function run(
  exchanges: Exchange[],
  second: Stage,
  dirs = botDirs(),
  mutate = (c: object) => c,
) {
  const cfgPath = join(dirs.root, "bot.json");
  writeFileSync(cfgPath, JSON.stringify(mutate(sampleConfig(dirs.clone, dirs.logPath))));
  const { fetchFn, calls: all } = replay(withBaseline(exchanges));
  const env = { COMMONS_BOT_TOKEN: "test-token" };
  const result = await startBot(
    ["--config", cfgPath, "--once"],
    env,
    registry(second),
    fetchFn,
  ).then(
    () => undefined,
    (e: Error) => e,
  );
  const rows = (() => {
    try {
      return readFileSync(dirs.logPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  })();
  const calls = visible(all, exchanges);
  /** The decision rows, without the comment cursor the bot writes on its first pass. */
  const log = rows.filter((l) => l.stage !== "comments");
  return { calls, all, log, rows, result, dirs };
}
export const merges = (calls: Call[]) => calls.filter((c) => c.url.includes("/merge"));
