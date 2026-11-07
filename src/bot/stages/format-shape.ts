import type { PullFile, StageResult } from "../types.ts";

const reject = (reason: string): StageResult => ({ outcome: "reject", reason });

const touches = (f: PullFile, prefix: string): boolean =>
  f.path.startsWith(prefix) || (f.previous?.startsWith(prefix) ?? false);

/** The one new post file of a pull request, or the refusal of its shape. */
export type Shape = { post: PullFile } | { post: undefined; result: StageResult };

/**
 * One pull request is one new post. Anything under board/ must be an added file, and there must be
 * exactly one; wiki/ may be touched by the owner alone, whose pull request may then carry no post.
 */
export function shapeOf(files: readonly PullFile[], isOwner: boolean): Shape {
  const refuse = (reason: string): Shape => ({ post: undefined, result: reject(reason) });
  const wiki = files.filter((f) => touches(f, "wiki/"));
  if (wiki.length > 0 && !isOwner) {
    return refuse(`only the repository owner changes wiki/: ${wiki.map((f) => f.path).join(", ")}`);
  }
  const board = files.filter((f) => touches(f, "board/"));
  const changed = board.filter((f) => f.status !== "added" || f.previous !== undefined);
  if (changed.length > 0) {
    const what = changed.map((f) => `${f.path} (${f.status})`).join(", ");
    return refuse(`a pull request adds new posts and changes no existing file: ${what}`);
  }
  if (board.length > 1) {
    return refuse(
      `a pull request adds one post, not ${board.length}: ${board.map((f) => f.path).join(", ")}`,
    );
  }
  const [post] = board;
  if (post !== undefined) return { post };
  if (wiki.length > 0)
    return { post: undefined, result: { outcome: "pass", reason: "owner's wiki change, no post" } };
  return refuse("the pull request adds no post");
}
