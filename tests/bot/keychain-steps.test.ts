import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { readToken, type Security } from "../../src/bot/keychain.ts";
import {
  classify,
  KINDS,
  type SecurityResult,
  STEPS,
  type Step,
} from "../../src/bot/keychain-classify.ts";
import { storeToken } from "../../src/bot/token-store.ts";
import { ROOT } from "../daemon/helpers.ts";

const TOKEN = "ghp_fake0123456789tokentext";
const LOCKED_ADD =
  "security: SecKeychainItemCreateFromContent (<default>): User interaction is not allowed.\nadd-generic-password: returned -25308\n";

/** Each result `security` can give, with the kind the one classifier reads it as. */
const RESULTS: Record<string, { result: SecurityResult; kind: (typeof KINDS)[number] }> = {
  token: { result: { status: 0, stdout: `${TOKEN}\n`, stderr: "" }, kind: "token" },
  "missing 44": {
    result: {
      status: 44,
      stdout: "",
      stderr: "The specified item could not be found in the keychain.\n",
    },
    kind: "missing",
  },
  "locked 36": { result: { status: 36, stdout: "", stderr: "" }, kind: "locked" },
  "locked -25308 from add-generic-password": {
    result: { status: 1, stdout: "", stderr: LOCKED_ADD },
    kind: "locked",
  },
  "locked -25308 with status 0 from security -i": {
    result: { status: 0, stdout: "", stderr: LOCKED_ADD },
    kind: "locked",
  },
  empty: { result: { status: 0, stdout: "\n", stderr: "" }, kind: "empty" },
  "security not found": {
    result: { status: null, stdout: "", stderr: "Error: spawn security ENOENT" },
    kind: "cannot-run",
  },
  "other status": { result: { status: 51, stdout: "", stderr: "boom\n" }, kind: "other" },
  "other status, no message": { result: { status: 1, stdout: "", stderr: "" }, kind: "other" },
};
type Case = keyof typeof RESULTS;

/** What a step does with a result: it goes on, or it throws a message matching this. */
type Outcome = "goes on" | RegExp;

const ENTRY = /com\.towheads\.commons-bot/;
const LOCKED =
  /locked to this session.*security unlock-keychain ~\/Library\/Keychains\/login\.keychain-db.*ssh -t.*console/;
const NOT_MISSING = /^(?!.*store the token)/s;
const row = (o: Record<Case, Outcome>) => o;

/** The only passing rows are the ones that say "goes on"; adding a step or a result needs a row. */
const TABLE: Record<Step, Record<Case, Outcome>> = {
  store: row({
    token: "goes on",
    "missing 44": /cannot store .*item could not be found/,
    "locked 36": LOCKED,
    "locked -25308 from add-generic-password": LOCKED,
    "locked -25308 with status 0 from security -i": LOCKED,
    empty: "goes on",
    "security not found": /cannot store .*security cannot be run \(.*ENOENT\)/,
    "other status": /cannot store .*boom/,
    "other status, no message": /cannot store .*security exited 1/,
  }),
  "read-back": row({
    token: "goes on",
    "missing 44": /cannot read .*item could not be found/,
    "locked 36": LOCKED,
    "locked -25308 from add-generic-password": LOCKED,
    "locked -25308 with status 0 from security -i": LOCKED,
    empty: /does not read back as the token: it holds no token/,
    "security not found": /cannot read .*security cannot be run \(.*ENOENT\)/,
    "other status": /cannot read .*boom/,
    "other status, no message": /cannot read .*security exited 1/,
  }),
  preflight: row({
    token: "goes on",
    "missing 44":
      /cannot read .*item could not be found.*; store the token with scripts\/bot-token-store/,
    "locked 36": LOCKED,
    "locked -25308 from add-generic-password": LOCKED,
    "locked -25308 with status 0 from security -i": LOCKED,
    empty: /holds no token/,
    "security not found": /cannot read .*security cannot be run \(.*ENOENT\)/,
    "other status": /cannot read .*boom/,
    "other status, no message": /cannot read .*security exited 1/,
  }),
  start: row({
    token: "goes on",
    "missing 44":
      /cannot read .*item could not be found.*; store the token with scripts\/bot-token-store/,
    "locked 36": LOCKED,
    "locked -25308 from add-generic-password": LOCKED,
    "locked -25308 with status 0 from security -i": LOCKED,
    empty: /holds no token/,
    "security not found": /cannot read .*security cannot be run \(.*ENOENT\)/,
    "other status": /cannot read .*boom/,
    "other status, no message": /cannot read .*security exited 1/,
  }),
};

