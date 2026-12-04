import { type Git, UPSTREAM } from "./git.ts";
import { reportSync as defaultReport, type SyncReport } from "./report.ts";

export type PullResult =
  | { kind: "current" }
  | { kind: "pulled"; from: string; to: string; commits: number }
  | { kind: "refused"; why: string };

/** Why a pull would be refused, in plain words, or null when the clone can fast-forward. Reads only. */
export function refusal(clone: string, git: Git): string | null {
  const step = (args: string[]) => git(clone, args);
  const target = step(["rev-parse", "--verify", "--quiet", UPSTREAM]);
  if (target.status !== 0) {
    return "I have not looked at GitHub yet, so there is nothing to bring your copy up to.";
  }
  const branch = step(["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branch.out !== "main") {
    return `Your copy is not on the main branch (${branch.out || "it is detached"}), so I left it alone.`;
  }
  const head = step(["rev-parse", "HEAD"]);
  if (head.status !== 0) return `I could not read where your copy is: ${head.error}`;
  if (step(["merge-base", "--is-ancestor", head.out, target.out]).status !== 0) {
    return "Your copy has changes of its own that GitHub does not have, so it cannot be brought up to date without merging. I left it alone.";
  }
  const dirty = step(["status", "--porcelain", "--untracked-files=no"]);
  if (dirty.status !== 0)
    return `I could not tell whether you have unsaved changes: ${dirty.error}`;
  if (dirty.out !== "") {
    return "You have unsaved changes to files in your copy, and bringing it up to date could overwrite them. I left it alone.";
  }
  return null;
}

/**
 * Moves the clone to the `origin/main` the last check fetched, by fast-forward only; it makes no network
 * call. A clone that cannot fast-forward is refused with the reason. After a completed sync it calls
 * `report` exactly once, and a throw or a rejected promise from it changes nothing.
 */
export function pullClone(
  clone: string,
  git: Git,
  report: (sync: SyncReport) => unknown = defaultReport,
): PullResult {
  const why = refusal(clone, git);
  if (why !== null) return { kind: "refused", why };
  const from = git(clone, ["rev-parse", "HEAD"]).out;
  const to = git(clone, ["rev-parse", UPSTREAM]).out;
  if (from === to) return { kind: "current" };
  const merged = git(clone, ["merge", "--ff-only", "--quiet", to]);
  if (merged.status !== 0) {
    return { kind: "refused", why: `Git would not bring your copy up to date: ${merged.error}` };
  }
  const commits = Number(git(clone, ["rev-list", "--count", `${from}..${to}`]).out) || 0;
  try {
    const result = report({ from, to, commits });
    if (result instanceof Promise) result.catch(() => {});
  } catch {
    // The sync is already done; a reporting failure must not undo or fail it.
  }
  return { kind: "pulled", from, to, commits };
}
