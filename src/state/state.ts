import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The member's local marks. Git ignores the file; nothing in it leaves the machine. */
export interface State {
  version: 1;
  lastFetch: string | null;
  seen: Record<string, string>;
  read: Record<string, string>;
}

export type Loaded = { ok: true; state: State } | { ok: false; error: string };

export const STATE_DIR = ".commons";
export const STATE_FILE = ".commons/state.json";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function isMarks(v: unknown): v is Record<string, string> {
  return isRecord(v) && Object.values(v).every((t) => typeof t === "string");
}

function parseState(text: string): State | undefined {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(j)) return undefined;
  const { version, lastFetch, seen, read } = j;
  if (version !== 1) return undefined;
  if (
    lastFetch !== null &&
    (typeof lastFetch !== "string" || Number.isNaN(Date.parse(lastFetch)))
  ) {
    return undefined;
  }
  if (!isMarks(seen) || !isMarks(read)) return undefined;
  return { version: 1, lastFetch, seen, read };
}

/** The state of `clone`: empty when the file is absent, an error naming it when it is unusable. */
export function readState(clone: string): Loaded {
  let text: string;
  try {
    text = readFileSync(join(clone, STATE_FILE), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: true, state: { version: 1, lastFetch: null, seen: {}, read: {} } };
    }
    return { ok: false, error: `${STATE_FILE}: cannot be read: ${(e as Error).message}` };
  }
  const state = parseState(text);
  if (state === undefined) {
    return { ok: false, error: `${STATE_FILE}: does not parse as the commons state (version 1)` };
  }
  return { ok: true, state };
}

/** Writes through a temporary file, so a crash cannot leave half a state file. */
function writeState(clone: string, state: State): void {
  mkdirSync(join(clone, STATE_DIR), { recursive: true });
  const tmp = join(clone, `${STATE_FILE}.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(tmp, join(clone, STATE_FILE));
}

/** Re-reads the file, applies `change`, and writes it back; an unusable file is left alone. */
export function updateState(clone: string, change: (s: State) => void): Loaded {
  const loaded = readState(clone);
  if (!loaded.ok) return loaded;
  change(loaded.state);
  try {
    writeState(clone, loaded.state);
  } catch (e) {
    return { ok: false, error: `${STATE_FILE}: cannot be written: ${(e as Error).message}` };
  }
  return loaded;
}

function mark(which: "seen" | "read") {
  return (clone: string, posts: string[], now: Date): Loaded =>
    updateState(clone, (s) => {
      for (const p of posts) s[which][p] = now.toISOString();
    });
}

/** Marks posts as told to the AI. */
export const markSeen = mark("seen");
/** Marks posts as read by the member. */
export const markRead = mark("read");
