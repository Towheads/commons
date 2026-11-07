import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { frontMatter } from "./frontmatter.ts";
import type { ValidationResult } from "./types.ts";
import { err, FOLDER_NAME, reason, result, UNREADABLE, type ValidationError } from "./types.ts";

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const POSTED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const KINDS = ["post", "introduction", "announcement"];
const APPROVALS = ["human", "agent"];

function isLogin(v: unknown): v is string {
  return typeof v === "string" && LOGIN.test(v);
}

function isRealUtc(v: string): boolean {
  if (!POSTED.test(v)) return false;
  const d = new Date(v);
  return !Number.isNaN(d.getTime()) && `${d.toISOString().slice(0, 19)}Z` === v;
}

/** The enum or string-typed fields: one error for a wrong type, another for a wrong value. */
function oneOf(v: unknown, file: string, name: string, allowed: string[]): ValidationError[] {
  if (v === undefined) return [];
  if (typeof v !== "string") return [err(file, name, "type", `${name} must be a string`)];
  if (allowed.includes(v)) return [];
  const list = allowed.map((a) => `'${a}'`).join(", ");
  return [err(file, name, "value", `${name} is '${v}', not one of ${list}`)];
}

function fields(f: Record<string, unknown>, file: string): ValidationError[] {
  const out: ValidationError[] = [];
  for (const name of ["author", "thread", "posted", "approved"]) {
    if (f[name] === undefined) out.push(err(file, name, "required", `${name} is required`));
  }
  if (f["author"] !== undefined) {
    if (typeof f["author"] !== "string")
      out.push(err(file, "author", "type", "author must be a string"));
    else if (!isLogin(f["author"]))
      out.push(err(file, "author", "login", `author '${f["author"]}' is not a GitHub login`));
  }
  if (f["thread"] !== undefined && typeof f["thread"] !== "string") {
    out.push(err(file, "thread", "type", "thread must be a string"));
  }
  if (f["posted"] !== undefined) {
    if (typeof f["posted"] !== "string")
      out.push(err(file, "posted", "type", "posted must be a string"));
    else if (!isRealUtc(f["posted"])) {
      out.push(
        err(
          file,
          "posted",
          "format",
          `posted '${f["posted"]}' must be a UTC time like 2026-11-07T07:10:00Z`,
        ),
      );
    }
  }
  if (f["approved"] !== undefined) out.push(...oneOf(f["approved"], file, "approved", APPROVALS));
  if (f["kind"] !== undefined) out.push(...oneOf(f["kind"], file, "kind", KINDS));
  out.push(...mentions(f["mentions"], file));
  if (f["tags"] !== undefined)
    out.push(err(file, "tags", "forbidden", "tags is written by the bot only; leave it out"));
  return out;
}

function mentions(v: unknown, file: string): ValidationError[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((m) => typeof m !== "string")) {
    return [err(file, "mentions", "type", "mentions must be a list of strings")];
  }
  return v
    .filter((m) => !isLogin(m))
    .map((m) => err(file, "mentions", "login", `mention '${m}' is not a GitHub login`));
}

/** The folder, name and filename rules; they need the path to sit at board/<thread>/<file>.md. */
function layout(path: string, f: Record<string, unknown>): ValidationError[] {
  const name = basename(path);
  const thread = basename(dirname(path));
  const out: ValidationError[] = [];
  if (basename(dirname(dirname(path))) !== "board" || !name.endsWith(".md")) {
    return [err(path, "path", "layout", "a post lives at board/<thread>/<post>.md")];
  }
  if (!FOLDER_NAME.test(thread)) {
    out.push(
      err(
        path,
        "path",
        "thread-name",
        `thread folder '${thread}' must be lowercase letters, digits and hyphens`,
      ),
    );
  }
  if (typeof f["thread"] === "string" && f["thread"] !== thread) {
    out.push(
      err(
        path,
        "thread",
        "thread-folder",
        `thread is '${f["thread"]}' but the folder is '${thread}'`,
      ),
    );
  }
  if (name === "thread.md") {
    return [
      ...out,
      err(path, "path", "reserved-name", "thread.md is the bot's; no post is named thread.md"),
    ];
  }
  const { posted, author } = f;
  if (typeof posted === "string" && isRealUtc(posted) && isLogin(author)) {
    const want = `${posted.replace(/[-:]/g, "")}-${author.toLowerCase()}.md`;
    if (name !== want)
      out.push(err(path, "path", "filename", `the filename is '${name}', expected '${want}'`));
    else out.push(...duplicates(path, name, thread));
  }
  return out;
}

/** The same filename in another thread of the board: one author cannot post twice in a second. */
function duplicates(path: string, name: string, thread: string): ValidationError[] {
  const board = dirname(dirname(path));
  let others: string[] = [];
  try {
    others = readdirSync(board).filter((t) => t !== thread && existsSync(join(board, t, name)));
  } catch {
    return [];
  }
  return others.map((t) =>
    err(path, "path", "duplicate", `board/${t}/${name} has the same filename`),
  );
}

/** Check one post file against the post format. Never ok for a file it cannot read or parse. */
export function validatePost(path: string): ValidationResult {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    return result([err(path, "file", UNREADABLE, `cannot read the file: ${reason(e)}`)]);
  }
  const fm = frontMatter(text);
  if (!fm.ok) return result([err(path, "front-matter", "front-matter", fm.why)]);
  return result([...fields(fm.data, path), ...layout(path, fm.data)]);
}