/** Runs the step with `security` answering `result` where the step asks it, and well elsewhere. */
function drive(step: Step, result: SecurityResult): void {
  const token = { status: 0, stdout: `${TOKEN}\n`, stderr: "" };
  const quiet = { status: 0, stdout: "", stderr: "" };
  if (step === "store") storeToken(TOKEN, (args) => (args[0] === "-i" ? result : token));
  else if (step === "read-back") storeToken(TOKEN, (args) => (args[0] === "-i" ? quiet : result));
  else readToken(() => result, step);
}

describe("every keychain step reads a security result the same way", () => {
  test("the table has a row for every step and every result, and no other", () => {
    expect(Object.keys(TABLE).sort()).toEqual([...STEPS].sort());
    for (const step of STEPS)
      expect(Object.keys(TABLE[step]).sort()).toEqual(Object.keys(RESULTS).sort());
  });

  test("the results cover every kind the classifier tells apart, and it reads each as listed", () => {
    expect([...new Set(Object.values(RESULTS).map((r) => r.kind))].sort()).toEqual(
      [...KINDS].sort(),
    );
    for (const [name, r] of Object.entries(RESULTS)) expect(classify(r.result), name).toBe(r.kind);
  });

  test.each(STEPS.flatMap((step) => Object.keys(RESULTS).map((name) => [step, name] as const)))(
    "%s: %s",
    (step, name) => {
      const outcome = TABLE[step][name as Case];
      const run = () =>
        drive(step, RESULTS[name as Case]?.result ?? { status: 0, stdout: "", stderr: "" });
      if (outcome === "goes on") return expect(run).not.toThrow();
      expect(run).toThrow(outcome);
      expect(run).toThrow(ENTRY);
      // A locked keychain is never reported as a missing token.
      if (RESULTS[name as Case]?.kind === "locked") {
        expect(run).toThrow(NOT_MISSING);
      }
    },
  );

  test("the store sends the token only on stdin, and reads back what it stored", () => {
    const seen: { args: string[]; input: string | undefined }[] = [];
    storeToken(TOKEN, (args, input) => {
      seen.push({ args, input });
      return { status: 0, stdout: args[0] === "-i" ? "" : `${TOKEN}\n`, stderr: "" };
    });
    expect(seen[0]).toEqual({
      args: ["-i"],
      input: `add-generic-password -U -s com.towheads.commons-bot -a commons-bot -w ${TOKEN}\n`,
    });
    expect(seen[1]?.args.join(" ")).not.toContain(TOKEN);
  });

  test("a read-back of another token fails", () => {
    expect(() =>
      storeToken(TOKEN, (args) => ({
        status: 0,
        stdout: args[0] === "-i" ? "" : "other\n",
        stderr: "",
      })),
    ).toThrow(/does not read back as the token/);
  });

  test.each(["", "a b", "a\nadd-generic-password x"])(
    "refuses the token %j before calling security",
    (token) => {
      const never: Security = () => {
        throw new Error("security was called");
      };
      expect(() => storeToken(token, never)).toThrow(/nothing was stored/);
    },
  );

  test.each([
    "src/bot/keychain.ts",
    "src/bot/token-store.ts",
    "src/bot/preflight.ts",
    "src/bot/main.ts",
    "scripts/bot-token-store",
    "scripts/bot-install",
  ])("%s repeats no status number or message match of its own", (path) => {
    const code = readFileSync(join(ROOT, path), "utf8")
      .split("\n")
      .filter(
        (l) =>
          !l.startsWith("#") &&
          !l.trim().startsWith("*") &&
          !l.trim().startsWith("//") &&
          !l.trim().startsWith("/**"),
      )
      .join("\n");
    expect(code).not.toMatch(/25308|User interaction|\b36\b|\b44\b|security exited/);
  });
});
