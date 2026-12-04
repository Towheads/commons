import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { tip } from "../state/posts.ts";
import { frontMatter } from "../validate/frontmatter.ts";
import { validatePost } from "../validate/index.ts";
import { frame, UNATTRIBUTED } from "./frame.ts";

type Kind = "post" | "wiki" | "thread";

/** One Markdown file at the fetched tip, exported to `file` so the validator can read it. */
export interface Entry {
  path: string;
  kind: Kind;
  file: string;
  text: string;
  /** Why the file cannot be read as text (a symlink, a submodule); null when it can. */
  bad: string | null;
}

export type TreeResult =
  | { ok: true; entries: Entry[]; dispose: () => void }
  | { ok: false; error: string };

/** A tool's output: the text, whether it is an error, and which files it served. */
export interface Out {
  text: string;
  isError: boolean;
  /** The paths of the files this answer put in front of the AI; absent for an error. */
  served?: string[];
}

function classify(path: string): Kind | undefined {
  const parts = path.split("/");
  if (parts[0] === "wiki") return path.endsWith(".md") ? "wiki" : undefined;
  if (parts[0] !== "board" || parts.length !== 3 || !path.endsWith(".md")) return undefined;
  return parts[2] === "thread.md" ? "thread" : "post";
}

function blobs(
  clone: string,
  shas: string[],
): { ok: true; texts: string[] } | { ok: false; error: string } {
  if (shas.length === 0) return { ok: true, texts: [] };
  const r = spawnSync("git", ["cat-file", "--batch"], {
    cwd: clone,
    input: `${shas.join("\n")}\n`,
    maxBuffer: 1 << 28,
  });
  if (r.status !== 0) return { ok: false, error: String(r.stderr || r.error?.message).trim() };
  const texts: string[] = [];
  let at = 0;
  for (const sha of shas) {
    const nl = r.stdout.indexOf(10, at);
    const [, type, size] = r.stdout.toString("utf8", at, Math.max(nl, at)).split(" ");
    if (nl < 0 || type !== "blob") return { ok: false, error: `${sha}: not a readable blob` };
    texts.push(r.stdout.toString("utf8", nl + 1, nl + 1 + Number(size)));
    at = nl + 1 + Number(size) + 1;
  }
  return { ok: true, texts };
}

/**
 * The board's and the wiki's Markdown files at the clone's fetched tip, not its checkout. A tip
 * with no board or no wiki gives no entries for it; a tip that cannot be listed is an error.
 */
export function exportTree(clone: string): TreeResult {
  const ref = tip(clone);
  const ls = spawnSync("git", ["ls-tree", "-r", "-z", ref, "--", "board", "wiki"], {
    cwd: clone,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  if (ls.status !== 0) return { ok: false, error: `cannot list ${ref}: ${ls.stderr.trim()}` };
  const found: { path: string; kind: Kind; mode: string; type: string; sha: string }[] = [];
  for (const rec of ls.stdout.split("\0")) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(rec);
    const kind = m ? classify(m[4] ?? "") : undefined;
    if (m && kind)
      found.push({ path: m[4] ?? "", kind, mode: m[1] ?? "", type: m[2] ?? "", sha: m[3] ?? "" });
  }
  const plain = found.filter((f) => f.type === "blob" && f.mode !== "120000");
  const read = blobs(
    clone,
    plain.map((f) => f.sha),
  );
  if (!read.ok) return { ok: false, error: `cannot read ${ref}: ${read.error}` };
  const dir = mkdtempSync(join(tmpdir(), "commons-mcp-"));
  const dispose = () => rmSync(dir, { recursive: true, force: true });
  try {
    const entries = found.map((f): Entry => {
      const file = join(dir, f.path);
      const i = plain.indexOf(f);
      if (i < 0) {
        const bad = f.type === "commit" ? "is a submodule, not a file" : "is a symlink, not a file";
        return { path: f.path, kind: f.kind, file, text: "", bad };
      }
      const text = read.texts[i] ?? "";
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      return { path: f.path, kind: f.kind, file, text, bad: null };
    });
    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { ok: true, entries, dispose };
  } catch (e) {
    dispose();
    return { ok: false, error: `cannot export ${ref}: ${(e as Error).message}` };
  }
}

export interface ValidPost {
  entry: Entry;
  author: string;
  posted: string;
  kind: string;
}

export type PostsOrError = { ok: true; posts: ValidPost[] } | { ok: false; out: Out };

/** What is wrong with one entry: it cannot be read as text, or its post fails `validatePost`. */
function problems(entry: Entry): string[] {
  if (entry.bad !== null) return [entry.bad];
  if (entry.kind !== "post") return [];
  const v = validatePost(entry.file);
  const fm = frontMatter(entry.text);
  const out = v.ok ? [] : v.errors.map((e) => `${e.field}: ${e.rule}: ${e.message}`);
  return out.length === 0 && !fm.ok ? [fm.why] : out;
}

/**
 * Every post among `entries` through `validatePost`, and every entry readable as text; if any
 * fails, an error naming each such file and no posts.
 */
export function validPosts(entries: Entry[]): PostsOrError {
  const posts: ValidPost[] = [];
  const failed: string[] = [];
  for (const entry of entries) {
    const found = problems(entry);
    if (found.length > 0) failed.push(frame(entry.path, UNATTRIBUTED, found.join("\n")));
    const fm = frontMatter(entry.text);
    if (entry.kind !== "post" || found.length > 0 || !fm.ok) continue;
    const { author, posted, kind } = fm.data;
    posts.push({
      entry,
      author: String(author),
      posted: String(posted),
      kind: String(kind ?? "post"),
    });
  }
  if (failed.length === 0) return { ok: true, posts };
  const head = `Error: ${failed.length} file(s) fail the post validator, so no content is returned. Each is named below, with what is wrong.`;
  return { ok: false, out: { text: [head, ...failed].join("\n\n"), isError: true } };
}
