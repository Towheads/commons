import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.ts";
import { appendRow } from "./decision-log.ts";
import { createGithub } from "./github.ts";
import { readToken } from "./keychain.ts";
import { createModelClient } from "./model.ts";
import { createFrictionStage } from "./stages/friction.ts";
import { createStanding } from "./stages/friction-github.ts";
import { resolveStages, stageRegistry } from "./stages.ts";
import type { Stage } from "./types.ts";
import { runCycle, watch } from "./watch.ts";

/**
 * The environment the service runs the bot with: the keychain's token under the variable the
 * config names, replacing any value already there, so a stale variable never stands in for it.
 * Throws when the config does not load or the keychain holds no token.
 */
export function serviceEnv(
  argv: string[],
  env: Record<string, string | undefined>,
  read: () => string = readToken,
): Record<string, string | undefined> {
  const { values } = parseArgs({
    args: argv,
    options: { config: { type: "string" }, once: { type: "boolean" } },
  });
  if (values.config === undefined) throw new Error("usage: main.ts --config <path> [--once]");
  return { ...env, [loadConfig(values.config).tokenEnv]: read() };
}

/**
 * `node src/bot/main.ts --config <path> [--once]`. Refuses to start without a config, a token in
 * the environment variable the config names, and a non-empty list of known stages.
 */
export async function startBot(
  argv: string[],
  env: Record<string, string | undefined>,
  registry: Readonly<Record<string, Stage>>,
  fetchFn: typeof fetch,
): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: { config: { type: "string" }, once: { type: "boolean" } },
  });
  if (values.config === undefined) throw new Error("usage: main.ts --config <path> [--once]");
  const config = loadConfig(values.config);
  const token = env[config.tokenEnv];
  if (token === undefined || token === "") {
    throw new Error(`config: the environment variable ${config.tokenEnv} holds no token`);
  }
  const now = () => new Date();
  const warn = (message: string) => console.error(`bot: ${message}`);
  // Stages that need services are built here, from the config and the token, and sit beside the
  // static registry; the stage interface itself stays as it is.
  const friction = createFrictionStage({
    clone: config.privateClonePath,
    standing: createStanding(config.repo, token, fetchFn, warn),
    now,
  });
  const stages = resolveStages(config.stages, { ...registry, friction });
  const deps = {
    config,
    github: createGithub(config.repo, token, fetchFn, warn),
    stages,
    model: {
      ...createModelClient(config.model, fetchFn),
      ...(config.model.maxInputChars === undefined
        ? {}
        : { maxInputChars: config.model.maxInputChars }),
    },
    appendRow: (row: Parameters<typeof appendRow>[1]) => appendRow(config.logPath, row),
    now,
    warn,
  };
  if (values.once) await runCycle(deps);
  else
    await watch(
      deps,
      (ms) => sleep(ms),
      () => false,
    );
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  Promise.resolve()
    .then(() => startBot(argv, serviceEnv(argv, process.env), stageRegistry, fetch))
    .catch((e: unknown) => {
      console.error(`bot: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}
