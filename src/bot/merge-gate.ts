import type { Github } from "./github.ts";
import { isWaitingState, mergeAction } from "./merge-state.ts";
import { errorText } from "./pipeline.ts";

/** What the gate did: merged the pull request, updated its branch, or held it. */
export type GateResult =
  | { kind: "merged" }
  | { kind: "updated"; reason: string }
  | { kind: "hold"; reason: string; waiting?: true };

export interface GateOptions {
  /** Runs once the state allows the merge, just before the merge call; a throw there holds, unmerged. */
  beforeMerge?: () => Promise<void>;
  /** How many times an `unknown` state is read again before the table is applied; default 0. */
  unknownReads?: number;
  /** Whether a branch that is behind is updated; false holds it, for a branch about to be discarded. Default true. */
  update?: boolean;
  /** The pause between those reads. */
  pause?: () => Promise<void>;
}

/**
 * The only way the bot merges a pull request: reads its merge state, asks the table, then merges,
 * updates the branch at the head the caller decided, or holds with a reason that names the state.
 * A hold for a state that clears on its own (see `isWaitingState`) carries `waiting: true`.
 * A merge call that GitHub refuses throws; the caller reports it.
 */
export async function gatedMerge(
  github: Github,
  pr: number,
  head: string,
  options: GateOptions = {},
): Promise<GateResult> {
  let state = await github.mergeState(pr);
  for (let i = 0; state === "unknown" && i < (options.unknownReads ?? 0); i++) {
    await options.pause?.();
    state = await github.mergeState(pr);
  }
  const action = mergeAction(state);
  if (action.kind === "hold")
    return isWaitingState(state) ? { ...action, waiting: true } : action;
  if (action.kind === "update" && options.update === false)
    return { kind: "hold", reason: 'merge state "behind": the branch is behind its base' };
  if (action.kind === "update") {
    try {
      await github.updateBranch(pr, head);
    } catch (e) {
      return { kind: "hold", reason: `update of the branch refused: ${errorText(e)}` };
    }
    return { kind: "updated", reason: `branch of #${pr} is behind its base; updated at ${head}` };
  }
  try {
    await options.beforeMerge?.();
  } catch (e) {
    return { kind: "hold", reason: errorText(e) };
  }
  await github.squashMerge(pr, head);
  return { kind: "merged" };
}
