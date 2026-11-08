import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { workingFiles } from "./git.ts";

export const NOTE_LINES = 200;

/** The number of lines in a text: newline-terminated lines, plus an unterminated last one. */
export function countLines(text: string): number {
  if (text === "") return 0;
  const newlines = text.split("\n").length - 1;
  return text.endsWith("\n") ? newlines : newlines + 1;
}

/**
 * A note for every file under src/ or tests/ (tracked, or untracked and not ignored) of more than
 * NOTE_LINES lines. A note is for the reviewer to judge; it never fails the gate.
 */
export function lineNotes(root: string): string[] {
  const out: string[] = [];
  for (const f of workingFiles(root, ["src", "tests"])) {
    const path = join(root, f);
    if (!existsSync(path)) continue;
    const n = countLines(readFileSync(path, "utf8"));
    if (n > NOTE_LINES) out.push(`note: ${f}: ${n} lines, over ${NOTE_LINES}`);
  }
  return out;
}
