import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";

/** One line of tests/retired: a test file and how many tests it held; `kept` when the file stays. */
export interface Retired {
  path: string;
  count: number;
  kept: boolean;
}

export const RETIRED_FILE = "tests/retired";

const LINE = /^(tests\/\S+) (\d+)( kept)?$/;

/** Parses tests/retired: one `<path> <count>[ kept]` per line; blank lines and `#` lines are notes. */
export function parseRetired(text: string): { entries: Retired[]; errors: string[] } {
  const entries: Retired[] = [];
  const errors: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    const m = LINE.exec(line);
    if (m?.[1] === undefined || m[2] === undefined) {
      errors.push(`${RETIRED_FILE}: '${line}' is not '<tests/path> <count>[ kept]'`);
    } else entries.push({ path: m[1], count: Number(m[2]), kept: m[3] !== undefined });
  }
  return { entries, errors };
}

/**
 * The retirements this PR introduces. tests/retired excuses deletions only in the PR that adds it:
 * when the base already has it, it must be unchanged and excuses nothing, so once merged it cannot
 * excuse a later deletion. Each entry must name a file that exists on the base, and is absent at
 * HEAD unless marked `kept` (some of its tests were removed, the file stays).
 */
export function retirements(root: string, base: string): { entries: Retired[]; errors: string[] } {
  const file = join(root, RETIRED_FILE);
  const onBase = git(root, ["cat-file", "-e", `${base}:${RETIRED_FILE}`]).status === 0;
  if (onBase) {
    const was = git(root, ["show", `${base}:${RETIRED_FILE}`]).stdout;
    const now = existsSync(file) ? readFileSync(file, "utf8") : undefined;
    const same = now === was;
    return {
      entries: [],
      errors: same ? [] : [`${RETIRED_FILE}: exists on the base and is not changed`],
    };
  }
  if (!existsSync(file)) return { entries: [], errors: [] };
  const parsed = parseRetired(readFileSync(file, "utf8"));
  const errors = [...parsed.errors];
  for (const e of parsed.entries) {
    if (e.path.startsWith("tests/issues/"))
      errors.push(`${e.path}: a tests/issues file is never retired`);
    else if (git(root, ["cat-file", "-e", `${base}:${e.path}`]).status !== 0) {
      errors.push(`${e.path}: retired, but not a file on the base`);
    } else if (existsSync(join(root, e.path)) !== e.kept) {
      errors.push(
        e.kept ? `${e.path}: marked kept, but deleted` : `${e.path}: retired, but still there`,
      );
    }
  }
  return { entries: errors.length > 0 ? [] : parsed.entries, errors };
}
