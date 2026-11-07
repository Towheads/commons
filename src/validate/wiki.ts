import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ValidationResult } from "./types.ts";
import { err, FOLDER_NAME, reason, result, UNREADABLE, type ValidationError } from "./types.ts";

const ENTRY = /^\s*[-*+]\s/;
const LINK = /\]\(([^)\s]*)\)/;

/** The topics the index lists, and an error for each entry that does not link <topic>/<topic>.md. */
function indexEntries(
  index: string,
  text: string,
): { topics: string[]; errors: ValidationError[] } {
  const topics: string[] = [];
  const errors: ValidationError[] = [];
  for (const line of text.split("\n").filter((l) => ENTRY.test(l))) {
    const target = LINK.exec(line)?.[1] ?? "";
    const m = /^([^/]+)\/([^/]+)\.md$/.exec(target);
    if (m && m[1] === m[2]) topics.push(m[1] ?? "");
    else
      errors.push(
        err(index, "index", "index-entry", `entry '${line.trim()}' must link <topic>/<topic>.md`),
      );
  }
  return { topics, errors };
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Check a wiki/ folder: its index against its topic folders, and each topic's document. */
export function validateWiki(dir: string): ValidationResult {
  const index = join(dir, "index.md");
  let folders: string[];
  try {
    folders = readdirSync(dir).filter((n) => !n.startsWith(".") && isDir(join(dir, n)));
  } catch (e) {
    return result([err(dir, "dir", UNREADABLE, `cannot read the folder: ${reason(e)}`)]);
  }
  const errors: ValidationError[] = [];
  let listed: string[] = [];
  let indexRead = true;
  try {
    const entries = indexEntries(index, readFileSync(index, "utf8"));
    listed = entries.topics;
    errors.push(...entries.errors);
  } catch (e) {
    indexRead = false;
    errors.push(err(index, "index", "index-missing", `cannot read the wiki index: ${reason(e)}`));
  }
  for (const topic of folders) {
    const folder = join(dir, topic);
    if (!FOLDER_NAME.test(topic)) {
      errors.push(
        err(
          folder,
          "topic",
          "topic-name",
          `topic folder '${topic}' must be lowercase letters, digits and hyphens`,
        ),
      );
    }
    if (
      !isDir(folder) ||
      !statSync(join(folder, `${topic}.md`), { throwIfNoEntry: false })?.isFile()
    ) {
      errors.push(err(folder, "topic", "no-document", `topic '${topic}' has no ${topic}.md`));
    }
    if (indexRead && !listed.includes(topic)) {
      errors.push(err(index, "index", "unlisted", `topic '${topic}' is not listed in the index`));
    }
  }
  for (const topic of listed.filter((t) => !folders.includes(t))) {
    errors.push(
      err(index, "index", "no-folder", `index lists '${topic}' but wiki/${topic}/ does not exist`),
    );
  }
  return result(errors);
}
