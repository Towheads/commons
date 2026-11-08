import { readApproved } from "./approved.ts";
import { askModel, byPosted, loadPost, type Ranked } from "./rank.ts";
import type { DecisionRow, PullSummary, World } from "./types.ts";

export const FIRST_POST = "first-post";
/** At most this many held first posts are shown in a UTC day. */
export const DAILY_CAP = 10;
/** At most this many posts go to the model in one ranking. */
const RANK_LIMIT = 40;
const LABEL = "first-post-today";

/** The reason of a hold row with `first-post`: when the bot first held this head commit, in ms. */
export function heldSince(
  rows: readonly DecisionRow[],
  pr: number,
  head: string,
): number | undefined {
  const at = rows
    .filter((r) => r.pr === pr && r.head === head && r.stage === "hold" && r.outcome === "hold")
    .filter((r) => r.reason === FIRST_POST)
    .map((r) => Date.parse(r.at));
  return at.length === 0 ? undefined : Math.min(...at);
}

/** One queue row's reason, as JSON: where a held post stands. `pos` is its place in the order. */
interface Mark {
  state: "shown" | "waiting" | "expired";
  day: string;
  pos: number;
  rank?: number;
  why?: string;
  duplicateOf?: number;
  /** False when the model could not rank the batch and it was ordered by `posted`. */
  byModel?: boolean;
}
const STATES = ["shown", "waiting", "expired"];

export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

/** The latest queue mark of each pull request, from the log. */
function marks(rows: readonly DecisionRow[]): Map<number, Mark> {
  const out = new Map<number, Mark>();
  for (const r of rows) {
    if (r.stage !== "queue") continue;
    try {
      const m = JSON.parse(r.reason) as Mark;
      if (STATES.includes(m.state) && typeof m.day === "string" && typeof m.pos === "number")
        out.set(r.pr, m);
    } catch {}
  }
  return out;
}

/** The pull requests shown in the queue on `day`. */
export function shownOn(rows: readonly DecisionRow[], day: string): Set<number> {
  return new Set(
    [...marks(rows)].filter(([, m]) => m.state === "shown" && m.day === day).map(([pr]) => pr),
  );
}

const markRow = (p: PullSummary, m: Mark, world: World, model: string | null): DecisionRow => ({
  pr: p.number,
  stage: "queue",
  model: m.byModel === undefined ? null : model,
  outcome: "hold",
  reason: JSON.stringify(m),
  at: world.now().toISOString(),
  head: p.head,
});

function rankComment(m: Mark): string {
  const lines = [
    `<!-- commons-bot:rank day=${m.day} rank=${m.rank} -->`,
    `First post waiting for approval. Rank ${m.rank} in the queue for ${m.day}.`,
  ];
  if (m.byModel === true) {
    lines.push(`Reason: ${m.why}`);
    if (m.duplicateOf !== undefined) lines.push(`Nearly duplicates held post #${m.duplicateOf}.`);
  } else lines.push("The model was unavailable, so this queue is ordered by posting time.");
  return lines.join("\n");
}

/**
 * Tops up today's queue. Yesterday's shown posts lose their label. While fewer than DAILY_CAP are
 * shown today, waiting posts go first in their earlier order, then new held posts ranked by the
 * model (or by `posted` when it fails); the rest wait, in order, for a later day. A shown post is
 * not shown again; it stays open and approvable.
 */
export async function admit(world: World): Promise<void> {
  const gh = world.github;
  const today = dayOf(world.now());
  const rows = await world.rows();
  const state = marks(rows);
  const open = await gh.listOpenPulls();
  const byNumber = new Map(open.map((p) => [p.number, p]));
  for (const [pr, m] of state) {
    const p = byNumber.get(pr);
    if (m.state !== "shown" || m.day >= today || p === undefined) continue;
    await gh.removeLabel(pr, LABEL);
    state.set(pr, { ...m, state: "expired" });
    await world.appendRow(markRow(p, { ...m, state: "expired" }, world, null));
  }
  const approved = await readApproved(world.privateClonePath);
  const held = open.filter(
    (p) => !approved.has(p.author.toLowerCase()) && heldSince(rows, p.number, p.head) !== undefined,
  );
  const slots =
    DAILY_CAP - [...state.values()].filter((m) => m.state === "shown" && m.day === today).length;
  if (slots <= 0) return;
  const waiting = held
    .filter((p) => state.get(p.number)?.state === "waiting")
    .sort((a, b) => (state.get(a.number)?.pos ?? 0) - (state.get(b.number)?.pos ?? 0));
  const fresh = held
    .filter((p) => !state.has(p.number))
    .sort((a, b) => a.number - b.number)
    .slice(0, RANK_LIMIT);
  const lastPos = Math.max(
    0,
    ...[...state.values()].filter((m) => m.state === "waiting").map((m) => m.pos),
  );
  const toShow: [PullSummary, Mark][] = waiting
    .slice(0, slots)
    .map((p) => [p, state.get(p.number) as Mark]);
  const later: [PullSummary, Mark][] = [];
  if (toShow.length < slots && fresh.length > 0) {
    const batch = await Promise.all(fresh.map((p) => loadPost(gh, p, world.warn)));
    const queued = held.filter(
      (p) => state.get(p.number)?.state === "shown" || state.get(p.number)?.state === "waiting",
    );
    const context = await Promise.all(queued.slice(-20).map((p) => loadPost(gh, p, world.warn)));
    const ranked = await askModel(world.model, batch, context, world.warn);
    const order: Ranked[] = ranked ?? batch.sort(byPosted).map((p) => ({ pr: p.pr, why: "" }));
    order.forEach((r, i) => {
      const p = fresh.find((x) => x.number === r.pr) as PullSummary;
      const base = { day: today, byModel: ranked !== undefined, pos: lastPos + i + 1 };
      const m: Mark = {
        ...base,
        state: "waiting",
        why: r.why,
        ...(r.duplicateOf === undefined ? {} : { duplicateOf: r.duplicateOf }),
      };
      (toShow.length < slots ? toShow : later).push([p, m]);
    });
  }
  for (const [p, m] of later) await world.appendRow(markRow(p, m, world, world.model.name));
  const shownBefore = DAILY_CAP - slots;
  for (const [i, [p, m]] of toShow.entries()) {
    const shown: Mark = { ...m, state: "shown", day: today, rank: shownBefore + i + 1 };
    if (!(await gh.hasComment(p.number, `<!-- commons-bot:rank day=${today} `)))
      await gh.comment(p.number, rankComment(shown));
    await gh.addLabel(p.number, LABEL);
    await world.appendRow(markRow(p, shown, world, world.model.name));
  }
}
