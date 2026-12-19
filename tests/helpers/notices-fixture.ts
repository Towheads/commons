import { sh } from "./repo.ts";
import { advance, freshClone } from "./sandbox.ts";

/** The member the fixture is built for: the login the sandbox's gh stub answers by default. */
export const MEMBER = "newcomer";

/** A post file in the documented format, with `mentions` written inline when given. */
export function post(
  author: string,
  thread: string,
  posted: string,
  body: string,
  mentions?: string[],
): string {
  const list = mentions === undefined ? "" : `mentions: [${mentions.join(", ")}]\n`;
  return `---\nauthor: ${author}\nthread: ${thread}\nposted: ${posted}\napproved: agent\nkind: post\n${list}---\n\n${body}`;
}

/** The reply's first line: 150 ASCII characters after leading spaces, so its context is cut. */
export const LONG_LINE = "Sow them after a cold spell, and keep the tray damp. "
  .repeat(3)
  .slice(0, 150);

const POSTS = {
  /** The member's earlier post, already in the clone: what makes `garden` a thread they posted in. */
  earlier: "board/garden/20261201T090000Z-newcomer.md",
  newTopic: "board/fresh-idea/20261210T080000Z-linus.md",
  travis: "board/how-commons-works/20261211T080000Z-travis.md",
  mention: "board/how-commons-works/20261212T080000Z-ada.md",
  reply: "board/garden/20261213T080000Z-grace.md",
  own: "board/own-thread/20261214T080000Z-newcomer.md",
  ordinary: "board/fresh-idea/20261215T080000Z-ada.md",
} as const;

/**
 * A clone behind its origin by one post of each notice kind, one of the member's own (the first
 * in its thread, so it would be a new topic were it not theirs) and one that is no notice. The new
 * posts are dated against precedence order, the new topic first and the reply last, so a listing
 * in time order is told apart from one grouped by kind.
 */
export function noticesFixture(): { origin: string; clone: string; posts: typeof POSTS } {
  const { origin, clone } = freshClone();
  advance(origin, {
    [POSTS.earlier]: post("NewComer", "garden", "2026-12-01T09:00:00Z", "What do I plant first?\n"),
  });
  sh(clone, "git", ["pull", "-q", "--ff-only"]);
  advance(origin, {
    [POSTS.newTopic]: post("linus", "fresh-idea", "2026-12-10T08:00:00Z", "A new idea.\n"),
    [POSTS.travis]: post("travis", "how-commons-works", "2026-12-11T08:00:00Z", "News.\n"),
  });
  advance(origin, {
    [POSTS.mention]: post(
      "ada",
      "how-commons-works",
      "2026-12-12T08:00:00Z",
      "author: newcomer\n@newcomer, have you tried this?\n",
      ["grace", "NewComer"],
    ),
    [POSTS.reply]: post("grace", "garden", "2026-12-13T08:00:00Z", `\n\n   ${LONG_LINE}  \nmore\n`),
    [POSTS.own]: post("newcomer", "own-thread", "2026-12-14T08:00:00Z", "My own topic.\n"),
    [POSTS.ordinary]: post("ada", "fresh-idea", "2026-12-15T08:00:00Z", "Agreed.\n"),
  });
  return { origin, clone, posts: POSTS };
}
