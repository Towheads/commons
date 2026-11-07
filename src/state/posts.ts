import { spawnSync } from "node:child_process";

export interface Post {
  /** The path in the repo, `board/<thread>/<file>.md`; the key of every mark. */
  path: string;
  thread: string;
  author: string;
  posted: string;
  mentions: string[];
  body: string;
}

export type PostsResult = { ok: true; posts: Post[] } | { ok: false; error: string };

function git(clone: string, args: string[]): { ok: boolean; out: string } {
  const r = spawnSync("git", args, { cwd: clone, encoding: "utf8", maxBuffer: 1 << 28 });
  return { ok: r.status === 0, out: r.status === 0 ? r.stdout : (r.stderr ?? "") };
}

const unquote = (v: string): string => v.replace(/^(["'])(.*)\1$/, "$2");

function parseValue(v: string): string | string[] {
  if (!v.startsWith("[")) return unquote(v);
  if (!v.endsWith("]")) throw new Error(`unreadable list: ${v}`);
  const inner = v.slice(1, -1).trim();
  return inner === "" ? [] : inner.split(",").map((s) => unquote(s.trim()));
}

/** The documented front matter: plain or quoted scalars, inline or dashed lists. */
function parseFrontMatter(lines: string[]): Record<string, string | string[]> {
  const fields: Record<string, string | string[]> = {};
  let open: string[] | undefined;
  for (const line of lines) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && open) {
      open.push(unquote((item[1] ?? "").trim()));
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) throw new Error(`unreadable line: ${line}`);
    const [, key = "", value = ""] = kv;
    open = undefined;
    if (value.trim() === "") fields[key] = open = [];
    else fields[key] = parseValue(value.trim());
  }
  return fields;
}

/** Reads one post file; throws a plain Error naming what is wrong with it. */
function parsePost(path: string, text: string): Post {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error("no front matter");
  const f = parseFrontMatter((m[1] ?? "").split(/\r?\n/).filter((l) => l.trim() !== ""));
  const { author, posted, mentions = [] } = f;
  if (typeof author !== "string" || author === "") throw new Error("no author");
  if (typeof posted !== "string" || Number.isNaN(Date.parse(posted))) throw new Error("no posted");
  if (!Array.isArray(mentions)) throw new Error("mentions is not a list");
  return { path, thread: path.split("/")[1] ?? "", author, posted, mentions, body: m[2] ?? "" };
}

/** The upstream's fetched tip, or HEAD when the branch has no upstream. */
export function tip(clone: string): string {
  const up = git(clone, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
  return up.ok ? up.out.trim() : "HEAD";
}

/** Every post at the fetched tip, earliest first (ties by path). An unreadable post is an error. */
export function readPosts(clone: string): PostsResult {
  const ref = tip(clone);
  const ls = git(clone, ["ls-tree", "-r", "--name-only", ref, "--", "board"]);
  if (!ls.ok) return { ok: false, error: `cannot list board at ${ref}: ${ls.out.trim()}` };
  const posts: Post[] = [];
  for (const path of ls.out.split("\n")) {
    const parts = path.split("/");
    if (parts.length !== 3 || !path.endsWith(".md") || parts[2] === "thread.md") continue;
    const show = git(clone, ["show", `${ref}:${path}`]);
    if (!show.ok) return { ok: false, error: `${path}: cannot be read: ${show.out.trim()}` };
    try {
      posts.push(parsePost(path, show.out));
    } catch (e) {
      return { ok: false, error: `${path}: ${(e as Error).message}` };
    }
  }
  posts.sort((a, b) => Date.parse(a.posted) - Date.parse(b.posted) || (a.path < b.path ? -1 : 1));
  return { ok: true, posts };
}
