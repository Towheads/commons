import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.ts";
import { satisfiesEngines } from "./engines.ts";
import { readToken } from "./keychain.ts";
import { loadRulebook } from "./rulebook.ts";

/** What the service will run with, read where the service reads it. */
export interface Inputs {
  /** The version of the node that runs this check, which is the node the plist names. */
  nodeVersion: string;
  /** The clone the service runs from. */
  root: string;
  /** Imports the bot's entry module with this node from the clone; returns the error, if any. */
  loadEntry: (root: string) => string | undefined;
  /** The token, from the keychain entry the service reads; throws when it is missing. */
  readToken: () => string;
}

/** Imports src/bot/main.ts in a fresh node, with an empty environment, as the service would. */
function loadEntry(root: string): string | undefined {
  const entry = pathToFileURL(join(root, "src/bot/main.ts")).href;
  const r = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(entry)})`],
    {
      cwd: root,
      env: {},
      encoding: "utf8",
    },
  );
  if (r.status === 0) return undefined;
  const lines = (r.error ? String(r.error) : r.stderr).trim().split("\n");
  return lines.find((l) => /Error/.test(l)) ?? lines.at(-1) ?? "no output";
}

const here = join(fileURLToPath(import.meta.url), "../../..");
const real: Inputs = {
  nodeVersion: process.version,
  root: here,
  loadEntry,
  readToken: () => readToken(undefined, "preflight"),
};

/**
 * The inputs the service runs with, in the order they are checked. A bot missing any one of them
 * cannot start. `tests/bot/bot-install-refuse.test.ts` holds a refusal row for each name here.
 */
export const INPUTS = ["node", "modules", "config", "keychain", "rulebook"] as const;
export type Input = (typeof INPUTS)[number];

/** Reads the node range from package.json, or throws naming package.json. */
function enginesOf(root: string): string {
  let pkg: { engines?: { node?: string } };
  try {
    pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch (e) {
    throw new Error(
      `engines: cannot read ${join(root, "package.json")}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  const engines = pkg.engines?.node;
  if (typeof engines !== "string") throw new Error("engines: package.json names no node range");
  return engines;
}

/**
 * The checks `scripts/bot-install` makes before it writes or loads anything, each on an input the
 * service itself will use (`INPUTS`): the node running this satisfies `engines`, the bot's entry
 * module loads with it from the clone, the config loads with `loadConfig`, the keychain entry holds
 * the token, and the rulebook reads with `loadRulebook`. Throws the first failure.
 */
export async function preflight(argv: string[], inputs: Inputs = real): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { config: { type: "string" } } });
  if (values.config === undefined) throw new Error("usage: preflight.ts --config <path>");
  const path = values.config;
  let config: ReturnType<typeof loadConfig> | undefined;
  const checks: Record<Input, () => void | Promise<void>> = {
    node: () => {
      const engines = enginesOf(inputs.root);
      if (!satisfiesEngines(inputs.nodeVersion, engines)) {
        throw new Error(
          `node ${inputs.nodeVersion} does not satisfy package.json engines ${engines}`,
        );
      }
    },
    modules: () => {
      const failed = inputs.loadEntry(inputs.root);
      if (failed !== undefined) {
        throw new Error(
          `modules: src/bot/main.ts does not load with node ${inputs.nodeVersion}: ${failed}`,
        );
      }
    },
    config: () => {
      config = loadConfig(path);
      // The name is the in-process variable the token is placed in, so it must be one a shell can hold.
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(config.tokenEnv)) {
        throw new Error(`config: tokenEnv '${config.tokenEnv}' is not a variable name`);
      }
    },
    keychain: () => {
      inputs.readToken();
    },
    rulebook: async () => {
      if (config === undefined) throw new Error("rulebook: the config did not load");
      await loadRulebook(config.privateClonePath, config.rulebookFiles);
    },
  };
  for (const name of INPUTS) await checks[name]();
}

if (import.meta.main) {
  preflight(process.argv.slice(2)).catch((e: unknown) => {
    console.error(`bot: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
