import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Stage } from "../../src/bot/types.ts";
import { botDirs } from "./bot.ts";
import { API, chat, pass, run } from "./botrun.ts";
import type { Exchange } from "./replay.ts";

const SINCE = "2026-11-07T10:00:00Z";
export const REASON = "Your account is paused while the owner looks at a post.";

export const inline = (method: string, path: string, status: number, json: unknown): Exchange => ({
  method,
  url: `${API}${path}`,
  status,
  json,
});

export const commentsSince = (list: { id: number; pr: number; login: string; body: string }[]) =>
  inline(
    "GET",
    `/issues/comments?since=${SINCE}&per_page=100&page=1`,
    200,
    list.map((c) => ({
      id: c.id,
      issue_url: `${API}/issues/${c.pr}`,
      user: { login: c.login },
      body: c.body,
      updated_at: `2026-11-07T10:0${c.id % 10}:00Z`,
    })),
  );
export const filesJson = (n: number, paths: string[]) =>
  inline(
    "GET",
    `/pulls/${n}/files?per_page=100&page=1`,
    200,
    paths.map((filename, i) => ({ filename, status: "added", sha: `f${i}` })),
  );
export const pullInfo = (n: number, login: string, merged: boolean) =>
  inline("GET", `/pulls/${n}`, 200, {
    user: { login },
    merged,
    base: { ref: "main" },
    /** For a pull request the same pass merges: the bot reads this before it merges. */
    mergeable_state: "clean",
  });
export const chatSays = (content: string): Exchange => ({
  method: chat.method,
  url: chat.url,
  status: 200,
  json: { choices: [{ message: { role: "assistant", content } }] },
});
export const revertCalls = {
  head: inline("GET", "/git/ref/heads/main", 200, { object: { sha: "b4s3" } }),
  /** The tree of that head, which the derive pass of the same bot pass reads. */
  tree: inline("GET", "/git/trees/b4s3?recursive=1", 200, {
    sha: "t0",
    tree: [],
    truncated: false,
  }),
  branch: inline("POST", "/git/refs", 201, {}),
  file: (path: string) =>
    inline("GET", `/contents/${path}?ref=retract/pr-5-c1`, 200, { sha: "f1" }),
  delete: (path: string) => inline("DELETE", `/contents/${path}`, 200, {}),
  open: inline("POST", "/pulls", 201, {
    number: 9,
    title: "Retract",
    user: { login: "commons-bot" },
    head: { sha: "r3v3rt" },
  }),
  state: (state: unknown) => inline("GET", "/pulls/9", 200, { mergeable_state: state }),
  merge: inline("PUT", "/pulls/9/merge", 200, { merged: true }),
  unbranch: inline("DELETE", "/git/refs/heads/retract/pr-5-c1", 204, null),
};

export interface Setup {
  /** Logins already quarantined in the clone. */
  quarantined?: string[];
  /** The generic reason in quarantine.json; null leaves the file out of the rulebook. */
  reason?: string | null;
  stage?: Stage;
  /** Log rows already written, after the cursor. */
  rows?: object[];
  /** Changes the clone before the pass, to put a quarantine record in a state `quarantined` cannot. */
  prepare?: (clone: string) => void;
}

/** One bot pass whose comment cursor is already at SINCE, over a clone with the given quarantine. */
export async function commandRun(exchanges: Exchange[], setup: Setup = {}) {
  const reason = setup.reason === undefined ? REASON : setup.reason;
  const rulebook: Record<string, string> = { "limits.json": '{"postsPerDay":3}' };
  if (reason !== null) rulebook["quarantine.json"] = JSON.stringify({ reason });
  const dirs = botDirs(rulebook);
  const cursor = { pr: 0, stage: "comments", model: null, outcome: "pass", reason: "c" };
  writeFileSync(
    dirs.logPath,
    [{ ...cursor, at: SINCE, head: `since:${SINCE}` }, ...(setup.rows ?? [])]
      .map((r) => `${JSON.stringify(r)}\n`)
      .join(""),
  );
  mkdirSync(join(dirs.clone, "quarantine"), { recursive: true });
  for (const login of setup.quarantined ?? [])
    writeFileSync(join(dirs.clone, "quarantine", `${login}.json`), "{}\n");
  setup.prepare?.(dirs.clone);
  const files = reason === null ? ["limits.json"] : ["limits.json", "quarantine.json"];
  // Every pass lists the comments since the cursor: an empty list unless the test scripts that read.
  const listing = (e: Exchange) => e.method === "GET" && e.url.includes("/issues/comments?since=");
  const scripted = exchanges.some(listing) ? exchanges : [...exchanges, commentsSince([])];
  const r = await run(scripted, setup.stage ?? pass, dirs, (c) => ({
    ...c,
    rulebookFiles: files,
  }));
  const isQuarantined = (login: string) =>
    existsSync(join(dirs.clone, "quarantine", `${login}.json`));
  const posted = r.calls.filter((c) => c.method === "POST" && c.url.endsWith("/comments"));
  return { ...r, isQuarantined, posted, rows: r.rows.slice(1) };
}
