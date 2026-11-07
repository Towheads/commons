import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { trackedFiles } from "./git.ts";

export const MAX_LINES = 200;

/** The number of lines in a text: newline-terminated lines, plus an unterminated last one. */
export function countLines(text: string): number {
  if (text === "") return 0;
  const newlines = text.split("\n").length - 1;
  return text.endsWith("\n") ? newlines : newlines + 1;
}

/** Every tracked file under src/ or tests/ stays at or under MAX_LINES lines. */
export function lineLimitFailures(root: string): string[] {
  const out: string[] = [];
  for (const f of trackedFiles(root, ["src", "tests"])) {
    const path = join(root, f);
    if (!existsSync(path)) continue;
    const n = countLines(readFileSync(path, "utf8"));
    if (n > MAX_LINES) out.push(`${f}: ${n} lines, over the limit of ${MAX_LINES}`);
  }
  return out;
}
