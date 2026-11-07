import { appeal } from "./appeal.ts";
import { readRows } from "./decision-log.ts";
import { errorText } from "./pipeline.ts";
import { type CommandDeps, commentKey, commentRow, isQuarantined, lift } from "./quarantine.ts";
import { retract } from "./retract.ts";
import type { DecisionRow, IssueComment } from "./types.ts";

const CURSOR_STAGE = "comments";
const CURSOR = "since:";
/** The stages that act on a comment; a row of any of them with the comment's key marks it handled. */
const ACTING = ["retract", "lift", "appeal"];

export interface CommandRun extends CommandDeps {
  logPath: string;
}

const cursorRow = (deps: CommandDeps, since: string): DecisionRow => ({
  pr: 0,
  stage: CURSOR_STAGE,
  model: null,
  outcome: "pass",
  reason: "comment cursor",
  at: deps.now().toISOString(),
  head: `${CURSOR}${since}`,
});

/** The owner's `lift`: clears the author's quarantine and has their open pull requests decided afresh. */
async function liftOne(deps: CommandDeps, c: IssueComment): Promise<void> {
  const { author } = await deps.github.getPull(c.pr);
  if (!(await isQuarantined(deps.clonePath, author))) {
    await deps.appendRow(
      commentRow(deps, c, "lift", "hold", `error: ${author} is not quarantined`),
    );
    return;
  }
  await deps.appendRow(commentRow(deps, c, "lift", "pass", `lifting the quarantine of ${author}`));
  await lift(deps.clonePath, author);
  for (const pull of await deps.github.listOpenPulls()) {
    if (pull.author.toLowerCase() !== author.toLowerCase()) continue;
    const row = commentRow(
      deps,
      c,
      "lift",
      "pass",
      `quarantine of ${author} lifted; decide afresh`,
    );
    await deps.appendRow({ ...row, pr: pull.number, head: pull.head });
  }
}

/** The whole text of a comment, trimmed and case folded; `retract` and `lift` are the commands. */
const wordOf = (body: string): string => body.trim().toLowerCase();
const stageOf = (body: string): string =>
  ["retract", "lift"].includes(wordOf(body)) ? wordOf(body) : "appeal";

async function act(deps: CommandDeps, c: IssueComment): Promise<void> {
  const word = wordOf(c.body);
  const owner = c.author.toLowerCase() === deps.owner.toLowerCase();
  if (word === "retract" || word === "lift") {
    if (!owner) return;
    await (word === "retract" ? retract(deps, c) : liftOne(deps, c));
    return;
  }
  if (!(await isQuarantined(deps.clonePath, c.author))) return;
  if ((await deps.github.getPull(c.pr)).author.toLowerCase() !== c.author.toLowerCase()) return;
  await appeal(deps, c);
}

/**
 * Reads the repository's comments since the cursor (the first pass starts at now, so an old comment
 * cannot fire) and acts on each once: the owner's `retract` and `lift`, a quarantined poster's
 * reply on their own pull request. The same words from anyone else do nothing. A handler that
 * throws leaves an error row; a log that cannot be written stops the pass before the cursor moves.
 */
export async function runCommands(deps: CommandRun): Promise<void> {
  const rows = await readRows(deps.logPath);
  const cursor = rows.findLast((r) => r.stage === CURSOR_STAGE)?.head.slice(CURSOR.length);
  if (cursor === undefined) {
    await deps.appendRow(cursorRow(deps, deps.now().toISOString()));
    return;
  }
  const done = new Set(rows.filter((r) => ACTING.includes(r.stage)).map((r) => r.head));
  const comments = await deps.github.listCommentsSince(cursor);
  for (const c of comments) {
    if (done.has(commentKey(c))) continue;
    try {
      await act(deps, c);
    } catch (e) {
      const stage = stageOf(c.body);
      await deps.appendRow(commentRow(deps, c, stage, "hold", `error: ${errorText(e)}`));
    }
  }
  const newest = comments
    .map((c) => c.updated)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
  if (newest !== undefined && Date.parse(newest) > Date.parse(cursor))
    await deps.appendRow(cursorRow(deps, newest));
}
