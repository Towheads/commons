/** One completed sync: the commit the clone was on, the commit it moved to, and how many commits. */
export interface SyncReport {
  from: string;
  to: string;
  commits: number;
}

/** Told once for each completed sync. It does nothing yet; the usage-notes issue gives it a body. */
export function reportSync(_sync: SyncReport): void {}
