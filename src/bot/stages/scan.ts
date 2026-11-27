import type { PullContext, Rulebook, StageResult } from "../types.ts";
import { ownerOf } from "./owner.ts";

/** The rulebook file the stage reads; the config lists it in rulebookFiles. */
const SCAN_FILE = "scan.json";

interface ScanRules {
  prompt: string;
  patterns: string[];
  notice: string;
  maxChars: number;
}

const POST_PATH = /^board\/[^/]+\/(?!thread\.md$)[^/]+\.md$/;
const inWiki = (path: string | undefined): boolean =>
  path === undefined || path.startsWith("wiki/");
const NO_REASON = "the model gave no reasoning";
const RANK = { pass: 0, hold: 1, quarantine: 2 } as const;
type Scanned = { outcome: keyof typeof RANK; reason: string };

/** The rulebook's scan rules, all four fields required; anything else throws, and a throw is a hold. */
function scanRules(rulebook: Rulebook): ScanRules {
  const raw = rulebook[SCAN_FILE];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error(`rulebook: ${SCAN_FILE} is missing or not an object`);
  const o = raw as Record<string, unknown>;
  const { prompt, patterns, notice, maxChars } = o;
  if (typeof prompt !== "string" || prompt.trim() === "")
    throw new Error(`rulebook: ${SCAN_FILE} prompt must be a non-empty string`);
  if (!Array.isArray(patterns) || !patterns.every((p) => typeof p === "string"))
    throw new Error(`rulebook: ${SCAN_FILE} patterns must be a list of strings`);
  if (typeof notice !== "string" || notice.trim() === "")
    throw new Error(`rulebook: ${SCAN_FILE} notice must be a non-empty string`);
  if (typeof maxChars !== "number" || !Number.isInteger(maxChars) || maxChars <= 0)
    throw new Error(`rulebook: ${SCAN_FILE} maxChars must be a positive integer`);
  return { prompt, patterns: patterns as string[], notice, maxChars };
}

/** The generic notice for a quarantined pull request, or undefined when the rulebook has none. */
export function quarantineNotice(rulebook: Rulebook): string | undefined {
  try {
    return scanRules(rulebook).notice;
  } catch {
    return undefined;
  }
}

type Verdict = { verdict: "pass" | "quarantine"; reasoning: string } | undefined;

/** The whole reply must be the JSON object, with at most one surrounding code fence. */
export function parseVerdict(reply: string): Verdict {
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(reply.trim());
  let json: unknown;
  try {
    json = JSON.parse(fenced?.[1] ?? reply);
  } catch {
    return undefined;
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) return undefined;
  const o = json as Record<string, unknown>;
  const reasoning =
    typeof o["reasoning"] === "string" && o["reasoning"].trim() !== ""
      ? o["reasoning"].trim()
      : NO_REASON;
  if (o["verdict"] === "quarantine") return { verdict: "quarantine", reasoning };
  if (o["verdict"] === "pass") return { verdict: "pass", reasoning };
  return undefined;
}

function system(rules: ScanRules): string {
  if (rules.patterns.length === 0) return rules.prompt;
  return `${rules.prompt}\n\nKnown injection patterns:\n${rules.patterns.map((p) => `- ${p}`).join("\n")}`;
}

async function scanOne(ctx: PullContext, rules: ScanRules, path: string): Promise<Scanned> {
  let reply: string;
  try {
    const text = await ctx.read(path);
    if (text.length > rules.maxChars)
      return { outcome: "hold", reason: `${path}: over the ${rules.maxChars} character cap` };
    // The post is untrusted data: JSON-quoted in the user message, never part of the instructions.
    reply = await ctx.model.chat([
      { role: "system", content: system(rules) },
      { role: "user", content: JSON.stringify({ path, post: text }) },
    ]);
  } catch (e) {
    return { outcome: "hold", reason: `${path}: ${e instanceof Error ? e.message : String(e)}` };
  }
  const v = parseVerdict(reply);
  if (v === undefined)
    return { outcome: "hold", reason: `${path}: the model's reply did not parse` };
  return { outcome: v.verdict, reason: `${path}: ${v.reasoning}` };
}

/** Whether the author is the owner `format` names; a missing or malformed owner is not anyone. */
function authoredByOwner(ctx: PullContext): boolean {
  try {
    return ctx.author.toLowerCase() === ownerOf(ctx.rulebook);
  } catch {
    return false;
  }
}

/**
 * Sends each post file of the pull request, as it is at the reviewed head, to the model with the
 * rulebook's prompt. The worst outcome wins: quarantine over hold over pass. A pull request with
 * anything but plain new posts in it is held, so no path reaches a clone unscanned. The one
 * exception is the owner's change that touches only wiki/, which passes without a model call.
 */
export async function scan(ctx: PullContext): Promise<StageResult> {
  const rules = scanRules(ctx.rulebook);
  if (
    ctx.files.length > 0 &&
    ctx.files.every((f) => inWiki(f.path) && inWiki(f.previous)) &&
    authoredByOwner(ctx)
  )
    return { outcome: "pass", reason: "the owner's wiki change, not scanned" };
  const odd = ctx.files.filter((f) => f.previous !== undefined || !POST_PATH.test(f.path));
  if (ctx.files.length === 0 || odd.length > 0) {
    const names = odd.map((f) => f.path).join(", ");
    return {
      outcome: "hold",
      reason: ctx.files.length === 0 ? "no files to scan" : `not plain new posts: ${names}`,
    };
  }
  const results: Scanned[] = [];
  for (const f of ctx.files) {
    const r = await scanOne(ctx, rules, f.path);
    results.push(r);
    if (r.outcome === "quarantine") break;
  }
  const worst = results.reduce((a, b) => (RANK[b.outcome] > RANK[a.outcome] ? b : a));
  const same = results.filter((r) => r.outcome === worst.outcome);
  return { outcome: worst.outcome, reason: same.map((r) => r.reason).join("; ") };
}
