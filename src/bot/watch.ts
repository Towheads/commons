import { runCommands } from "./commands.ts";
import { needsDecision, readRows } from "./decision-log.ts";
import { type DeriveDeps, derive } from "./derive.ts";
import { type HandleDeps, handlePull } from "./handle.ts";
import { errorText } from "./pipeline.ts";
import { loadRulebook } from "./rulebook.ts";
import type { Config } from "./types.ts";

<<<<<<< HEAD
export interface CycleDeps extends Omit<HandleDeps, "rulebook" | "botLogin">, DeriveDeps {
=======
export interface CycleDeps extends Omit<HandleDeps, "rulebook" | "clonePath"> {
>>>>>>> origin/main
  config: Config;
}

/**
 * One pass: first the comments (the owner's `retract` and `lift`, appeals), then the open pull
 * requests. The rulebook is read afresh first: if it cannot be, the pass throws and nothing is
 * decided. A comment pass that fails is reported and the pull requests are still decided, each
 * checking the quarantine record first. A pull request that fails before a decision is left open and
 * tried again on the next pass.
 */
export async function runCycle(deps: CycleDeps): Promise<number> {
  const { config } = deps;
  const rulebook = await loadRulebook(config.privateClonePath, config.rulebookFiles);
  const clonePath = config.privateClonePath;
  try {
    await runCommands({
      ...deps,
      rulebook,
      clonePath,
      owner: config.owner,
      logPath: config.logPath,
    });
  } catch (e) {
    deps.warn(`comments not handled: ${errorText(e)}`);
  }
  const rows = await readRows(config.logPath);
  const retryMs = config.retryHoldMinutes * 60_000;
  const botLogin = await deps.github.login();
  try {
    await derive(deps, rows, botLogin);
  } catch (e) {
    deps.warn(`derive failed: ${errorText(e)}`);
  }
  let handled = 0;
  for (const pull of await deps.github.listOpenPulls()) {
    if (!needsDecision(rows, pull.number, pull.head, deps.now(), retryMs)) continue;
    try {
<<<<<<< HEAD
      await handlePull({ ...deps, rulebook, botLogin }, pull);
=======
      await handlePull({ ...deps, rulebook, clonePath }, pull);
>>>>>>> origin/main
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
