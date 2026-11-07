import type {
  ChatMessage,
  Decision,
  DecisionRow,
  ModelClient,
  NamedStage,
  Outcome,
  PullContext,
  StageResult,
} from "./types.ts";

export interface PipelineDeps {
  model: ModelClient;
  appendRow: (row: DecisionRow) => Promise<void>;
  now: () => Date;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const OUTCOMES: readonly unknown[] = ["pass", "hold", "quarantine", "reject"];

/** A client for one stage that remembers whether it was called and whether a call failed. */
function track(inner: ModelClient) {
  const seen = { used: false, failure: undefined as string | undefined };
  const client: ModelClient = {
    name: inner.name,
    async chat(messages: ChatMessage[]) {
      seen.used = true;
      try {
        return await inner.chat(messages);
      } catch (e) {
        seen.failure = errorText(e);
        throw e;
      }
    },
  };
  return { client, seen };
}

function valid(r: unknown): r is StageResult {
  if (typeof r !== "object" || r === null) return false;
  const o = r as Record<string, unknown>;
  return OUTCOMES.includes(o["outcome"]) && typeof o["reason"] === "string";
}

/**
 * Runs the stages in order and stops at the first that does not pass; a failure is never a pass.
 * A stage that throws, returns something that is not a result, or passes after a failed model call
 * is a hold with the error as its reason. Each stage reached gets a log row, and a row that cannot
 * be written holds the pull request.
 */
export async function runPipeline(
  stages: readonly NamedStage[],
  pull: Omit<PullContext, "model">,
  deps: PipelineDeps,
): Promise<Decision> {
  if (stages.length === 0)
    return { stage: "pipeline", outcome: "hold", reason: "no stages configured" };
  for (const { name, run } of stages) {
    const { client, seen } = track(deps.model);
    let result: StageResult;
    try {
      const got: unknown = await run({ ...pull, model: client });
      result = valid(got)
        ? got
        : { outcome: "hold", reason: "stage returned something that is not a result" };
    } catch (e) {
      result = { outcome: "hold", reason: `stage failed: ${errorText(e)}` };
    }
    if (result.outcome === "pass" && seen.failure !== undefined) {
      result = { outcome: "hold", reason: `model call failed: ${seen.failure}` };
    }
    const outcome: Outcome = result.outcome;
    const row: DecisionRow = {
      pr: pull.number,
      stage: name,
      model: seen.used ? deps.model.name : null,
      outcome,
      reason: result.reason,
      at: deps.now().toISOString(),
      head: pull.head,
    };
    try {
      await deps.appendRow(row);
    } catch (e) {
      return { stage: name, outcome: "hold", reason: `decision log write failed: ${errorText(e)}` };
    }
    if (outcome !== "pass") return { stage: name, outcome, reason: result.reason };
  }
  return { stage: "pipeline", outcome: "pass", reason: `all ${stages.length} stages passed` };
}
