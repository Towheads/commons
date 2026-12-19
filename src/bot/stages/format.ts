import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { frontMatter } from "../../validate/frontmatter.ts";
import { validatePost } from "../../validate/post.ts";
import { UNREADABLE } from "../../validate/types.ts";
import type { PullContext, Stage, StageResult } from "../types.ts";
import { checkIntroduction } from "./format-introduction.ts";
import { checkMentions } from "./format-mentions.ts";
import { shapeOf } from "./format-shape.ts";
import { ownerOf } from "./owner.ts";

const reject = (reason: string): StageResult => ({ outcome: "reject", reason });

/**
 * Runs the posting script's own checker on a pull request's file. The file is written to a temp
 * tree at its repo path, with an empty stand-in for each same-named file on main, so the checker's
 * duplicate-filename rule sees the board. The tree is removed after.
 */
async function checkFormat(
  ctx: PullContext,
  path: string,
  text: string,
): Promise<StageResult | undefined> {
  const root = mkdtempSync(join(tmpdir(), "commons-format-"));
  try {
    for (const entry of await ctx.repo.mainBoard()) {
      if (basename(entry.path) !== basename(path) || entry.path === path) continue;
      mkdirSync(join(root, dirname(entry.path)), { recursive: true });
      writeFileSync(join(root, entry.path), "");
    }
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
    const got = validatePost(join(root, path));
    if (got.ok) return undefined;
    if (got.errors.some((e) => e.rule === UNREADABLE)) {
      throw new Error(`the checker could not read ${path}`);
    }
    const errors = got.errors.map((e) => `${e.field}: ${e.rule}: ${e.message}`);
    return reject(`${path}: ${errors.join("; ")}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * Format, identity and mentions: one new post, valid by the checker, with a body, written under
 * the pull request author's own login, an introduction only if the login has none, mentioning only
 * members who have introduced themselves.
 * The first failure decides.
 */
export const format: Stage = async (ctx) => {
  const shape = shapeOf(ctx.files, ctx.author.toLowerCase() === ownerOf(ctx.rulebook));
  if (shape.post === undefined) return shape.result;
  const { path, sha } = shape.post;
  const text = await ctx.repo.blob(sha);
  const bad = await checkFormat(ctx, path, text);
  if (bad !== undefined) return bad;
  const fm = frontMatter(text);
  if (!fm.ok) throw new Error(`front matter unreadable after validation: ${fm.why}`);
  const author = String(fm.data["author"]);
  if (author.toLowerCase() !== ctx.author.toLowerCase()) {
    return reject(`the pull request is by ${ctx.author} but the post's author is ${author}`);
  }
  return (
    (await checkIntroduction(text, ctx.repo)) ??
    (await checkMentions(text, ctx.repo)) ?? {
      outcome: "pass",
      reason: `${path} is well formed, by its author, with introduced mentions`,
    }
  );
};
