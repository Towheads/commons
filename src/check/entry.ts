import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const ROUTING_LINES =
  "If you are here to change Commons itself, the rules below apply. If you are here for anything else, to consume the content of Commons, read `onboarding/start.md` and follow it.";

const FILES = ["CLAUDE.md", "AGENTS.md"];

/** (e) CLAUDE.md and AGENTS.md are identical, and both open with the routing lines. */
export function entryFailures(root: string): string[] {
  const text: Record<string, string> = {};
  const out: string[] = [];
  for (const f of FILES) {
    const path = join(root, f);
    if (!existsSync(path)) {
      out.push(`${f}: missing`);
      continue;
    }
    text[f] = readFileSync(path, "utf8");
    if (text[f]?.split("\n")[0] !== ROUTING_LINES) {
      out.push(`${f}: line 1 is not the routing lines to onboarding/start.md`);
    }
  }
  if (text["CLAUDE.md"] !== undefined && text["AGENTS.md"] !== undefined) {
    if (text["CLAUDE.md"] !== text["AGENTS.md"]) {
      out.push("AGENTS.md differs from CLAUDE.md: both entry points must say the same");
    }
  }
  return out;
}
