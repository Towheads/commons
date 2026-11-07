import { needsDecision, readRows } from "./decision-log.ts";
import { type HandleDeps, handlePull } from "./handle.ts";
import { errorText } from "./pipeline.ts";
import { dayOf, shownOn } from "./queue.ts";
import { loadRulebook } from "./rulebook.ts";
import type { Config } from "./types.ts";

export interface CycleDeps extends Omit<HandleDeps, "rulebook" | "env"> {
  config: Config;
}

/**
 * One pass over the open pull requests. The rulebook is read afresh first: if it cannot be, the
 * pass throws and nothing is decided. A pull request that fails before a decision is left open and
 * tried again on the next pass.
 */
export async function runCycle(deps: CycleDeps): Promise<number> {
  const { config } = deps;
  const rulebook = await loadRulebook(config.privateClonePath, config.rulebookFiles);
  const rows = await readRows(config.logPath);
  const retryMs = config.retryHoldMinutes * 60_000;
  const env = {
    privateClonePath: config.privateClonePath,
    approver: config.approver,
    rows: () => readRows(config.logPath),
  };
  // A post shown in today's queue is looked at every pass, so the word releases it within one cycle.
  const shown = shownOn(rows, dayOf(deps.now()));
  let handled = 0;
  for (const pull of await deps.github.listOpenPulls()) {
    const wait = shown.has(pull.number) ? 0 : retryMs;
    if (!needsDecision(rows, pull.number, pull.head, deps.now(), wait)) continue;
    try {
      await handlePull({ ...deps, rulebook, env }, pull);
      handled++;
    } catch (e) {
      deps.warn(`#${pull.number} not decided: ${errorText(e)}`);
    }
  }
  return handled;
}

/** Polls until `stop` says so. A pass that throws is reported and tried again after the interval. */
export async function watch(
  deps: CycleDeps,
  sleep: (ms: number) => Promise<void>,
  stop: () => boolean,
): Promise<void> {
  while (!stop()) {
    try {
      await runCycle(deps);
    } catch (e) {
      deps.warn(`pass failed: ${errorText(e)}`);
    }
    if (!stop()) await sleep(deps.config.pollSeconds * 1000);
  }
}
