import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Note } from "./note.ts";
import { LOG_FILE, permits, readNotes } from "./settings.ts";
import type { Transport } from "./transport.ts";

/** Appends one line to the local log: the note and whether it was delivered. Failure to write is ignored. */
function logNote(clone: string, note: Note, delivered: boolean): void {
  try {
    mkdirSync(join(clone, ".commons"), { recursive: true });
    appendFileSync(join(clone, LOG_FILE), `${JSON.stringify({ note, delivered })}\n`);
  } catch {
    // A log that cannot be written must not fail the sync or the read.
  }
}

/**
 * The only place in the repo that sends a note. It reads the member's choice afresh, so "nothing"
 * stops notes at once; sends nothing when the choice does not allow this kind of note, or the
 * note's ID is not the stored one; posts the note once, never retries it, and logs the result.
 * It never throws. True when the receiving end accepted the note.
 */
export async function sendNote(clone: string, note: Note, transport: Transport): Promise<boolean> {
  const settings = readNotes(clone);
  if (!permits(settings.level, note.kind) || settings.id !== note.id) return false;
  let delivered = false;
  try {
    delivered = await transport(settings.url, JSON.stringify(note));
  } catch {
    delivered = false;
  }
  logNote(clone, note, delivered);
  return delivered;
}
