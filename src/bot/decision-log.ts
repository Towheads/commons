import { appendFile, readFile } from "node:fs/promises";
import type { DecisionRow, Outcome } from "./types.ts";

const OUTCOMES: readonly string[] = ["pass", "hold", "quarantine", "reject"];

/** Appends one JSON line. A line that cannot be written throws, and the caller holds. */
export async function appendRow(path: string, row: DecisionRow): Promise<void> {
  await appendFile(path, `${JSON.stringify(row)}\n`, "utf8");
}

function isRow(v: unknown): v is DecisionRow {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r["pr"] === "number" &&
    typeof r["stage"] === "string" &&
    (r["model"] === null || typeof r["model"] === "string") &&
    typeof r["outcome"] === "string" &&
    OUTCOMES.includes(r["outcome"]) &&
    typeof r["reason"] === "string" &&
    typeof r["at"] === "string" &&
    typeof r["head"] === "string"
  );
}

/** Every row in the log, oldest first; a missing log is empty, a line that is not a row is skipped. */
export async function readRows(path: string): Promise<DecisionRow[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const rows: DecisionRow[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const v: unknown = JSON.parse(line);
      if (isRow(v)) rows.push(v);
    } catch {}
  }
  return rows;
}

const FINAL: readonly Outcome[] = ["quarantine", "reject"];

/**
 * Whether a pull request at this head commit is decided again. Quarantine and reject are final for
 * the commit; a hold is retried after `retryMs`; no row, or a pass that never reached the merge,
 * is decided now. A new head commit has no rows, so a pushed fix is decided afresh.
 */
export function needsDecision(
  rows: readonly DecisionRow[],
  pr: number,
  head: string,
  now: Date,
  retryMs: number,
): boolean {
  const last = rows.filter((r) => r.pr === pr && r.head === head).at(-1);
  if (last === undefined) return true;
  if (FINAL.includes(last.outcome)) return false;
  if (last.outcome === "hold") return now.getTime() - Date.parse(last.at) >= retryMs;
  return true;
}
