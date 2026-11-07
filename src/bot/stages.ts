import type { NamedStage, Stage } from "./types.ts";

/**
 * Every moderation stage, by the name the config lists. Each later stage item adds its entry here
 * and nothing else in src/bot/. Empty until the first of them lands: the bot cannot start before.
 */
export const stageRegistry: Readonly<Record<string, Stage>> = {};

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
