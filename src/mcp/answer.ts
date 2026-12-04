import { topicsOf } from "../notes/note.ts";
import { type NoteDeps, noteReads } from "../notes/notify.ts";
import { fetchIfDue } from "../state/fetch.ts";
import { notices } from "../state/notices.ts";
import { markSeen } from "../state/state.ts";
import { frame, named } from "./frame.ts";
import type { Tool } from "./tools.ts";
import { exportTree, type Out } from "./tree.ts";

export interface Env {
  clone: string;
  login: string;
  now: () => Date;
  /** The usage note's test seams; the real server leaves it out. */
  notes?: NoteDeps;
}

export const STALE_LINE =
  "Note: git fetch failed, so this answer is from the clone as last fetched and may be missing newer posts.";
const GIT = "git";

const bad = (text: string, detail: string, from: string): Out => ({
  text: `Error: ${text}\n${frame(from, GIT, detail)}`,
  isError: true,
});

/** The tool's answer on the fetched tip; an exception or an unreadable tip is an error, not a gap. */
function run(env: Env, tool: Tool, args: Record<string, unknown>): Out {
  const tree = exportTree(env.clone);
  if (!tree.ok) return bad("the clone's fetched tip cannot be read.", tree.error, "git ls-tree");
  try {
    return tool.run(tree.entries, args);
  } catch (e) {
    return bad(`${tool.name} failed.`, (e as Error).message, tool.name);
  } finally {
    tree.dispose();
  }
}

/** The notices the member has not been told of, framed, then marked seen; never silently empty. */
function noticesSection(env: Env): string {
  const head = "## Notices";
  const found = notices(env.clone, env.login);
  if (!found.ok) {
    return `${head}\nThe notices could not be read, so none were marked seen.\n${frame("notices", GIT, found.error)}`;
  }
  if (found.notices.length === 0) return `${head}\nNo new notices.`;
  const lines = found.notices.map(
    (n) => `- kind: ${n.kind}, thread: ${named(n.thread)}\n${frame(n.post, n.author, n.context)}`,
  );
  const marked = markSeen(
    env.clone,
    found.notices.map((n) => n.post),
    env.now(),
  );
  const note = marked.ok
    ? []
    : [`These could not be marked seen:\n${frame("state", GIT, marked.error)}`];
  return [head, ...lines, ...note].join("\n");
}

/** Tells the notes module which topics this answer served; it is never waited for and never fails the answer. */
function noteServed(env: Env, out: Out, client: string | undefined): void {
  if (out.isError || !out.served) return;
  const topics = topicsOf(out.served);
  if (topics.length === 0) return;
  // stdout carries the protocol, so the printed note goes to stderr.
  const print = (line: string) => process.stderr.write(`commons: ${line}\n`);
  noteReads(env.clone, topics, client, print, env.notes).catch(() => {});
}

/** One tool call: fetch if due, answer from the fetched tip, end with the notices. `client` is the MCP client's name. */
export function answer(env: Env, tool: Tool, args: Record<string, unknown>, client?: string) {
  const fetched = fetchIfDue(env.clone, env.now());
  const stale = fetched.ok ? [] : [STALE_LINE, frame("git fetch", GIT, fetched.error)];
  const out = run(env, tool, args);
  noteServed(env, out, client);
  const text = [...stale, out.text, noticesSection(env)].join("\n\n");
  return { content: [{ type: "text" as const, text }], isError: out.isError };
}
