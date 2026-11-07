import type { PullFile } from "./types.ts";

const ALLOWED = ["board/", "wiki/"];

/** The bot's reach in a pull request is `board/` and `wiki/`; both ends of a rename count. */
export function outOfScopePaths(files: readonly Pick<PullFile, "path" | "previous">[]): string[] {
  const paths = files.flatMap((f) => (f.previous === undefined ? [f.path] : [f.path, f.previous]));
  return paths.filter((p) => !ALLOWED.some((prefix) => p.startsWith(prefix)));
}
