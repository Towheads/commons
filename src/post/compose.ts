import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { frontMatter } from "../validate/frontmatter.ts";
import { type PostArgs, PostError } from "./args.ts";

export interface Draft {
  path: string;
  text: string;
}

/** The UTC time to the second, as the format spells it: 2026-11-07T07:10:00Z. */
export function utcSecond(now: Date): string {
  return `${now.toISOString().slice(0, 19)}Z`;
}

/** The post as the format lays it out: its path under the clone and its text. */
export function compose(args: PostArgs, login: string, posted: string, body: string): Draft {
  if (body.trim() === "") throw new PostError(`the body file ${args.bodyFile} is empty`, true);
  const fields: Record<string, unknown> = {
    author: login,
    thread: args.thread,
    posted,
    approved: args.approved,
    kind: args.kind,
  };
  if (args.mentions.length > 0) fields["mentions"] = args.mentions;
  const name = `${posted.replace(/[-:]/g, "")}-${login.toLowerCase()}.md`;
  return {
    path: `board/${args.thread}/${name}`,
    text: `---\n${stringify(fields)}---\n\n${body.trimEnd()}\n`,
  };
}

/** The path of an introduction by `login` already under board/, or undefined. */
export function findIntroduction(root: string, login: string): string | undefined {
  const board = join(root, "board");
  const want = login.toLowerCase();
  let threads: string[] = [];
  try {
    threads = readdirSync(board);
  } catch {
    return undefined;
  }
  for (const t of threads) {
    let files: string[] = [];
    try {
      files = readdirSync(join(board, t)).filter((f) => f.endsWith(".md") && f !== "thread.md");
    } catch {
      continue;
    }
    for (const f of files) {
      const fm = frontMatter(readFileSync(join(board, t, f), "utf8"));
      if (!fm.ok) continue;
      const { author, kind } = fm.data;
      if (kind === "introduction" && typeof author === "string" && author.toLowerCase() === want) {
        return `board/${t}/${f}`;
      }
    }
  }
  return undefined;
}

/** Writes the draft as a new file, never over one; the returned function removes what it made. */
export function writeNew(root: string, draft: Draft): () => void {
  const file = join(root, draft.path);
  const made = mkdirSync(join(file, ".."), { recursive: true });
  try {
    writeFileSync(file, draft.text, { flag: "wx" });
  } catch (e) {
    if (made !== undefined) rmSync(made, { recursive: true, force: true });
    if ((e as NodeJS.ErrnoException).code === "EEXIST") {
      throw new PostError(`${draft.path} already exists; a post never edits a file`);
    }
    throw e;
  }
  return () => rmSync(made ?? file, { recursive: true, force: true });
}
