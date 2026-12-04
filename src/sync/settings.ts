import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** What the member told the sync check, kept in the clone. Git ignores the file (`.commons/`). */
export interface SyncSettings {
  version: 1;
  /** The member said "always": later session starts pull without asking. */
  always: boolean;
  /** The member has been told once that the check contacts GitHub. */
  told: boolean;
}

const SYNC_FILE = ".commons/sync.json";

const NONE: SyncSettings = { version: 1, always: false, told: false };

/**
 * The stored settings. A file that is absent, empty, unreadable or not exactly the version-1 shape
 * counts as nothing stored, so a damaged file can never pull without asking.
 */
export function readSettings(clone: string): SyncSettings {
  let j: unknown;
  try {
    j = JSON.parse(readFileSync(join(clone, SYNC_FILE), "utf8"));
  } catch {
    return { ...NONE };
  }
  if (typeof j !== "object" || j === null || Array.isArray(j)) return { ...NONE };
  const { version, always, told } = j as Record<string, unknown>;
  if (version !== 1 || typeof always !== "boolean" || typeof told !== "boolean") {
    return { ...NONE };
  }
  return { version: 1, always, told };
}

/** Changes the stored settings with `change`; false when the file cannot be written. */
export function updateSettings(clone: string, change: (s: SyncSettings) => void): boolean {
  const s = readSettings(clone);
  change(s);
  try {
    mkdirSync(join(clone, ".commons"), { recursive: true });
    writeFileSync(join(clone, SYNC_FILE), `${JSON.stringify(s, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}
