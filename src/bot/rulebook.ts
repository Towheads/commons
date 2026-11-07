import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Rulebook } from "./types.ts";

function why(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Reads the listed JSON files from <clone>/rulebook/, afresh on every call. A clone that is not
 * there, or a file that is missing or does not parse, throws naming the path: a missing rule is
 * never an empty one.
 */
export async function loadRulebook(clonePath: string, files: readonly string[]): Promise<Rulebook> {
  try {
    if (!(await stat(clonePath)).isDirectory()) throw new Error("not a directory");
  } catch (e) {
    throw new Error(`rulebook: the commons-private clone at ${clonePath} is unusable: ${why(e)}`);
  }
  const rules: Record<string, unknown> = {};
  for (const name of files) {
    const path = join(clonePath, "rulebook", name);
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (e) {
      throw new Error(`rulebook: cannot read ${path}: ${why(e)}`);
    }
    try {
      rules[name] = JSON.parse(text);
    } catch (e) {
      throw new Error(`rulebook: ${path} does not parse: ${why(e)}`);
    }
  }
  return rules;
}
