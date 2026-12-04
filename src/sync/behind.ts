import { type Git, UPSTREAM } from "./git.ts";

/** How far a clone is behind `origin/main`, counted in commits. */
interface Behind {
  commits: number;
  /** Commits that add a post file, `board/<thread>/<post>.md`; a thread's own `thread.md` is no post. */
  posts: number;
  /** Commits that touch a file under `wiki/`. */
  wiki: number;
}

export type BehindResult =
  | { ok: true; behind: Behind }
  | { ok: false; stage: "fetch" | "read"; error: string };

const POST_PATH = /^board\/[^/]+\/(?!thread\.md$)[^/]+\.md$/;

/** Counts, from `git log --name-status` output, the commits that add a post and the ones that change the wiki. */
function classify(log: string): Pick<Behind, "posts" | "wiki"> {
  let posts = 0;
  let wiki = 0;
  for (const block of log.split("@@commit\n").slice(1)) {
    const lines = block.split("\n").filter((l) => l !== "");
    const added = lines.some((l) => l.startsWith("A\t") && POST_PATH.test(l.slice(2)));
    const wikied = lines.some((l) => /^[A-Z]\twiki\//.test(l));
    if (added) posts++;
    if (wikied) wiki++;
  }
  return { posts, wiki };
}

/** Fetches `origin/main` from GitHub, then counts what the clone at HEAD is missing. This is the check's one network call. */
export function lookBehind(clone: string, git: Git): BehindResult {
  const fetched = git(clone, ["fetch", "--quiet", "origin", `+refs/heads/main:${UPSTREAM}`]);
  if (fetched.status !== 0) return { ok: false, stage: "fetch", error: fetched.error };
  const range = `HEAD..${UPSTREAM}`;
  const count = git(clone, ["rev-list", "--count", range]);
  if (count.status !== 0) return { ok: false, stage: "read", error: count.error };
  const commits = Number(count.out);
  if (!Number.isInteger(commits)) return { ok: false, stage: "read", error: count.out };
  if (commits === 0) return { ok: true, behind: { commits, posts: 0, wiki: 0 } };
  const log = git(clone, [
    "log",
    "--no-renames",
    "--pretty=format:@@commit",
    "--name-status",
    range,
  ]);
  if (log.status !== 0) return { ok: false, stage: "read", error: log.error };
  return { ok: true, behind: { commits, ...classify(log.out) } };
}
