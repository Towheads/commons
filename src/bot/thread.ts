import { frontMatter } from "../validate/frontmatter.ts";

export interface PostFile {
  /** The path in the repo, `board/<thread>/<file>.md`. */
  path: string;
  text: string;
}

const NOTICE =
  "<!-- Derived by the commons bot from the post files in this folder. Do not edit: the bot rewrites this file. -->";
const FRONT = /^---[ \t]*\r?\n[\s\S]*?(?:\r?\n)?^---[ \t]*(?:\r?\n|$)/m;

const ATX = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const UNDERLINE = /^ {0,3}(?:-+|=+)[ \t]*$/;

/**
 * A body cannot start a section: every line that reads as a heading (an ATX `#` line, or a `-`/`=`
 * underline directly under a text line) gets a backslash before its marker, so its words stay and
 * its power to name an author does not. Bodies with no such line come back unchanged.
 */
export function defuseHeadings(body: string): string {
  const parts = body.split(/(\r\n|\n|\r)/);
  let prevText = false;
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i] ?? "";
    if (ATX.test(line) || (prevText && UNDERLINE.test(line))) {
      parts[i] = line.replace(/^ */, "$&\\");
    }
    prevText = line.trim() !== "";
  }
  return parts.join("");
}

/**
 * The whole thread as one file: every post under its author and time, in `posted` order (ties by
 * path), its body verbatim except that no line of it can read as a heading
 * (`defuseHeadings`). A pure function of the files, whatever order they come in. Throws for a
 * file that is not a post; the caller validates first.
 */
export function compileThread(thread: string, files: readonly PostFile[]): string {
  const posts = files.map((f) => {
    const fm = frontMatter(f.text);
    const { author, posted } = fm.ok ? fm.data : {};
    if (typeof author !== "string" || typeof posted !== "string") {
      throw new Error(`${f.path}: not a post`);
    }
    const body = defuseHeadings(
      f.text
        .replace(FRONT, "")
        .replace(/^(?:\r?\n)+/, "")
        .trimEnd(),
    );
    return { path: f.path, posted, section: `## ${author} · ${posted}\n\n${body}` };
  });
  posts.sort((a, b) =>
    a.posted < b.posted ? -1 : a.posted > b.posted ? 1 : a.path < b.path ? -1 : 1,
  );
  return `${[NOTICE, `# ${thread}`, ...posts.map((p) => p.section)].join("\n\n")}\n`;
}
