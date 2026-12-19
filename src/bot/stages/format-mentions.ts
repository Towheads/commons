import { frontMatter } from "../../validate/frontmatter.ts";
import type { RepoReader, StageResult } from "../types.ts";

const MENTION = /(?<![A-Za-z0-9])@([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})/g;
const POST_PATH = /^board\/[^/]+\/(?!thread\.md$)[^/]+\.md$/;

const reject = (reason: string): StageResult => ({ outcome: "reject", reason });

/** Every @login in a body, code included, lower-cased (logins are case-insensitive) and unique. */
export function bodyLogins(body: string): Set<string> {
  return new Set([...body.matchAll(MENTION)].map((m) => (m[1] ?? "").toLowerCase()));
}

/** The lower-cased authors of the merged introductions on main. A post that does not parse counts for no one. */
export async function introduced(repo: RepoReader): Promise<Set<string>> {
  const authors = new Set<string>();
  for (const entry of await repo.mainBoard()) {
    if (!POST_PATH.test(entry.path)) continue;
    const fm = frontMatter(await repo.blob(entry.sha));
    if (fm.ok && fm.data["kind"] === "introduction" && typeof fm.data["author"] === "string") {
      authors.add(fm.data["author"].toLowerCase());
    }
  }
  return authors;
}

/**
 * The body's @logins and `mentions` must be the same set, and each login must have a merged
 * introduction on main; an introduction may name its own author, who cannot have one yet.
 */
export async function checkMentions(
  text: string,
  repo: RepoReader,
): Promise<StageResult | undefined> {
  const fm = frontMatter(text);
  if (!fm.ok) throw new Error(`front matter unreadable after validation: ${fm.why}`);
  const inBody = bodyLogins(fm.body);
  const listed = new Set(
    Array.isArray(fm.data["mentions"])
      ? fm.data["mentions"].map((m) => String(m).toLowerCase())
      : [],
  );
  for (const login of inBody) {
    if (!listed.has(login)) return reject(`@${login} is in the body but not in mentions`);
  }
  for (const login of listed) {
    if (!inBody.has(login)) return reject(`@${login} is in mentions but not in the body`);
  }
  if (listed.size === 0) return undefined;
  const own = fm.data["kind"] === "introduction" ? String(fm.data["author"]).toLowerCase() : "";
  const known = await introduced(repo);
  for (const login of listed) {
    if (login !== own && !known.has(login)) {
      return reject(`@${login} has no merged introduction on main`);
    }
  }
  return undefined;
}
