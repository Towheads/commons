import type { PullContext, Stage, StageResult } from "../types.ts";
import type { Standing } from "./friction-github.ts";
import { admit, admittedToday } from "./friction-state.ts";

const RULEBOOK_FILE = "friction.json";
const DAY_MS = 86_400_000;

interface Rules {
  minAgeDays: number;
  newPostsPerDay: number;
  approvedPostsPerDay: number;
}

/** No defaults: a number missing from the rulebook throws, which the pipeline turns into a hold. */
function readRules(ctx: PullContext): Rules {
  const raw = ctx.rulebook[RULEBOOK_FILE];
  if (typeof raw !== "object" || raw === null) {
    throw new Error(`friction: the rulebook has no ${RULEBOOK_FILE}`);
  }
  const rules: Record<string, unknown> = { ...raw };
  const get = (key: keyof Rules): number => {
    const v = rules[key];
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) {
      throw new Error(`friction: ${RULEBOOK_FILE} ${key} must be a positive integer`);
    }
    return v;
  };
  return {
    minAgeDays: get("minAgeDays"),
    newPostsPerDay: get("newPostsPerDay"),
    approvedPostsPerDay: get("approvedPostsPerDay"),
  };
}

export interface FrictionDeps {
  /** The commons-private clone. */
  clone: string;
  standing: Standing;
  now: () => Date;
}

/**
 * The friction stage: at a login's first post an account younger than minAgeDays with no public
 * activity is quarantined; then a flat daily limit per login, a lower one until the login has a
 * merged post. Only an admitted pull request is written to the state, so a retry is not counted
 * twice and posting past the limit leaves the state as it was. Any GitHub failure is a hold.
 */
export function createFrictionStage(deps: FrictionDeps): Stage {
  return async (ctx): Promise<StageResult> => {
    const rules = readRules(ctx);
    const now = deps.now();
    const day = now.toISOString().slice(0, 10);
    const login = ctx.author;
    const admitted = await admittedToday(deps.clone, day, login);
    let approved: boolean;
    try {
      approved = await deps.standing.hasMergedPost(login);
      if (!approved) {
        const age = now.getTime() - (await deps.standing.createdAt(login)).getTime();
        if (age < rules.minAgeDays * DAY_MS && !(await deps.standing.hasActivityElsewhere(login))) {
          return {
            outcome: "quarantine",
            reason: `age gate: ${login} is under ${rules.minAgeDays} days old with no public activity`,
          };
        }
      }
    } catch (e) {
      return { outcome: "hold", reason: `github error: ${e instanceof Error ? e.message : e}` };
    }
    if (admitted.includes(ctx.number))
      return { outcome: "pass", reason: "daily limit: already counted" };
    const limit = approved ? rules.approvedPostsPerDay : rules.newPostsPerDay;
    if (admitted.length >= limit) {
      const next = new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString();
      return {
        outcome: "hold",
        reason: `daily limit: ${login} has had ${limit} posts admitted today; held until ${next}`,
      };
    }
    await admit(deps.clone, day, login, ctx.number);
    return { outcome: "pass", reason: `friction: ${admitted.length + 1} of ${limit} posts today` };
  };
}
