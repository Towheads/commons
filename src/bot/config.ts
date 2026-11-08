import { readFileSync } from "node:fs";
import type { Config } from "./types.ts";

type Obj = Record<string, unknown>;

function obj(v: unknown, at: string): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new Error(`config: ${at} must be an object`);
  }
  return v as Obj;
}

function str(o: Obj, key: string, at: string): string {
  const v = o[key];
  if (typeof v !== "string" || v.trim() === "") {
    throw new Error(`config: ${at}${key} must be a non-empty string`);
  }
  return v;
}

function positive(o: Obj, key: string, at: string): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
    throw new Error(`config: ${at}${key} must be a positive number`);
  }
  return v;
}

function positiveInt(o: Obj, key: string, at: string): number {
  const v = positive(o, key, at);
  if (!Number.isInteger(v)) throw new Error(`config: ${at}${key} must be a positive integer`);
  return v;
}

function strings(o: Obj, key: string): string[] {
  const v = o[key];
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x !== "")) {
    throw new Error(`config: ${key} must be a list of non-empty strings`);
  }
  return v as string[];
}

/** A rulebook file name stays inside <clone>/rulebook/. */
function rulebookName(name: string): string {
  if (name.startsWith("/") || name.split(/[\\/]/).includes("..")) {
    throw new Error(
      `config: rulebookFiles entry ${JSON.stringify(name)} leaves the rulebook folder`,
    );
  }
  return name;
}

/** Everything the bot does is set here: the repo, the model, the paths. Nothing is in code. */
export function parseConfig(text: string): Config {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`config: not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const o = obj(json, "the file");
  const repo = str(o, "repo", "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("config: repo must be owner/name");
  const owner = str(o, "owner", "");
  if (!/^[A-Za-z0-9-]+$/.test(owner)) throw new Error("config: owner must be a GitHub login");
  const m = obj(o["model"], "model");
  const stages = strings(o, "stages");
  const approver = o["approver"] === undefined ? undefined : str(o, "approver", "");
  if (stages.includes("hold")) {
    if (approver === undefined)
      throw new Error('config: stages lists "hold", so approver is required');
    if (stages.at(-1) !== "hold") throw new Error('config: "hold" must be the last stage');
  }
  return {
    repo,
    owner,
    tokenEnv: str(o, "tokenEnv", ""),
    pollSeconds: positive(o, "pollSeconds", ""),
    retryHoldMinutes: positive(o, "retryHoldMinutes", ""),
    stages,
    privateClonePath: str(o, "privateClonePath", ""),
    rulebookFiles: strings(o, "rulebookFiles").map(rulebookName),
    logPath: str(o, "logPath", ""),
    model: {
      baseUrl: str(m, "baseUrl", "model."),
      name: str(m, "name", "model."),
      timeoutMs: positive(m, "timeoutMs", "model."),
      ...(m["maxInputChars"] === undefined
        ? {}
        : { maxInputChars: positiveInt(m, "maxInputChars", "model.") }),
    },
    ...(approver === undefined ? {} : { approver }),
  };
}

export function loadConfig(path: string): Config {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new Error(`config: cannot read ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return parseConfig(text);
}
