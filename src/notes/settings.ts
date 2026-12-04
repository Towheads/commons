import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** What kinds of note exist. */
export type Kind = "sync" | "read";

/** The member's choice, from least to most shared. */
export type Level = "nothing" | "activity" | "reading";

export const LEVELS: readonly Level[] = ["nothing", "activity", "reading"];

/** The one table of which note kinds each level lets out; a kind missing from a level is never sent. */
const ALLOWS: Record<Level, readonly Kind[]> = {
  nothing: [],
  activity: ["sync"],
  reading: ["sync", "read"],
};

/** Whether a member who chose `level` (null: never asked) allows a note of `kind`. */
export function permits(level: Level | null, kind: Kind): boolean {
  return level !== null && ALLOWS[level].includes(kind);
}

/** The stored choice. `level` null means the member has not been asked, which sends nothing. */
export interface NotesSettings {
  level: Level | null;
  /** The random ID; present once the member first said yes, and kept after a later "nothing". */
  id: string | null;
  /** Where notes go: the configured https address, else the default. */
  url: string;
  /** True when `url` is the member's own. */
  custom: boolean;
}

export const DEFAULT_URL = "https://scrutable.net/notes";
export const SETTINGS_FILE = ".commons/notes.json";
export const LOG_FILE = ".commons/notes.log";

const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const isId = (v: unknown): v is string => typeof v === "string" && UUID4.test(v);

function isHttps(v: unknown): v is string {
  if (typeof v !== "string") return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

const NOT_ASKED: NotesSettings = { level: null, id: null, url: DEFAULT_URL, custom: false };

/**
 * The stored settings, read afresh on every call. A file that is absent, empty, unreadable or not
 * exactly the version-1 shape (a known level; for "activity" and "reading" a version 4 UUID; a
 * `url`, if any, that is https) counts as not asked, so a damaged file can never send a note.
 */
export function readNotes(clone: string): NotesSettings {
  let j: unknown;
  try {
    j = JSON.parse(readFileSync(join(clone, SETTINGS_FILE), "utf8"));
  } catch {
    return { ...NOT_ASKED };
  }
  if (typeof j !== "object" || j === null || Array.isArray(j)) return { ...NOT_ASKED };
  const { version, level, id, url } = j as Record<string, unknown>;
  const known = LEVELS.find((l) => l === level);
  if (version !== 1 || known === undefined) return { ...NOT_ASKED };
  if (id !== undefined && !isId(id)) return { ...NOT_ASKED };
  if (url !== undefined && !isHttps(url)) return { ...NOT_ASKED };
  if (known !== "nothing" && id === undefined) return { ...NOT_ASKED };
  return { level: known, id: id ?? null, url: url ?? DEFAULT_URL, custom: url !== undefined };
}

/**
 * Stores `level`. The random ID is made here, on the member's machine, by `randomUUID`, the first
 * time they say yes; an ID already stored is kept. False when the file cannot be written.
 */
export function chooseLevel(
  clone: string,
  level: Level,
  makeId: () => string = randomUUID,
): boolean {
  const now = readNotes(clone);
  const id = now.id ?? (level === "nothing" ? null : makeId());
  const stored: Record<string, unknown> = { version: 1, level };
  if (id !== null) stored["id"] = id;
  if (now.custom) stored["url"] = now.url;
  try {
    mkdirSync(join(clone, ".commons"), { recursive: true });
    writeFileSync(join(clone, SETTINGS_FILE), `${JSON.stringify(stored, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}
