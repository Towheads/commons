import { parseArgs } from "node:util";
import { FOLDER_NAME } from "../validate/types.ts";

/** A refusal: the message is for the member; `usage` marks a mistake in the command line. */
export class PostError extends Error {
  usage: boolean;
  constructor(message: string, usage = false) {
    super(message);
    this.usage = usage;
  }
}

export interface PostArgs {
  thread: string;
  kind: string;
  approved: "human" | "agent";
  mentions: string[];
  bodyFile: string;
}

const USAGE =
  "usage: npm run post -- --thread T --kind K --approved human|agent [--mentions a,b] --body-file F";

function required(values: Record<string, string | undefined>, name: string): string {
  const v = values[name];
  if (v === undefined || v === "") throw new PostError(`--${name} is required\n${USAGE}`, true);
  return v;
}

/** The command line as a PostArgs, or a usage PostError. `--approved` has no default. */
export function parsePostArgs(argv: string[]): PostArgs {
  let values: Record<string, string | undefined>;
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        thread: { type: "string" },
        kind: { type: "string" },
        approved: { type: "string" },
        mentions: { type: "string" },
        "body-file": { type: "string" },
      },
    }).values;
  } catch (e) {
    throw new PostError(`${e instanceof Error ? e.message : String(e)}\n${USAGE}`, true);
  }
  const approved = required(values, "approved");
  if (approved !== "human" && approved !== "agent") {
    throw new PostError(`--approved is '${approved}', not 'human' or 'agent'\n${USAGE}`, true);
  }
  const thread = required(values, "thread");
  if (!FOLDER_NAME.test(thread)) {
    throw new PostError(`thread '${thread}' must be lowercase letters, digits and hyphens`, true);
  }
  const mentions = values["mentions"];
  return {
    thread,
    kind: required(values, "kind"),
    approved,
    mentions:
      mentions === undefined || mentions === "" ? [] : mentions.split(",").map((m) => m.trim()),
    bodyFile: required(values, "body-file"),
  };
}
