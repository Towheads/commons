import { agentLoop } from "./stages/agent-loop.ts";
import { format } from "./stages/format.ts";
import { scan } from "./stages/scan.ts";
import type { NamedStage, Stage } from "./types.ts";

/**
 * Every moderation stage, by the name the config lists. Each later stage item adds its entry here
 * and nothing else in src/bot/ but what its own reads need.
 */
<<<<<<< HEAD
export const stageRegistry: Readonly<Record<string, Stage>> = { format, "agent-loop": agentLoop };
=======
export const stageRegistry: Readonly<Record<string, Stage>> = { format, scan };
>>>>>>> origin/main

/** The configured stages in order. An empty list would pass everything, so it is refused, as is a name not in the registry. */
export function resolveStages(
  names: readonly string[],
  registry: Readonly<Record<string, Stage>>,
): NamedStage[] {
  if (names.length === 0)
    throw new Error("config: stages is empty; an empty list would merge everything");
  return names.map((name) => {
    const run = Object.hasOwn(registry, name) ? registry[name] : undefined;
    if (run === undefined) throw new Error(`config: unknown stage ${JSON.stringify(name)}`);
    return { name, run };
  });
}
