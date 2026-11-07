import { format } from "../../src/bot/stages/format.ts";
import type {
  PullFile,
  RepoReader,
  Rulebook,
  StageRead,
  StageResult,
  TreeEntry,
} from "../../src/bot/types.ts";

export const OWNER = "towner";
export const PATH = (author = "ada", thread = "hello") =>
  `board/${thread}/20261107T071000Z-${author.toLowerCase()}.md`;

interface PostFields {
  author?: string;
  thread?: string;
  kind?: string;
  approved?: string;
  mentions?: string[] | undefined;
  body?: string;
}

/** A post's text; a field set to undefined is left out, as a member's file could leave it. */
export function postText(f: PostFields = {}): string {
  const lines = [
    "---",
    `author: ${f.author ?? "ada"}`,
    `thread: ${f.thread ?? "hello"}`,
    "posted: 2026-11-07T07:10:00Z",
    ...(f.approved === "" ? [] : [`approved: ${f.approved ?? "human"}`]),
    ...(f.kind === undefined ? [] : [`kind: ${f.kind}`]),
    ...(f.mentions === undefined ? [] : [`mentions: ${JSON.stringify(f.mentions)}`]),
    "---",
    f.body ?? "Hello, everyone.",
    "",
  ];
  return lines.join("\n");
}

export const added = (path: string, sha: string): PullFile => ({ path, status: "added", sha });

/** A main branch holding the given posts, each at its own conventional path. */
export function mainWith(posts: Record<string, string>) {
  const tree: TreeEntry[] = [];
  const blobs: Record<string, string> = {};
  Object.entries(posts).forEach(([path, text], i) => {
    tree.push({ path, sha: `m${i}` });
    blobs[`m${i}`] = text;
  });
  return { tree, blobs };
}

export const INTRODUCTIONS = mainWith({
  "board/welcome/20261101T090000Z-grace.md": postText({ author: "grace", kind: "introduction" }),
  "board/welcome/20261101T091000Z-linus.md": postText({ author: "linus", kind: "introduction" }),
});

interface Scenario {
  author?: string;
  files: PullFile[];
  blobs?: Record<string, string>;
  main?: ReturnType<typeof mainWith>;
  rulebook?: Rulebook;
}

/** Runs the format stage on a pull request read from an in-memory repo; `reads` lists the blobs asked for. */
export async function runFormat(s: Scenario): Promise<StageResult & { reads: string[] }> {
  const main = s.main ?? INTRODUCTIONS;
  const all = { ...main.blobs, ...s.blobs };
  const reads: string[] = [];
  const repo: RepoReader = {
    mainBoard: async () => main.tree,
    blob: async (sha) => {
      reads.push(sha);
      const text = all[sha];
      if (text === undefined) throw new Error(`no blob ${sha}`);
      return text;
    },
  };
  const got = await format({
    number: 7,
    head: "h1",
    title: "t",
    author: s.author ?? "ada",
    files: s.files,
    rulebook: s.rulebook ?? { "format.json": { owner: OWNER } },
    repo,
    read: async () => "",
    model: { name: "m", chat: async () => "" },
    world: {} as unknown as StageRead,
  });
  return { ...got, reads };
}

/** One pull request adding the given post text at the author's conventional path. */
export const adding = (text: string, author = "ada", extra: Partial<Scenario> = {}) =>
  runFormat({ author, files: [added(PATH(author), "p1")], blobs: { p1: text }, ...extra });
