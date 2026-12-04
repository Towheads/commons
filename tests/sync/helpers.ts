import { readFileSync } from "node:fs";
import { runGit } from "../../src/sync/git.ts";
import type { SyncReport } from "../../src/sync/report.ts";
import { run } from "../../src/sync/run.ts";
import { makeRemote, post, type Remote } from "../helpers/remote.ts";
import { commit, sh, write } from "../helpers/repo.ts";

export const head = (clone: string) => sh(clone, "git", ["rev-parse", "HEAD"]).trim();

/** A remote with one commit, and its clone. */
export function seeded(): Remote {
  return makeRemote({
    ".gitignore": readFileSync(".gitignore", "utf8"),
    "wiki/a.md": "a\n",
    "board/intro/thread.md": "t\n",
  });
}

/** Runs `npm run sync -- <args>` in-process on `clone`; the lines it printed, its exit code, and each report. */
export function sync(
  clone: string,
  args: string[],
  report?: (s: SyncReport) => unknown,
): { text: string; code: number; reports: SyncReport[] } {
  const lines: string[] = [];
  const reports: SyncReport[] = [];
  const code = run(args, {
    clone,
    git: runGit,
    out: (l) => lines.push(l),
    report: (s) => {
      reports.push(s);
      return report?.(s);
    },
  });
  return { text: lines.join("\n"), code, reports };
}

export function aPost(n: number) {
  return post({ author: "Ann", thread: "intro", posted: `2026-12-0${n}T10:00:00Z` });
}

export { commit, sh, write };
