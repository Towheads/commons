import { parseCount, readCommitted } from "./count.ts";
import { git } from "./git.ts";
import { RETIRED_FILE, retirements } from "./retired.ts";

export interface Env {
  CHECK_BASE?: string | undefined;
}

/** The commit the PR is measured from: the merge base of CHECK_BASE (default origin/main) and HEAD. */
export function resolveBase(root: string, env: Env): { base: string } | { error: string } {
  const ref = env.CHECK_BASE || "origin/main";
  const r = git(root, ["merge-base", ref, "HEAD"]);
  const base = r.stdout.trim();
  if (r.status !== 0 || base === "") {
    return {
      error: `cannot resolve the base '${ref}'; fetch it (git fetch origin main) or set CHECK_BASE`,
    };
  }
  return { base };
}

/** Parses `git diff --name-status -z` output into [status, path] pairs. */
export function parseNameStatus(out: string): Array<[string, string]> {
  const parts = out.split("\0");
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    pairs.push([parts[i] ?? "", parts[i + 1] ?? ""]);
  }
  return pairs;
}

/**
 * Acceptance tests are read-only to the PR that makes them pass: no file under tests/issues/ that
 * exists on the base is changed or deleted, and no file under tests/ is deleted or renamed, except
 * the files the PR's own tests/retired lists (see retired.ts).
 */
export function immutableFailures(root: string, env: Env = process.env): string[] {
  const resolved = resolveBase(root, env);
  if ("error" in resolved) return [`tests/: ${resolved.error}`];
  const r = git(root, [
    "diff",
    "--name-status",
    "--no-renames",
    "-z",
    resolved.base,
    "--",
    "tests",
  ]);
  if (r.status !== 0) return [`tests/: git diff failed: ${r.stderr.trim()}`];
  const retired = retirements(root, resolved.base);
  const out: string[] = [...retired.errors];
  const gone = new Set(retired.entries.filter((e) => !e.kept).map((e) => e.path));
  for (const [status, path] of parseNameStatus(r.stdout)) {
    if (status.startsWith("D")) {
      if (!gone.has(path)) out.push(`${path}: a test file is deleted or renamed`);
    } else if (!status.startsWith("A") && path.startsWith("tests/issues/")) {
      out.push(`${path}: an acceptance test that exists on the base is changed`);
    }
  }
  const allowance = retired.entries.reduce((n, e) => n + e.count, 0);
  out.push(...countLoweredFailures(root, resolved.base, allowance));
  return out;
}

/** No PR lowers tests/count below the base's, less the tests the PR's own tests/retired lists. */
function countLoweredFailures(root: string, base: string, allowance: number): string[] {
  const shown = git(root, ["show", `${base}:tests/count`]);
  if (shown.status !== 0) return [];
  const before = parseCount(shown.stdout);
  if (before === undefined) return [];
  const after = readCommitted(root);
  if (after !== undefined && after >= before - allowance) return [];
  const now = after === undefined ? "missing or not an integer" : String(after);
  const floor =
    allowance > 0
      ? `${before - allowance} (${before} on the base less ${allowance} retired in ${RETIRED_FILE})`
      : `${before} on the base`;
  return [`tests/count: ${now}, below ${floor}`];
}
