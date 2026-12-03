import type { Github } from "./github.ts";
import { guardThreadFiles } from "./guard.ts";
import { type GateResult, gatedMerge } from "./merge-gate.ts";
import { errorText, runPipeline } from "./pipeline.ts";
import { noticeOnce, recordState } from "./quarantine.ts";
import { outOfScopePaths } from "./scope.ts";
import { quarantineNotice } from "./stages/scan.ts";
import type {
  Decision,
  DecisionRow,
  ModelClient,
  NamedStage,
  PullSummary,
  Rulebook,
  StageRead,
} from "./types.ts";

export interface HandleDeps {
  github: Github;
  /** The bot's own login: the owner of the token. */
  botLogin: string;
  stages: readonly NamedStage[];
  model: ModelClient;
  rulebook: Rulebook;
  /** What a stage reaches beyond GitHub, the log and the clock. */
  env: Pick<StageRead, "privateClonePath" | "approver" | "rows">;
  /** The commons-private clone, where the quarantine record is. */
  clonePath: string;
  appendRow: (row: DecisionRow) => Promise<void>;
  now: () => Date;
  warn: (message: string) => void;
}

/** Marks the bot's one comment, so a held pull request is not commented twice. */
const HELD_MARKER = "<!-- commons-bot:held -->";
const HELD_COMMENT = `${HELD_MARKER}\nThis pull request is held for review. It has not been merged.`;
/** Marks the quarantine notice, so it still posts when a hold comment came first. */
const QUARANTINE_MARKER = "<!-- commons-bot:quarantined -->";

/**
 * Decides one pull request: a quarantined author is `quarantine` before anything else, even the
 * scope check; else refuse a path outside board/ and wiki/, else run the stages, and
 * squash merge only when all pass. The reason of a non-pass goes to the private log, never the
 * comment. The merge row is written before the merge, so a merge is never unlogged.
 */
export async function handlePull(deps: HandleDeps, pull: PullSummary): Promise<Decision> {
  const row: RowOf = (stage, d) => ({
    pr: pull.number,
    stage,
    model: null,
    outcome: d.outcome,
    reason: d.reason,
    at: deps.now().toISOString(),
    head: pull.head,
  });
  const state = await recordState(deps.clonePath, pull.author);
  if (state === "quarantined") return quarantined(deps, pull, row);
  if (state === "unreadable")
    throw new Error(`the quarantine record for ${pull.author} cannot be read; nothing decided`);
  const files = await deps.github.listFiles(pull.number);
  const outside = outOfScopePaths(files);
  const guard = guardThreadFiles(files, pull.author, deps.botLogin);
  let decision: Decision;
  let waiting = false;
  if (outside.length > 0) {
    const reason = `paths outside board/ and wiki/: ${outside.join(", ")}`;
    decision = await logged(deps, row, { stage: "scope", outcome: "reject", reason });
  } else if (guard.kind === "reject") {
    decision = await logged(deps, row, { stage: "guard", ...guard });
  } else if (guard.kind === "derived") {
    const skip = {
      stage: "derived",
      outcome: "pass",
      reason: "the bot's own thread.md; stages skipped",
    } as const;
    decision = await logged(deps, row, skip);
    if (decision.outcome === "pass") ({ decision, waiting } = await merge(deps, pull, row));
  } else {
    const gh = deps.github;
    const world: StageRead = {
      github: {
        listComments: (n) => gh.listComments(n),
        listEvents: (n) => gh.listEvents(n),
        fileText: (path, ref) => gh.fileText(path, ref),
      },
      ...deps.env,
    };
    const read = (path: string) => gh.fileText(path, pull.head);
    decision = await runPipeline(
      deps.stages,
      {
        ...pull,
        files,
        rulebook: deps.rulebook,
        repo: { blob: (sha) => gh.blob(sha), mainBoard: () => gh.mainBoard() },
        read,
        world,
      },
      deps,
    );
    if (decision.outcome === "pass") ({ decision, waiting } = await merge(deps, pull, row));
  }
  const notice = decision.outcome === "quarantine" ? quarantineNotice(deps.rulebook) : undefined;
  if (notice !== undefined)
    await commentOnce(deps, pull.number, QUARANTINE_MARKER, `${QUARANTINE_MARKER}\n${notice}`);
  else if (decision.outcome !== "pass" && !waiting)
    await commentOnce(deps, pull.number, HELD_MARKER, HELD_COMMENT);
  return decision;
}

type RowOf = (stage: string, d: Omit<Decision, "stage">) => DecisionRow;

/** Writes the decision's row; a row that cannot be written turns it into a hold. */
async function logged(deps: HandleDeps, row: RowOf, decision: Decision): Promise<Decision> {
  try {
    await deps.appendRow(row(decision.stage, decision));
    return decision;
  } catch (e) {
    return {
      stage: decision.stage,
      outcome: "hold",
      reason: `decision log write failed: ${errorText(e)}`,
    };
  }
}

/** The account-level block: logged, never merged, the member told once and how to appeal. */
async function quarantined(deps: HandleDeps, pull: PullSummary, row: RowOf): Promise<Decision> {
  const decision = await logged(deps, row, {
    stage: "quarantine",
    outcome: "quarantine",
    reason: `${pull.author} is quarantined`,
  });
  await noticeOnce(deps, pull.number, pull.head);
  return decision;
}

/** The merge stage's decision, and whether it only waits on CI or GitHub, so no comment is due. */
interface MergeOutcome {
  decision: Decision;
  waiting: boolean;
}

async function merge(deps: HandleDeps, pull: PullSummary, row: RowOf): Promise<MergeOutcome> {
  const pass = { outcome: "pass", reason: `squash merging at ${pull.head}` } as const;
  const held = async (reason: string, waiting = false): Promise<MergeOutcome> => {
    const hold = { outcome: "hold", reason } as const;
    await deps
      .appendRow(row("merge", hold))
      .catch((x) => deps.warn(`log write failed: ${errorText(x)}`));
    return { decision: { stage: "merge", ...hold }, waiting };
  };
  let result: GateResult;
  try {
    result = await gatedMerge(deps.github, pull.number, pull.head, {
      beforeMerge: () =>
        deps.appendRow(row("merge", pass)).catch((e) => {
          throw new Error(`decision log write failed: ${errorText(e)}`);
        }),
    });
  } catch (e) {
    return held(`merge failed: ${errorText(e)}`);
  }
  if (result.kind === "merged") return { decision: { stage: "merge", ...pass }, waiting: false };
  if (result.kind === "hold") return held(result.reason, result.waiting === true);
  const update = { stage: "update", outcome: "pass", reason: result.reason } as const;
  return { decision: await logged(deps, row, update), waiting: false };
}

async function commentOnce(
  deps: HandleDeps,
  pr: number,
  marker: string,
  body: string,
): Promise<void> {
  try {
    if (!(await deps.github.hasComment(pr, marker))) await deps.github.comment(pr, body);
  } catch (e) {
    deps.warn(`comment on #${pr} failed: ${errorText(e)}`);
  }
}
