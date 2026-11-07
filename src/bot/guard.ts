import { posix } from "node:path";
import type { PullFile, StageResult } from "./types.ts";

const THREAD_FILE = "thread.md";

const isThreadFile = (p: string): boolean =>
  p.startsWith("board/") && posix.basename(p) === THREAD_FILE;

export type Guard = { kind: "none" } | { kind: "derived" } | ({ kind: "reject" } & StageResult);

/**
 * Only the bot writes a `thread.md`. A pull request that touches one (either end of a rename) is
 * rejected unless the bot opened it and every file in it is a `thread.md`: that one is the derived
 * kind, whose content is a function of posts that already passed the stages.
 */
export function guardThreadFiles(
  files: readonly Pick<PullFile, "path" | "previous">[],
  author: string,
  bot: string,
): Guard {
  const paths = files.flatMap((f) => (f.previous === undefined ? [f.path] : [f.path, f.previous]));
  if (!paths.some(isThreadFile)) return { kind: "none" };
  if (author.toLowerCase() === bot.toLowerCase() && paths.every(isThreadFile)) {
    return { kind: "derived" };
  }
  const named = paths.filter(isThreadFile).join(", ");
  return {
    kind: "reject",
    outcome: "reject",
    reason: `${author} touches ${named}; only the bot writes a thread file`,
  };
}
