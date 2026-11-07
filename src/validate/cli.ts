import { statSync } from "node:fs";
import { validatePost } from "./post.ts";
import type { ValidationError, ValidationResult } from "./types.ts";
import { err, reason, result, UNREADABLE } from "./types.ts";
import { validateWiki } from "./wiki.ts";

function check(path: string): ValidationResult {
  try {
    return statSync(path).isDirectory() ? validateWiki(path) : validatePost(path);
  } catch (e) {
    return result([err(path, "file", UNREADABLE, `cannot read the path: ${reason(e)}`)]);
  }
}

/** Exit 0 when every path passes, 1 when any fails, 2 when any path cannot be read. */
export function run(paths: string[]): number {
  if (paths.length === 0) {
    console.error("usage: npm run validate -- <path>...  (a file is a post, a folder is a wiki)");
    return 2;
  }
  const errors: ValidationError[] = [];
  for (const path of paths) {
    const r = check(path);
    if (r.ok) console.log(`ok ${path}`);
    else errors.push(...r.errors);
  }
  for (const e of errors) console.error(`${e.file}: ${e.field}: ${e.rule}: ${e.message}`);
  if (errors.some((e) => e.rule === UNREADABLE)) return 2;
  return errors.length > 0 ? 1 : 0;
}

process.exitCode = run(process.argv.slice(2));
