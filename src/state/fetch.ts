import { spawnSync } from "node:child_process";
import { readState, updateState } from "./state.ts";

export const FETCH_INTERVAL_MS = 10 * 60 * 1000;

export type FetchResult = { ok: true; fetched: boolean } | { ok: false; error: string };

function due(lastFetch: string | null, now: Date): boolean {
  if (lastFetch === null) return true;
  const age = now.getTime() - Date.parse(lastFetch);
  return age < 0 || age >= FETCH_INTERVAL_MS;
}

/**
 * Runs `git fetch` in `clone` when the last recorded fetch is ten minutes or more before `now`
 * (or is later than `now`), then records `now`. A failure returns git's message and records nothing.
 */
export function fetchIfDue(clone: string, now: Date): FetchResult {
  const loaded = readState(clone);
  if (!loaded.ok) return loaded;
  if (!due(loaded.state.lastFetch, now)) return { ok: true, fetched: false };
  const r = spawnSync("git", ["fetch"], {
    cwd: clone,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (r.status !== 0) {
    const message = (r.stderr || r.error?.message || "git fetch failed").trim();
    return { ok: false, error: message };
  }
  const saved = updateState(clone, (s) => {
    s.lastFetch = now.toISOString();
  });
  return saved.ok ? { ok: true, fetched: true } : saved;
}
