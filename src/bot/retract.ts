import { gatedMerge } from "./merge-gate.ts";
import { errorText } from "./pipeline.ts";
import { type CommandDeps, commentKey, commentRow, noticeOnce, quarantine } from "./quarantine.ts";
import type { IssueComment, PullFile } from "./types.ts";

/** The one post file of a post pull request: board/<thread>/<name>.md, not the bot's thread.md. */
function postFile(files: readonly PullFile[]): string | undefined {
  const only = files.length === 1 ? files[0] : undefined;
  if (only === undefined || only.previous !== undefined) return undefined;
  return /^board\/[^/]+\/(?!thread\.md$)[^/]+\.md$/.test(only.path) ? only.path : undefined;
}

/** GitHub works out a new pull request's merge state lazily, so `unknown` is read again briefly. */
const UNKNOWN_READS = 3;
const UNKNOWN_PAUSE_MS = 1000;

/**
 * The owner's `retract` on a merged post pull request: quarantine its author, then open and squash
 * merge a revert of that one post file, once its merge state allows (a revert that is not mergeable is a failure, not updated). A pull request that is not a merged single post is an
 * error row and nothing else. A revert that fails keeps the quarantine, closes the half-open revert
 * and writes an error row; it is never reported as done.
 */
export async function retract(deps: CommandDeps, c: IssueComment): Promise<void> {
  const fail = (reason: string) =>
    deps.appendRow(commentRow(deps, c, "retract", "hold", `error: ${reason}`));
  const pull = await deps.github.getPull(c.pr);
  const path = postFile(await deps.github.listFiles(c.pr));
  if (!pull.merged || path === undefined) {
    await fail(`#${c.pr} is not a merged pull request of one post file; nothing retracted`);
    return;
  }
  await deps.appendRow(
    commentRow(deps, c, "retract", "quarantine", `retracting ${path}; quarantining ${pull.author}`),
  );
  await quarantine(deps.clonePath, pull.author, { pr: c.pr, at: deps.now().toISOString() });
  const branch = `retract/pr-${c.pr}-c${c.id}`;
  let created = false;
  let opened: number | undefined;
  try {
    await deps.github.createBranch(branch, await deps.github.branchHead(pull.base));
    created = true;
    await deps.github.deleteFile(path, branch, `Retract ${path} (pull request #${c.pr})`);
    const revert = await deps.github.openPull({
      title: `Retract ${path}`,
      head: branch,
      base: pull.base,
      body: `Reverts the post of #${c.pr} on the owner's word.`,
    });
    opened = revert.number;
    const gate = await gatedMerge(deps.github, revert.number, revert.head, {
      update: false,
      unknownReads: UNKNOWN_READS,
      pause: () => new Promise((resolve) => setTimeout(resolve, UNKNOWN_PAUSE_MS)),
    });
    if (gate.kind !== "merged") throw new Error(`the revert was not merged: ${gate.reason}`);
    await deps.appendRow(
      commentRow(deps, c, "retract", "pass", `reverted ${path} in #${revert.number}`),
    );
  } catch (e) {
    await fail(`revert of ${path} failed: ${errorText(e)}; ${pull.author} stays quarantined`);
    if (opened !== undefined) await deps.github.closePull(opened).catch(() => undefined);
  }
  if (created) await deps.github.deleteBranch(branch).catch(() => undefined);
  await noticeOnce(deps, c.pr, commentKey(c));
}
