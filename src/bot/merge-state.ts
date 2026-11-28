/** What the bot does with a pull request, given the merge state GitHub reports for it. */
export type MergeAction = { kind: "merge" } | { kind: "update" } | { kind: "hold"; reason: string };

/**
 * The one table of the bot's merge decision: GitHub's `mergeable_state`, and the action for it.
 * A state not in this table is held, so a value GitHub adds later is never merged unseen.
 */
export const MERGE_STATES = {
  clean: "merge",
  has_hooks: "merge",
  unstable: "merge",
  behind: "update",
  blocked: "hold",
  dirty: "hold",
  draft: "hold",
  unknown: "hold",
} as const satisfies Record<string, "merge" | "update" | "hold">;

/** The held states that clear without anyone acting: CI still running, or GitHub still computing. */
const WAITING_STATES: readonly string[] = ["blocked", "unknown"];

/** Whether a merge state is one the bot only waits out: a later pass merges it, no person acts. */
export function isWaitingState(state: unknown): boolean {
  return typeof state === "string" && WAITING_STATES.includes(state);
}

const HOLD_WHY: Record<string, string> = {
  blocked: "a required check or review is not met",
  dirty: "the branch conflicts with its base",
  draft: "the pull request is a draft",
  unknown: "GitHub has not computed the merge state",
};

/** The action for one `mergeable_state` value as GitHub sent it; any shape of it is decided. */
export function mergeAction(state: unknown): MergeAction {
  if (typeof state !== "string" || state === "")
    return { kind: "hold", reason: `merge state is ${describe(state)}` };
  if (!Object.hasOwn(MERGE_STATES, state))
    return { kind: "hold", reason: `merge state "${state}" is not one the bot merges` };
  const action = MERGE_STATES[state as keyof typeof MERGE_STATES];
  if (action === "merge") return { kind: "merge" };
  if (action === "update") return { kind: "update" };
  return { kind: "hold", reason: `merge state "${state}": ${HOLD_WHY[state] ?? "not mergeable"}` };
}

function describe(v: unknown): string {
  if (v === undefined || v === null) return "absent";
  if (v === "") return "empty";
  return `not a string (${typeof v})`;
}
