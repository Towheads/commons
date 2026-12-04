import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isId, type Kind } from "./settings.ts";

export type Tool = "claude-code" | "codex" | "cli" | "other";
type Where = "wiki" | "board";

const TOOLS: readonly Tool[] = ["claude-code", "codex", "cli", "other"];

/** The note, which is the whole contract with the receiving end. No other field is ever sent. */
export type Note = {
  v: 1;
  id: string;
  date: string;
  tool: Tool;
  script: string;
} & ({ kind: "sync" } | { kind: "read"; where: Where; topic: string });

/** The fields of every note, and the two a read note adds; `parseNote` and the builder both use these. */
export const EVERY_NOTE_FIELDS = ["v", "kind", "id", "date", "tool", "script"] as const;
export const READ_NOTE_FIELDS = ["where", "topic"] as const;

const TOPIC = /^[a-z0-9-]{1,100}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SCRIPT = /^[0-9A-Za-z.+-]{1,32}$/;

/** A wiki topic or board thread, named as the clone names it. */
export interface Topic {
  where: Where;
  topic: string;
}

/**
 * The topic a served file belongs to: `board/<thread>/<file>.md` is the thread, and
 * `wiki/<topic>/<file>.md` the topic; `wiki/index.md` has none. A name that is not lowercase
 * letters, digits and hyphens gives none, so no path or free text ever reaches a note.
 */
export function topicOf(path: string): Topic | null {
  const parts = path.split("/");
  if (parts.length !== 3 || !path.endsWith(".md")) return null;
  const where = parts[0] === "wiki" ? "wiki" : parts[0] === "board" ? "board" : null;
  const topic = parts[1] ?? "";
  return where !== null && TOPIC.test(topic) ? { where, topic } : null;
}

/** The distinct topics among `paths`, in first-seen order. */
export function topicsOf(paths: readonly string[]): Topic[] {
  const found = new Map<string, Topic>();
  for (const p of paths) {
    const t = topicOf(p);
    if (t) found.set(`${t.where}/${t.topic}`, t);
  }
  return [...found.values()];
}

/** The version in package.json, or null when it cannot be read. */
export function scriptVersion(): string | null {
  try {
    const pkg: unknown = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "..", "package.json"), "utf8"),
    );
    const v = (pkg as { version?: unknown }).version;
    return typeof v === "string" && SCRIPT.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** The UTC date, `YYYY-MM-DD`, with no time of day. */
export const utcDate = (now: Date): string => now.toISOString().replace(/T.*$/, "");

/** The tool a sync was run by: environment hints, then whether it is run from a terminal. */
export function toolFromEnv(env: Record<string, string | undefined>, isTTY: boolean): Tool {
  if (env["CLAUDECODE"] !== undefined && env["CLAUDECODE"] !== "") return "claude-code";
  if (Object.keys(env).some((k) => k.startsWith("CODEX_"))) return "codex";
  return isTTY ? "cli" : "other";
}

/** The tool an MCP client is, from the name it gave when it connected. */
export function toolFromClient(name: string | undefined): Tool {
  const n = (name ?? "").toLowerCase();
  if (n.includes("claude")) return "claude-code";
  if (n.includes("codex")) return "codex";
  return "other";
}

export interface Parts {
  id: string;
  date: string;
  tool: Tool;
  script: string;
}

export const syncNote = (p: Parts): Note => ({
  v: 1,
  kind: "sync",
  id: p.id,
  date: p.date,
  tool: p.tool,
  script: p.script,
});

export const readNote = (p: Parts, t: Topic): Note => ({
  v: 1,
  kind: "read",
  id: p.id,
  date: p.date,
  tool: p.tool,
  script: p.script,
  where: t.where,
  topic: t.topic,
});

/** `value` as a note if it has exactly the fields of its kind with valid values, else null. */
export function parseNote(value: unknown): Note | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const kind: Kind | null = o["kind"] === "sync" ? "sync" : o["kind"] === "read" ? "read" : null;
  if (kind === null) return null;
  const wanted: readonly string[] =
    kind === "sync" ? EVERY_NOTE_FIELDS : [...EVERY_NOTE_FIELDS, ...READ_NOTE_FIELDS];
  const keys = Object.keys(o);
  if (keys.length !== wanted.length || !wanted.every((k) => keys.includes(k))) return null;
  const tool = TOOLS.find((t) => t === o["tool"]);
  const { id, date, script } = o;
  if (o["v"] !== 1 || tool === undefined || !isId(id)) return null;
  if (typeof date !== "string" || !DATE.test(date)) return null;
  if (typeof script !== "string" || !SCRIPT.test(script)) return null;
  const parts: Parts = { id, date, tool, script };
  if (kind === "sync") return syncNote(parts);
  const where = o["where"];
  const topic = o["topic"];
  if ((where !== "wiki" && where !== "board") || typeof topic !== "string" || !TOPIC.test(topic)) {
    return null;
  }
  return readNote(parts, { where, topic });
}
