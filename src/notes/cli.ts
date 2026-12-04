import { fileURLToPath } from "node:url";
import { chooseLevel, LEVELS, type Level, LOG_FILE, readNotes } from "./settings.ts";

export interface CliDeps {
  clone: string;
  out: (line: string) => void;
}

const USAGE = "usage: npm run notes -- status | set nothing | set activity | set reading";

const NAMES: Record<Level, string> = {
  nothing: "Nothing: no note is sent.",
  activity: "Anonymous activity: one note per sync.",
  reading:
    "Anonymous activity and reading: one note per sync, and one for each wiki topic or thread your AI opens.",
};

/** Runs one subcommand of `npm run notes`; 2 for a usage error, 1 when the choice could not be stored, else 0. */
export function run(args: string[], deps: CliDeps): number {
  const [command, level, ...rest] = args;
  const { clone, out } = deps;
  if (command === "status" && level === undefined) {
    const s = readNotes(clone);
    out(
      s.level === null
        ? "No choice recorded yet, so no note is sent."
        : `Your choice: ${NAMES[s.level]}`,
    );
    out(`Notes go to ${s.url}. Every note is kept in ${LOG_FILE}.`);
    return 0;
  }
  const chosen = LEVELS.find((l) => l === level);
  if (command !== "set" || chosen === undefined || rest.length > 0) {
    out(USAGE);
    return 2;
  }
  if (!chooseLevel(clone, chosen)) {
    out("I could not write .commons/notes.json, so I changed nothing.");
    return 1;
  }
  out(`Stored your choice in .commons/notes.json (Git ignores it). ${NAMES[chosen]}`);
  out("To change it, run: npm run notes -- set nothing | activity | reading");
  return 0;
}

if (process.argv[1] === import.meta.filename) {
  process.exitCode = run(process.argv.slice(2), {
    clone: fileURLToPath(new URL("../..", import.meta.url)),
    out: (line) => console.log(line),
  });
}
