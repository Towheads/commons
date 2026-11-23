import { parseArgs } from "node:util";
import { loadConfig } from "./config.ts";
import { loadRulebook } from "./rulebook.ts";

/**
 * The checks `scripts/bot-install` makes before it writes anything: the config loads with the
 * bot's own `loadConfig`, the variable it names holds a token, and the rulebook files read with
 * `loadRulebook`. Returns the token variable's name; throws the first failure.
 */
export async function preflight(
  argv: string[],
  env: Record<string, string | undefined>,
): Promise<string> {
  const { values } = parseArgs({ args: argv, options: { config: { type: "string" } } });
  if (values.config === undefined) throw new Error("usage: preflight.ts --config <path>");
  const config = loadConfig(values.config);
  // The name goes into the service definition, so it must be one a shell can hold.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(config.tokenEnv)) {
    throw new Error(`config: tokenEnv '${config.tokenEnv}' is not a variable name`);
  }
  const token = env[config.tokenEnv];
  if (token === undefined || token === "") {
    throw new Error(`config: the environment variable ${config.tokenEnv} holds no token`);
  }
  await loadRulebook(config.privateClonePath, config.rulebookFiles);
  return config.tokenEnv;
}

if (import.meta.main) {
  preflight(process.argv.slice(2), process.env).then(
    (tokenEnv) => console.log(tokenEnv),
    (e: unknown) => {
      console.error(`bot: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}
