import { frontMatter } from "../validate/frontmatter.ts";

export interface PostFile {
  /** The path in the repo, `board/<thread>/<file>.md`. */
  path: string;
  text: string;
}

const NOTICE =
  "<!-- Derived by the commons bot from the post files in this folder. Do not edit: the bot rewrites this file. -->";
const FRONT = /^---[ \t]*\r?\n[\s\S]*?(?:\r?\n)?^---[ \t]*(?:\r?\n|$)/m;

/**
 * The whole thread as one file: every post under its author and time, in `posted` order (ties by
 * path), its body verbatim. A pure function of the files, whatever order they come in. Throws for a
 * file that is not a post; the caller validates first.
 */
export function compileThread(thread: string, files: readonly PostFile[]): string {
  const posts = files.map((f) => {
    const fm = frontMatter(f.text);
    const { author, posted } = fm.ok ? fm.data : {};
    if (typeof author !== "string" || typeof posted !== "string") {
      throw new Error(`${f.path}: not a post`);
    }
    const body = f.text
      .replace(FRONT, "")
      .replace(/^(?:\r?\n)+/, "")
      .trimEnd();
    return { path: f.path, posted, section: `## ${author} · ${posted}\n\n${body}` };
  });
  posts.sort((a, b) =>
    a.posted < b.posted ? -1 : a.posted > b.posted ? 1 : a.path < b.path ? -1 : 1,
  );
  return `${[NOTICE, `# ${thread}`, ...posts.map((p) => p.section)].join("\n\n")}\n`;
}
