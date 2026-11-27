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
const real: Inputs = { nodeVersion: process.version, root: here, loadEntry, readToken };

/**
 * The checks `scripts/bot-install` makes before it writes or loads anything, each on an input the
 * service itself will use: the node running this satisfies `engines`, the bot's entry module
 * loads with it from the clone, the keychain entry holds the token, the config loads with
 * `loadConfig` and the rulebook reads with `loadRulebook`. Throws the first failure.
 */
export async function preflight(argv: string[], inputs: Inputs = real): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { config: { type: "string" } } });
  if (values.config === undefined) throw new Error("usage: preflight.ts --config <path>");
  const engines = (
    JSON.parse(readFileSync(join(inputs.root, "package.json"), "utf8")) as {
      engines?: { node?: string };
    }
  ).engines?.node;
  if (engines === undefined) throw new Error("engines: package.json names no node range");
  if (!satisfiesEngines(inputs.nodeVersion, engines)) {
    throw new Error(`node ${inputs.nodeVersion} does not satisfy package.json engines ${engines}`);
  }
  const failed = inputs.loadEntry(inputs.root);
  if (failed !== undefined) {
    throw new Error(
      `modules: src/bot/main.ts does not load with node ${inputs.nodeVersion}: ${failed}`,
    );
  }
  const config = loadConfig(values.config);
  // The name is the in-process variable the token is placed in, so it must be one a shell can hold.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(config.tokenEnv)) {
    throw new Error(`config: tokenEnv '${config.tokenEnv}' is not a variable name`);
  }
  inputs.readToken();
  await loadRulebook(config.privateClonePath, config.rulebookFiles);
}

if (import.meta.main) {
  preflight(process.argv.slice(2)).catch((e: unknown) => {
    console.error(`bot: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
