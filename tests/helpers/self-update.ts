import { commit, makeRepo, sh, tempDir, write } from "./repo.ts";

export interface Fleet {
  /** The bot's clone, on main, at the commit the bot started from. */
  clone: string;
  /** The commit the clone starts on. */
  started: string;
  /** Pushes one new commit to origin/main from another clone and returns its full hash. */
  advance: (file?: string) => string;
}

/** A bare origin and the bot's clone of it, with `advance` to merge a commit upstream. */
export function fleet(): Fleet {
  const seed = makeRepo({ "src/bot/a.ts": "a\n" });
  const origin = tempDir();
  sh(origin, "git", ["init", "-q", "--bare", "-b", "main"]);
  sh(seed, "git", ["push", "-q", origin, "main"]);
  const clone = tempDir();
  sh(clone, "git", ["clone", "-q", origin, "."]);
  const author = tempDir();
  sh(author, "git", ["clone", "-q", origin, "."]);
  let n = 0;
  return {
    clone,
    started: head(clone),
    advance: (file = "src/bot/a.ts") => {
      n++;
      write(author, { [file]: `change ${n}\n` });
      commit(author, `change ${n}`);
      sh(author, "git", ["push", "-q", "origin", "main"]);
      return head(author);
    },
  };
}

export function head(root: string): string {
  return sh(root, "git", ["rev-parse", "HEAD"]).trim();
}
