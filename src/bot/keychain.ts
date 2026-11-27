import { spawnSync } from "node:child_process";
import { LABEL } from "./service.ts";

/** The generic-password service name of the bot's token in the login keychain. */
export const KEYCHAIN_SERVICE = LABEL;
/** The account of that entry; fixed, so every script and the service find the same one. */
export const KEYCHAIN_ACCOUNT = "commons-bot";

/** Runs `security` with these arguments, with no shell. */
type Security = (args: string[]) => {
  status: number | null;
  stdout: string;
  stderr: string;
};

const runSecurity: Security = (args) => {
  const r = spawnSync("security", args, { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.error ? String(r.error) : r.stderr };
};

/**
 * Reads the bot's GitHub token from its login-keychain entry. Throws, naming the entry, when it is
 * missing, empty or cannot be read; never returns an empty token.
 */
export function readToken(security: Security = runSecurity): string {
  const r = security([
    "find-generic-password",
    "-s",
    KEYCHAIN_SERVICE,
    "-a",
    KEYCHAIN_ACCOUNT,
    "-w",
  ]);
  const entry = `the login keychain entry ${KEYCHAIN_SERVICE} (account ${KEYCHAIN_ACCOUNT})`;
  if (r.status !== 0) {
    throw new Error(
      `keychain: cannot read ${entry}: ${r.stderr.trim() || `security exited ${r.status}`}; store the token with scripts/bot-token-store`,
    );
  }
  const token = r.stdout.trim();
  if (token === "") throw new Error(`keychain: ${entry} holds no token`);
  return token;
}
