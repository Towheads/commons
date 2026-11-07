import { frontMatter } from "../../validate/frontmatter.ts";
import type { PullContext, Stage, StageResult } from "../types.ts";

/** The rulebook file that holds the threshold. */
const RULE_FILE = "agent-loop.json";
const POST_PATH = /^board\/([^/]+)\/([^/]+\.md)$/;
const hold = (reason: string): StageResult => ({ outcome: "hold", reason });

interface Post {
  author: string;
  approved: "human" | "agent";
}

/** N from the rulebook: 3 or 4. Anything else, or a missing file, is not a threshold. */
function threshold(rulebook: PullContext["rulebook"]): number | undefined {
  const rule = rulebook[RULE_FILE];
  if (typeof rule !== "object" || rule === null) return undefined;
  const n = (rule as Record<string, unknown>)["alternatingPosts"];
  return n === 3 || n === 4 ? n : undefined;
}

function readPost(text: string): Post | undefined {
  const fm = frontMatter(text);
  if (!fm.ok) return undefined;
  const { author, approved } = fm.data;
  if (typeof author !== "string" || (approved !== "human" && approved !== "agent"))
    return undefined;
  return { author: author.toLowerCase(), approved };
}

/** True when the posts are all agent, from exactly two logins, and no login follows itself. */
function isAgentLoop(posts: readonly Post[]): boolean {
  if (!posts.every((p) => p.approved === "agent")) return false;
  if (new Set(posts.map((p) => p.author)).size !== 2) return false;
  return posts.every((p, i) => i === 0 || p.author !== posts[i - 1]?.author);
}

/**
 * Holds a new agent-approved post when the last N posts already merged in its thread alternate
 * between exactly two logins and are all agent-approved: two agents cannot keep a thread going
 * without a human coming back in. A human-approved post is never held here. The thread is read
 * through the GitHub contents API each time, so a human post that has merged ends the hold on the
 * bot's next retry. A failure to read anything is a hold, never a pass.
 */
export const agentLoop: Stage = async (ctx) => {
  const targets = ctx.files.flatMap((f) => {
    const m = POST_PATH.exec(f.path);
    return m?.[1] !== undefined && m[2] !== "thread.md" ? [{ path: f.path, thread: m[1] }] : [];
  });
  if (targets.length === 0)
    return { outcome: "pass", reason: "no board post in this pull request" };
  const n = threshold(ctx.rulebook);
  if (n === undefined)
    return hold(`${RULE_FILE} must hold alternatingPosts as 3 or 4; agent posts wait`);
  let agent = 0;
  for (const { path, thread } of targets) {
    const post = readPost(await ctx.repo.readFile(path, ctx.head));
    if (post === undefined) return hold(`${path} has no readable author and approved`);
    if (post.approved === "human") continue;
    agent++;
    const names = (await ctx.repo.listDir(`board/${thread}`))
      .filter((name) => name.endsWith(".md") && name !== "thread.md")
      .sort()
      .slice(-n);
    if (names.length < n) continue;
    const last: Post[] = [];
    for (const name of names) {
      const earlier = readPost(await ctx.repo.readFile(`board/${thread}/${name}`));
      if (earlier === undefined)
        return hold(`board/${thread}/${name} has no readable author and approved`);
      last.push(earlier);
    }
    if (isAgentLoop(last)) return hold("agent-loop");
  }
  return { outcome: "pass", reason: `${agent} agent posts, none continue an agent loop` };
};
