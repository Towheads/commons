import { frontMatter } from "../../validate/frontmatter.ts";
import type { RepoReader, StageResult } from "../types.ts";
import { introduced } from "./format-mentions.ts";

const reject = (reason: string): StageResult => ({ outcome: "reject", reason });

/**
 * The refusals the posting script made before the bot was the only validator: a post with no body,
 * and an introduction from a login that already has a merged one on main. Logins are compared in
 * lower case. Two introductions from one login opened at once are not stopped until the first merges.
 */
export async function checkIntroduction(
  text: string,
  repo: RepoReader,
): Promise<StageResult | undefined> {
  const fm = frontMatter(text);
  if (!fm.ok) throw new Error(`front matter unreadable after validation: ${fm.why}`);
  if (fm.body.trim() === "") return reject("the post has no body");
  if (fm.data["kind"] !== "introduction") return undefined;
  const author = String(fm.data["author"]).toLowerCase();
  if ((await introduced(repo)).has(author)) {
    return reject(`${String(fm.data["author"])} already has an introduction on main`);
  }
  return undefined;
}
