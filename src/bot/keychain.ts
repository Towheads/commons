import { spawnSync } from "node:child_process";
import { refusal, type SecurityResult } from "./keychain-classify.ts";
import { LABEL } from "./service.ts";

/** The generic-password service name of the bot's token in the login keychain. */
export const KEYCHAIN_SERVICE = LABEL;
/** The account of that entry; fixed, so every script and the service find the same one. */
export const KEYCHAIN_ACCOUNT = "commons-bot";

/** Runs `security` with these arguments, with no shell, and `input` on its stdin when given. */
export type Security = (args: string[], input?: string) => SecurityResult;

export const runSecurity: Security = (args, input) => {
  const r = spawnSync("security", args, {
    encoding: "utf8",
    ...(input === undefined ? {} : { input }),
  });
  return {
    status: r.status,
    stdout: r.stdout ?? "",
    stderr: r.error ? String(r.error) : (r.stderr ?? ""),
  };
};

/**
 * Reads the bot's GitHub token from its login-keychain entry, for the `preflight` or the `start`
 * of the bot. Throws what `refusal` says, naming the entry, when it is missing, locked to this
 * session, empty or cannot be read; never returns an empty token.
 */
export function readToken(
  security: Security = runSecurity,
  step: "preflight" | "start" = "start",
): string {
  const r = security([
    "find-generic-password",
    "-s",
    KEYCHAIN_SERVICE,
    "-a",
    KEYCHAIN_ACCOUNT,
    "-w",
  ]);
  const refused = refusal(step, r);
  if (refused !== undefined) throw new Error(refused);
  return r.stdout.trim();
}
