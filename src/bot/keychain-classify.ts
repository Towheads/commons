/** What `security` returned: its exit status (null when it could not be run) and its output. */
export interface SecurityResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Every step of the bot's keychain handling; each one decides by `classify` and `refusal`. */
export const STEPS = ["store", "read-back", "preflight", "start"] as const;
export type Step = (typeof STEPS)[number];

/** Every way a `security` result can be told apart. */
export const KINDS = ["token", "missing", "locked", "empty", "cannot-run", "other"] as const;
export type Kind = (typeof KINDS)[number];

/** The login keychain entry, in words, for a message. */
const ENTRY = "the login keychain entry com.towheads.commons-bot (account commons-bot)";

/** The step that unlocks a keychain that is locked to an SSH session. */
const UNLOCK = "security unlock-keychain ~/Library/Keychains/login.keychain-db";

/** The status `security` exits with when the keychain is locked to this session. */
const LOCKED_STATUS = 36;
/** The status `security` exits with when the entry is not in the keychain. */
const MISSING_STATUS = 44;
/** The error `add-generic-password` reports, with this text, when the keychain is locked. */
const LOCKED_TEXT = /-25308\b|User interaction is not allowed/;

/**
 * The one reading of a `security` result. A locked keychain (status 36, or the -25308 error even
 * when `security -i` exits 0) is `locked`, never `missing`.
 */
export function classify(r: SecurityResult): Kind {
  if (r.status === null) return "cannot-run";
  if (r.status === LOCKED_STATUS || LOCKED_TEXT.test(`${r.stderr}\n${r.stdout}`)) return "locked";
  if (r.status === MISSING_STATUS) return "missing";
  if (r.status !== 0) return "other";
  return r.stdout.trim() === "" ? "empty" : "token";
}

/** The sentence that says the keychain is locked and what the owner does, for this step. */
function lockedMessage(step: Step): string {
  const lead = `keychain: the login keychain is locked to this session, so ${ENTRY} cannot be`;
  const how = `unlock it with \`${UNLOCK}\` in a real terminal (over \`ssh -t\`), or at the console`;
  switch (step) {
    case "store":
    case "read-back":
      return `${lead} stored; ${how}, then run scripts/bot-token-store again`;
    case "preflight":
      return `${lead} read; ${how}, then run scripts/bot-install again`;
    case "start":
      return `${lead} read by the service; ${how} in the console session the service runs in, and the service starts the bot again`;
  }
}

/**
 * The refusal for a result at a step, or undefined when the step goes on. A step goes on for the
 * token, and `store` also for the silence of a store that worked.
 */
export function refusal(step: Step, r: SecurityResult): string | undefined {
  const kind = classify(r);
  const verb = step === "store" ? "store" : "read";
  const detail = r.stderr.trim() || `security exited ${r.status}`;
  switch (kind) {
    case "token":
      return undefined;
    case "empty":
      if (step === "store") return undefined;
      return step === "read-back"
        ? `keychain: ${ENTRY} does not read back as the token: it holds no token`
        : `keychain: ${ENTRY} holds no token`;
    case "locked":
      return lockedMessage(step);
    case "missing": {
      const advice =
        step === "preflight" || step === "start"
          ? "; store the token with scripts/bot-token-store"
          : "";
      return `keychain: cannot ${verb} ${ENTRY}: ${detail}${advice}`;
    }
    case "cannot-run":
      return `keychain: cannot ${verb} ${ENTRY}: security cannot be run (${detail})`;
    case "other":
      return `keychain: cannot ${verb} ${ENTRY}: ${detail}`;
  }
}
