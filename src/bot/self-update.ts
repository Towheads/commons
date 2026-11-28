import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The clone the bot runs from: the repository root holding `src/bot/main.ts`. */
export const BOT_CLONE = fileURLToPath(new URL("../..", import.meta.url));

/** Runs git in `cwd` with these arguments, with no shell; `error` says why when git failed. */
export type Git = (
  cwd: string,
  args: string[],
) => { status: number | null; out: string; error: string };

const runGit: Git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return {
    status: r.status,
    out: (r.stdout ?? "").trim(),
    error: r.error ? String(r.error) : (r.stderr ?? "").trim(),
  };
};

/** What one look at `origin/main` found: nothing newer, the clone moved to newer code, or why not. */
export type UpdateResult =
  | { kind: "current" }
  | { kind: "updated"; from: string; to: string }
  | { kind: "skipped"; reason: string };

/** The full commit the clone has checked out, or null when it cannot be read. */
export function headCommit(clone: string, git: Git = runGit): string | null {
  const r = git(clone, ["rev-parse", "HEAD"]);
  return r.status === 0 && /^[0-9a-f]{40,64}$/.test(r.out) ? r.out : null;
}

/**
 * Fetches `origin/main` and, when it is ahead of `started` (the commit the process began on) and the
 * clone can fast-forward to it, brings the clone there. A clone with a local commit, a changed tracked
 * file or a checkout that is not `main` is left untouched, and so is one whose fetch fails: the result
 * says why. Untracked files do not block. Never throws.
 */
export function checkForUpdate(clone: string, started: string, git: Git = runGit): UpdateResult {
  const skip = (reason: string): UpdateResult => ({ kind: "skipped", reason });
  const step = (args: string[]) => git(clone, args);
  const fetched = step(["fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main"]);
  if (fetched.status !== 0) return skip(`git fetch origin main failed: ${fetched.error}`);
  const target = step(["rev-parse", "refs/remotes/origin/main"]);
  if (target.status !== 0) return skip(`origin/main cannot be read: ${target.error}`);
  const to = target.out;
  const ancestor = (a: string, b: string) => step(["merge-base", "--is-ancestor", a, b]).status;
  if (ancestor(to, started) === 0) return { kind: "current" };
  if (ancestor(started, to) !== 0) {
    return skip(`the commit running (${started}) is not an ancestor of origin/main: local commits`);
  }
  const head = step(["rev-parse", "HEAD"]);
  if (head.status !== 0) return skip(`HEAD cannot be read: ${head.error}`);
  // Pulled by hand and not restarted: the files are already there, so only the restart is missing.
  if (head.out === to) return { kind: "updated", from: started, to };
  const branch = step(["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branch.out !== "main") return skip(`the clone is not on main (${branch.out || "detached"})`);
  if (ancestor(head.out, to) !== 0) return skip("the clone has local commits not on origin/main");
  const dirty = step(["status", "--porcelain", "--untracked-files=no"]);
  if (dirty.status !== 0) return skip(`git status failed: ${dirty.error}`);
  if (dirty.out !== "") return skip("the clone has uncommitted changes to a tracked file");
  const merged = step(["merge", "--ff-only", "--quiet", to]);
  if (merged.status !== 0) return skip(`git merge --ff-only failed: ${merged.error}`);
  return { kind: "updated", from: started, to };
}

/**
 * The step the watcher takes before each pass: true when the clone now holds newer code and the process
 * should end so the service restarts it. A skipped update is logged once per distinct reason, and again
 * only after the reason changes or a look finds nothing to skip.
 */
export function createSelfUpdate(
  clone: string,
  started: string,
  log: (line: string) => void,
  git: Git = runGit,
): () => boolean {
  let last: string | undefined;
  return () => {
    const r = checkForUpdate(clone, started, git);
    if (r.kind === "skipped") {
      if (r.reason !== last) log(`not updating: ${r.reason}`);
      last = r.reason;
      return false;
    }
    last = undefined;
    if (r.kind === "current") return false;
    log(`updated to ${r.to} (was ${r.from}); exiting so the service restarts on it`);
    return true;
  };
}
