import { readFileSync } from "node:fs";
import { KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE, runSecurity, type Security } from "./keychain.ts";
import { refusal } from "./keychain-classify.ts";

/**
 * Stores, or replaces, the token in the bot's login-keychain entry, through `security -i` with the
 * token on its stdin so it is in no process list, then reads the entry back. Throws what `refusal`
 * says when the keychain is locked to this session or `security` fails, and when the entry does
 * not read back as the token.
 */
export function storeToken(token: string, security: Security = runSecurity): void {
  if (token === "" || /\s/.test(token))
    throw new Error("no token, or a token with whitespace; nothing was stored");
  const line = `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT} -w ${token}\n`;
  const stored = refusal("store", security(["-i"], line));
  if (stored !== undefined) throw new Error(stored);
  const find = ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"];
  const r = security(find);
  const readBack = refusal("read-back", r);
  if (readBack !== undefined) throw new Error(readBack);
  if (r.stdout.trim() !== token) {
    throw new Error("the entry does not read back as the token");
  }
}

if (import.meta.main) {
  try {
    storeToken(readFileSync(0, "utf8").replace(/\r?\n$/, ""));
    console.log(
      `bot-token-store: stored the token in your login keychain (${KEYCHAIN_SERVICE}, account ${KEYCHAIN_ACCOUNT})`,
    );
  } catch (e) {
    console.error(`bot-token-store: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
