import { agentLoop } from "./stages/agent-loop.ts";
import type { NamedStage, Stage } from "./types.ts";

/**
 * Every moderation stage, by the name the config lists. Each stage item adds its entry here and
 * its own file under src/bot/stages/.
 */
export const stageRegistry: Readonly<Record<string, Stage>> = { "agent-loop": agentLoop };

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
