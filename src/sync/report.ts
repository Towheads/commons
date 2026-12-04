import { type NoteDeps, noteSync } from "../notes/notify.ts";

/** One completed sync: the commit the clone was on, the commit it moved to, and how many commits. */
export interface SyncReport {
  from: string;
  to: string;
  commits: number;
}

/** Where a completed sync reports to: the clone, the sync's own output, and the notes' test seams. */
export interface ReportContext {
  clone: string;
  out: (line: string) => void;
  notes?: NoteDeps;
}

/**
 * Told once for each completed sync. It sends the member's usage note if they allowed one (see
 * `src/notes/`): the note is printed through `out`, and sent by a detached process.
 */
export function reportSync(_sync: SyncReport, ctx: ReportContext): void {
  noteSync(ctx.clone, ctx.out, ctx.notes);
}
