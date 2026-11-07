import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Github } from "./github.ts";
import { errorText } from "./pipeline.ts";
import type { DecisionRow, IssueComment, ModelClient, Outcome, Rulebook } from "./types.ts";

/** The one quarantine record: a file per login in <clone>/quarantine/, never committed or pushed. */
const LOGIN = /^[a-z0-9][a-z0-9-]*$/;

/** The rulebook file whose `reason` string is the generic text a quarantined member sees. */
const QUARANTINE_RULEBOOK = "quarantine.json";

const NOTICE_MARKER = "<!-- commons-bot:quarantine -->";

function recordPath(clone: string, login: string): string {
  return join(clone, "quarantine", `${login.toLowerCase()}.json`);
}

/**
 * Every state a login's record can be in. Only `clear` lets a pull request go on to the scope
 * check and the stages: a record present (whatever it holds, even nothing) is `quarantined`, and a
 * record that cannot be read leaves the state unknown, so `unreadable`, which decides nothing.
 */
export const RECORD_STATES = ["clear", "quarantined", "unreadable"] as const;
export type RecordState = (typeof RECORD_STATES)[number];

/** The state of the login's record. A login GitHub cannot have was never recorded, so is `clear`. */
export async function recordState(clone: string, login: string): Promise<RecordState> {
  if (!LOGIN.test(login.toLowerCase())) return "clear";
  try {
    await stat(recordPath(clone, login));
    return "quarantined";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? "clear" : "unreadable";
  }
}

/** Whether the login is quarantined; an unreadable record throws rather than guess. */
export async function isQuarantined(clone: string, login: string): Promise<boolean> {
  const state = await recordState(clone, login);
  if (state === "unreadable") throw new Error(`the quarantine record for ${login} cannot be read`);
  return state === "quarantined";
}

export async function quarantine(
  clone: string,
  login: string,
  record: { pr: number; at: string },
): Promise<void> {
  if (!LOGIN.test(login.toLowerCase())) throw new Error(`cannot quarantine the login ${login}`);
  await mkdir(join(clone, "quarantine"), { recursive: true });
  await writeFile(recordPath(clone, login), `${JSON.stringify(record)}\n`, "utf8");
}

export async function lift(clone: string, login: string): Promise<void> {
  if (!LOGIN.test(login.toLowerCase())) throw new Error(`cannot lift the login ${login}`);
  await rm(recordPath(clone, login), { force: true });
}

interface NoticeDeps {
  github: Github;
  rulebook: Rulebook;
  appendRow: (row: DecisionRow) => Promise<void>;
  now: () => Date;
  warn: (message: string) => void;
}

/** What the comment handlers (retract, lift, appeal) work with. */
export interface CommandDeps extends NoticeDeps {
  model: ModelClient;
  clonePath: string;
  owner: string;
}

/** The log key of a comment: a command or reply is acted on once, found by it here. */
export const commentKey = (c: IssueComment): string => `comment:${c.id}`;

/** One log row for a handled comment; an error is outcome `hold` with a reason starting `error:`. */
export function commentRow(
  deps: Pick<CommandDeps, "now">,
  c: IssueComment,
  stage: string,
  outcome: Outcome,
  reason: string,
  model: string | null = null,
): DecisionRow {
  return {
    pr: c.pr,
    stage,
    model,
    outcome,
    reason,
    at: deps.now().toISOString(),
    head: commentKey(c),
  };
}

/**
 * Comments once on the pull request with the rulebook's generic reason and that a reply there is
 * the appeal. With no reason in the rulebook nothing is posted and an error row says so.
 */
export async function noticeOnce(deps: NoticeDeps, pr: number, head: string): Promise<void> {
  const file = deps.rulebook[QUARANTINE_RULEBOOK];
  const reason = (file as { reason?: unknown } | undefined)?.reason;
  try {
    if (typeof reason !== "string" || reason.trim() === "") {
      await deps.appendRow({
        pr,
        stage: "quarantine",
        model: null,
        outcome: "hold",
        reason: `error: ${QUARANTINE_RULEBOOK} has no reason string; no notice posted`,
        at: deps.now().toISOString(),
        head,
      });
      return;
    }
    if (await deps.github.hasComment(pr, NOTICE_MARKER)) return;
    const appeal =
      "To appeal, reply on this pull request. The owner reads a summary of your reply.";
    await deps.github.comment(pr, `${NOTICE_MARKER}\n${reason.trim()}\n\n${appeal}`);
  } catch (e) {
    deps.warn(`quarantine notice on #${pr} failed: ${errorText(e)}`);
  }
}
