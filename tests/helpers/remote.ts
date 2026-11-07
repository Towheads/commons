import { join } from "node:path";
import { commit, makeRepo, sh, tempDir, write } from "./repo.ts";

export interface Remote {
  bare: string;
  /** A clone of the bare remote, tracking origin/main. */
  clone: string;
  /** Commits `files` to the remote's main, the way a merge would. The clone does not see them yet. */
  publish(files: Record<string, string>): void;
}

interface PostSpec {
  author: string;
  thread: string;
  posted: string;
  mentions?: string[];
  body?: string;
}

/** A post file `{ [path]: text }` in the documented format. */
export function post(p: PostSpec): Record<string, string> {
  const compact = p.posted.replace(/[-:]/g, "");
  const path = `board/${p.thread}/${compact}-${p.author.toLowerCase()}.md`;
  const mentions = `[${(p.mentions ?? []).join(", ")}]`;
  const head = `author: ${p.author}\nthread: ${p.thread}\nposted: ${p.posted}\napproved: human\n`;
  return { [path]: `---\n${head}mentions: ${mentions}\n---\n${p.body ?? "Hello.\n"}` };
}

/** A local bare repository as the remote, a working repo that pushes to it, and a clone. */
export function makeRemote(files: Record<string, string> = {}): Remote {
  const work = makeRepo(files);
  const bare = join(tempDir(), "remote.git");
  sh(work, "git", ["clone", "-q", "--bare", work, bare]);
  sh(work, "git", ["remote", "add", "origin", bare]);
  const clone = join(tempDir(), "clone");
  sh(work, "git", ["clone", "-q", bare, clone]);
  return {
    bare,
    clone,
    publish(more) {
      write(work, more);
      commit(work, "merge");
      sh(work, "git", ["push", "-q", "origin", "main"]);
    },
  };
}
