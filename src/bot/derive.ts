import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { frontMatter } from "../validate/frontmatter.ts";
import { validatePost } from "../validate/index.ts";
import { announce } from "./announce.ts";
import type { Github } from "./github.ts";
import type { TreeEntry } from "./github-board.ts";
import { errorText } from "./pipeline.ts";
import { compileThread } from "./thread.ts";
import type { DecisionRow } from "./types.ts";

export interface DeriveDeps {
  github: Github;
  appendRow: (row: DecisionRow) => Promise<void>;
  now: () => Date;
  warn: (message: string) => void;
}

const POST = /^board\/([^/]+)\/([^/]+\.md)$/;
const TOPIC = /^wiki\/([a-z0-9-]+)$/;

interface Thread {
  tree?: string;
  threadMd?: TreeEntry;
  posts: { entry: TreeEntry; text: string }[];
}

/**
 * Brings the derived files up to date from the state of main: a `thread.md` for each thread whose
 * posts changed, and an announcement for each wiki topic without one. Everything is a pull request
 * the bot opens and the normal merge path merges. State is main itself and the pr-0 rows in the log,
 * so a pass that was cut short is picked up by the next. The scratch folder is removed at the end.
 */
export async function derive(
  deps: DeriveDeps,
  rows: readonly DecisionRow[],
  bot: string,
): Promise<void> {
  const { github } = deps;
  const commit = await github.mainHead();
  const tree = await github.tree(commit);
  const dir = mkdtempSync(join(tmpdir(), "commons-derive-"));
  try {
    const threads = new Map<string, Thread>();
    const at = (t: string): Thread =>
      threads.get(t) ?? threads.set(t, { posts: [] }).get(t) ?? { posts: [] };
    const names = new Set<string>();
    for (const e of tree) {
      const dirOnly = /^board\/([^/]+)$/.exec(e.path);
      if (dirOnly?.[1] !== undefined && e.type === "tree") at(dirOnly[1]).tree = e.sha;
      const m = POST.exec(e.path);
      if (e.type !== "blob" || m?.[1] === undefined || m[2] === undefined) continue;
      names.add(m[2]);
      if (m[2] === "thread.md") at(m[1]).threadMd = e;
      else {
        const text = await github.readFile(e.path, commit, e.sha);
        at(m[1]).posts.push({ entry: e, text });
        mkdirSync(dirname(join(dir, e.path)), { recursive: true });
        writeFileSync(join(dir, e.path), text);
      }
    }
    const seen = (stage: string, key: string) =>
      rows.some((r) => r.pr === 0 && r.stage === stage && r.head === key);
    const log = async (stage: string, key: string, outcome: "pass" | "reject", reason: string) => {
      const row = {
        pr: 0,
        stage,
        model: null,
        outcome,
        reason,
        at: deps.now().toISOString(),
        head: key,
      };
      await deps
        .appendRow(row)
        .catch((e: unknown) => deps.warn(`log write failed: ${errorText(e)}`));
    };
    for (const [name, t] of threads) {
      try {
        await rebuild({ ...deps, commit, dir, seen, log }, name, t);
      } catch (e) {
        deps.warn(`thread ${name} failed: ${errorText(e)}`);
      }
    }
    const announced = new Set<string>();
    for (const [name, t] of threads) {
      const own = t.posts.some(({ text }) => {
        const fm = frontMatter(text);
        return (
          fm.ok &&
          fm.data["kind"] === "announcement" &&
          String(fm.data["author"]).toLowerCase() === bot.toLowerCase()
        );
      });
      if (own) announced.add(name);
    }
    const topics = tree
      .flatMap((e) => (e.type === "tree" ? [TOPIC.exec(e.path)?.[1] ?? []] : []))
      .flat();
    await announce({
      github,
      commit,
      bot,
      topics,
      announced,
      names,
      dir,
      now: deps.now,
      seen,
      log,
      warn: deps.warn,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface Rebuild extends DeriveDeps {
  commit: string;
  dir: string;
  seen: (stage: string, key: string) => boolean;
  log: (stage: string, key: string, outcome: "pass" | "reject", reason: string) => Promise<void>;
}

/** One thread: leaves `thread.md` alone when any post fails validation; else opens a pull request if it differs. */
async function rebuild(d: Rebuild, thread: string, t: Thread): Promise<void> {
  const key = `board/${thread}@${t.tree ?? "none"}`;
  if (d.seen("thread", key)) return;
  const bad = t.posts.flatMap(({ entry }) => {
    const r = validatePost(join(d.dir, entry.path));
    return r.ok ? [] : [`${entry.path}: ${r.errors.map((e) => e.message).join("; ")}`];
  });
  if (bad.length > 0) {
    for (const reason of bad) await d.log("thread", key, "reject", reason);
    return;
  }
  const path = `board/${thread}/thread.md`;
  const want = compileThread(
    thread,
    t.posts.map(({ entry, text }) => ({ path: entry.path, text })),
  );
  const have = t.threadMd && (await d.github.readFile(path, d.commit, t.threadMd.sha));
  if (have === want || (t.posts.length === 0 && t.threadMd === undefined)) return;
  const branch = `bot/thread-${thread}`;
  await d.github.setBranch(branch, d.commit);
  await d.github.putFile(branch, path, want, `Compile ${path}`, t.threadMd?.sha);
  const pr = await d.github.openBranchPull(
    branch,
    `Compile ${path}`,
    "Derived from the post files in the thread; nobody edits it.",
  );
  await d.log(
    "thread",
    key,
    "pass",
    pr === 0 ? `updated the open pull request for ${path}` : `opened #${pr} for ${path}`,
  );
}
