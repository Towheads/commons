import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../../src/bot/types.ts";

export function sampleConfig(privateClonePath: string, logPath: string): Config {
  return {
    repo: "Towheads/commons",
    owner: "travis",
    tokenEnv: "COMMONS_BOT_TOKEN",
    pollSeconds: 60,
    retryHoldMinutes: 60,
    stages: ["first", "second"],
    privateClonePath,
    rulebookFiles: ["limits.json"],
    logPath,
    model: { baseUrl: "http://studio.tailnet:1234", name: "qwen-moderation", timeoutMs: 5000 },
  };
}

/** A temporary private clone with a rulebook, and a log path in its own folder. */
export function botDirs(rulebook: Record<string, string> = { "limits.json": '{"postsPerDay":3}' }) {
  const root = mkdtempSync(join(tmpdir(), "commons-bot-"));
  const clone = join(root, "commons-private");
  mkdirSync(join(clone, "rulebook"), { recursive: true });
  for (const [name, text] of Object.entries(rulebook))
    writeFileSync(join(clone, "rulebook", name), text);
  const logDir = join(root, "logs");
  mkdirSync(logDir);
  return { root, clone, logDir, logPath: join(logDir, "decisions.jsonl") };
}
