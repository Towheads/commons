import { cut } from "../cut.ts";
import { type Post, readPosts } from "./posts.ts";
import { readState } from "./state.ts";

/** Travis's GitHub login, compared without regard to case. */
export const TRAVIS_LOGIN = "travis";

type NoticeKind = "reply" | "mention" | "travis" | "new-topic";

export interface Notice {
  post: string;
  thread: string;
  author: string;
  kind: NoticeKind;
  context: string;
  /** When the AI was told; null unless `includeSeen` listed a post that was already told. */
  seen: string | null;
  /** When the member read it, if before the AI saw it. */
  read: string | null;
}

export interface NoticeOptions {
  /** List posts the AI was already told about too, with their `seen` mark. Default false. */
  includeSeen?: boolean;
}

export type NoticesResult = { ok: true; notices: Notice[] } | { ok: false; error: string };

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const CONTEXT_LENGTH = 120;

function context(body: string): string {
  const line = body.split("\n").find((l) => l.trim() !== "") ?? "";
  return cut(line.trim(), CONTEXT_LENGTH);
}

/**
 * The kind of `post` for `login`, by precedence reply, mention, travis, new-topic; undefined when
 * none applies. `before` is the thread's posts ahead of it.
 */
function kindOf(post: Post, before: Post[], login: string): NoticeKind | undefined {
  if (before.some((p) => same(p.author, login))) return "reply";
  if (post.mentions.some((m) => same(m, login))) return "mention";
  if (same(post.author, TRAVIS_LOGIN)) return "travis";
  if (before.length === 0) return "new-topic";
  return undefined;
}

/**
 * One notice per merged post that matters to `login`, not yet seen unless `includeSeen`. The
 * member's own posts are not listed.
 */
export function notices(clone: string, login: string, options: NoticeOptions = {}): NoticesResult {
  const loaded = readState(clone);
  if (!loaded.ok) return loaded;
  const { seen, read } = loaded.state;
  const all = readPosts(clone);
  if (!all.ok) return all;
  const byThread = new Map<string, Post[]>();
  const out: Notice[] = [];
  for (const post of all.posts) {
    const before = byThread.get(post.thread) ?? [];
    byThread.set(post.thread, [...before, post]);
    if (same(post.author, login)) continue;
    if (seen[post.path] !== undefined && !options.includeSeen) continue;
    const kind = kindOf(post, before, login);
    if (kind === undefined) continue;
    const { path, thread, author, body } = post;
    out.push({
      post: path,
      thread,
      author,
      kind,
      context: context(body),
      seen: seen[path] ?? null,
      read: read[path] ?? null,
    });
  }
  return { ok: true, notices: out };
}
