import type { Rulebook } from "../types.ts";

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
