import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { entryFailures } from "./entry.ts";
import { git, trackedFiles } from "./git.ts";

export const TEMPLATE_HEADINGS = [
  "## Observed",
  "## Class or site",
  "## Product outcome",
  "## Alternatives considered",
  "## Acceptance",
  "## Depends on",
  "## Done when",
];

/** (a) No whitespace errors anywhere in the tree as staged (in CI, the commit under test). */
export function whitespaceFailures(root: string): string[] {
  const empty = git(root, ["hash-object", "-t", "tree", "/dev/null"]).stdout.trim();
  const r = git(root, ["diff", "--cached", "--check", empty]);
  if (r.status === 0) return [];
  const detail = (r.stdout + r.stderr).trim();
  return [`${detail}\nwhitespace errors in the tree (git diff --cached --check)`];
}

/** (b) Every issue template carries the five fields, Depends on and Done when. */
export function templateFailures(root: string): string[] {
  const dir = join(root, ".github", "ISSUE_TEMPLATE");
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!statSync(path).isFile()) continue;
    const lines = new Set(readFileSync(path, "utf8").split("\n"));
    for (const h of TEMPLATE_HEADINGS) {
      if (!lines.has(h)) out.push(`.github/ISSUE_TEMPLATE/${name}: missing heading '${h}'`);
    }
  }
  return out;
}

/** (c) CI names the one required job, checks. */
export function ciJobFailures(root: string): string[] {
  const path = join(root, ".github", "workflows", "ci.yml");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (/^ {2}checks:/m.test(text)) return [];
  return [".github/workflows/ci.yml: no job named 'checks'"];
}

/** (d) Every .md and .yml file ends with a newline. */
export function newlineFailures(root: string): string[] {
  const out: string[] = [];
  for (const f of trackedFiles(root, ["*.md", "*.yml"])) {
    const path = join(root, f);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    if (text !== "" && !text.endsWith("\n")) out.push(`${f}: does not end with a newline`);
  }
  return out;
}

export function repoRuleFailures(root: string): string[] {
  return [
    ...whitespaceFailures(root),
    ...templateFailures(root),
    ...ciJobFailures(root),
    ...newlineFailures(root),
    ...entryFailures(root),
  ];
}
