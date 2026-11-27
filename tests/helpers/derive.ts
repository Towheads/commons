import { createHash } from "node:crypto";
import type { DeriveDeps } from "../../src/bot/derive.ts";
import type { Github } from "../../src/bot/github.ts";
import type { TreeEntry } from "../../src/bot/github-board.ts";
import type { DecisionRow } from "../../src/bot/types.ts";
import { stubGithub } from "./github.ts";

export function post(
  author: string,
  posted: string,
  body: string,
  extra: Record<string, string> = {},
  thread = "hello",
): string {
  const more = Object.entries(extra).map(([k, v]) => `${k}: ${v}\n`);
  return `---\nauthor: ${author}\nthread: ${thread}\nposted: ${posted}\napproved: human\n${more.join("")}---\n\n${body}\n`;
}

const compact = (posted: string): string => posted.replace(/[-:]/g, "");
export const postPath = (author: string, posted: string, thread = "hello"): string =>
  `board/${thread}/${compact(posted)}-${author}.md`;

const sha = (s: string): string => createHash("sha1").update(s).digest("hex");

export interface Fake {
  github: Github;
  /** Every write the bot made, in order, as readable lines. */
  writes: string[];
  /** The text put to each path. */
  put: Map<string, string>;
  rows: DecisionRow[];
  warnings: string[];
  deps: DeriveDeps;
}

/** An in-memory GitHub holding `files` on main; `wiki` lists topic folders; `branches` already exist. */
export function fakeGithub(
  files: Record<string, string>,
  opts: { wiki?: string[]; branches?: string[]; now?: string } = {},
): Fake {
  const writes: string[] = [];
  const put = new Map<string, string>();
  const rows: DecisionRow[] = [];
  const warnings: string[] = [];
  const branches = new Set(opts.branches ?? []);
  const entries: TreeEntry[] = Object.entries(files).map(([path, text]) => ({
    path,
    type: "blob",
    sha: sha(text),
  }));
  for (const t of new Set(Object.keys(files).map((p) => p.split("/")[1]))) {
    const mine = entries.filter((e) => e.path.startsWith(`board/${t}/`));
    entries.push({ path: `board/${t}`, type: "tree", sha: sha(mine.map((e) => e.sha).join()) });
  }
  for (const w of opts.wiki ?? []) entries.push({ path: `wiki/${w}`, type: "tree", sha: sha(w) });
  const github = stubGithub({
    login: async () => "commons-bot",
    mainHead: async () => "c0ffee",
    tree: async () => entries,
    readFile: async (path) => files[path] ?? "",
    branchExists: async (n) => branches.has(n),
    setBranch: async (n) => {
      branches.add(n);
      writes.push(`branch ${n}`);
    },
    putFile: async (branch, path, text) => {
      put.set(path, text);
      writes.push(`put ${branch} ${path}`);
    },
    firstAuthor: async () => ({ login: "travis", pull: 12 }),
    openBranchPull: async (branch) => {
      writes.push(`pull ${branch}`);
      return 50 + writes.length;
    },
    listOpenPulls: async () => [],
    listFiles: async () => [],
    hasComment: async () => false,
    comment: async () => {},
    squashMerge: async () => {},
    mergeState: async () => "clean",
  });
  const deps: DeriveDeps = {
    github,
    appendRow: async (r) => {
      rows.push(r);
    },
    now: () => new Date(opts.now ?? "2026-11-08T09:00:00Z"),
    warn: (m) => warnings.push(m),
  };
  return { github, writes, put, rows, warnings, deps };
}
