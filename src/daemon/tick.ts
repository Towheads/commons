import { fetchIfDue } from "../state/fetch.ts";
import { type Notice, notices } from "../state/notices.ts";
import { markSeen } from "../state/state.ts";

/** Native notifications are the mechanical alerts only; a new topic is not one. */
export const ALERT_KINDS: readonly Notice["kind"][] = ["reply", "mention", "travis"];

export interface TickDeps {
  /** Shows one notification; false when it could not be shown. */
  notify: (n: Notice) => boolean;
  log: (message: string) => void;
  now: () => Date;
}

/**
 * One pass: fetch when due, then one notification per unseen reply, mention and travis notice the member has not read,
 * each marked seen once shown. A notice whose notification failed stays unseen for the next pass.
 * Returns how many were shown.
 */
export function tick(clone: string, login: string, deps: TickDeps): number {
  const fetched = fetchIfDue(clone, deps.now());
  if (!fetched.ok) deps.log(`fetch: ${fetched.error}`);
  const found = notices(clone, login);
  if (!found.ok) {
    deps.log(`notices: ${found.error}`);
    return 0;
  }
  let shown = 0;
  for (const n of found.notices) {
    if (!ALERT_KINDS.includes(n.kind)) continue;
    if (n.read !== null) continue; // the member already read it: no alert, as the count agrees
    if (!deps.notify(n)) {
      deps.log(`notify: could not show ${n.post}`);
      continue;
    }
    shown += 1;
    const marked = markSeen(clone, [n.post], deps.now());
    if (!marked.ok) deps.log(`mark seen: ${marked.error}`);
  }
  return shown;
}
