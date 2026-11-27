import type { PullContext, Rulebook } from "../types.ts";

/** The owner's login from the rulebook's format.json, lower-cased. Missing or malformed throws. */
export function ownerOf(rulebook: Rulebook): string {
  const rule = rulebook["format.json"];
  const owner =
    typeof rule === "object" && rule !== null
      ? (rule as Record<string, unknown>)["owner"]
      : undefined;
  if (typeof owner !== "string" || owner === "") {
    throw new Error("rulebook: format.json has no owner login");
  }
  return owner.toLowerCase();
}

const inWiki = (path: string | undefined): boolean =>
  path === undefined || path.startsWith("wiki/");

/**
 * Whether the pull request is the owner's wiki change: at least one file, every path and every
 * rename's previous path under wiki/, and the author is the owner `format` names. A missing or
 * malformed owner is not anyone.
 */
export function isOwnerWikiChange(ctx: PullContext): boolean {
  if (ctx.files.length === 0 || !ctx.files.every((f) => inWiki(f.path) && inWiki(f.previous)))
    return false;
  try {
    return ctx.author.toLowerCase() === ownerOf(ctx.rulebook);
  } catch {
    return false;
  }
}
