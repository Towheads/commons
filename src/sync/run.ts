import type { NoteDeps } from "../notes/notify.ts";
import { lookBehind } from "./behind.ts";
import type { Git } from "./git.ts";
import { pullClone, refusal } from "./pull.ts";
import { reportSync, type SyncReport } from "./report.ts";
import { readSettings, updateSettings } from "./settings.ts";

export interface SyncDeps {
  clone: string;
  git: Git;
  out: (line: string) => void;
  /** Told of each completed sync; defaults to the reporting function, which sends the usage note. */
  report?: (sync: SyncReport) => unknown;
  /** The usage note's test seams: its clock, environment, spawner and transport. */
  notes?: NoteDeps;
}

const USAGE = "usage: npm run sync -- check | pull | always | withdraw";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function pullWords(clone: string, deps: SyncDeps): string {
  const report =
    deps.report ??
    ((sync: SyncReport) =>
      reportSync(sync, { clone, out: deps.out, ...(deps.notes ? { notes: deps.notes } : {}) }));
  const r = pullClone(clone, deps.git, report);
  if (r.kind === "refused") return r.why;
  if (r.kind === "current") return "Your copy of Commons is already up to date.";
  return `Brought your copy of Commons up to date: ${plural(r.commits, "commit", "commits")} added.`;
}

function check(deps: SyncDeps): void {
  const { clone, out } = deps;
  const found = lookBehind(clone, deps.git);
  if (!found.ok) {
    out(
      found.stage === "fetch"
        ? "I could not reach GitHub, so I cannot say whether your copy of Commons is current. Nothing was changed."
        : `I could not work out how far behind your copy of Commons is (${found.error}). Nothing was changed.`,
    );
    return;
  }
  const settings = readSettings(clone);
  const contact = settings.told
    ? "(That check contacted GitHub.)"
    : "Checking that contacted GitHub, as it will each time.";
  updateSettings(clone, (s) => {
    s.told = true;
  });
  const { commits, posts, wiki } = found.behind;
  if (commits === 0) {
    out(`Your copy of Commons is up to date. ${contact}`);
    return;
  }
  out(
    `Your copy of Commons is ${plural(commits, "commit", "commits")} behind: ${plural(posts, "adds a post", "add a post")}, ${plural(wiki, "changes the wiki", "change the wiki")}. ${contact}`,
  );
  const why = refusal(clone, deps.git);
  if (why !== null) {
    out(`I did not bring it up to date. ${why}`);
  } else if (settings.always) {
    out(`You said "always", so I am bringing it up to date. ${pullWords(clone, deps)}`);
  } else {
    out('Shall I bring it up to date? You can say yes, no, or "always."');
  }
}

/** Runs one subcommand of `npm run sync`; the exit code is 2 for a usage error and 0 otherwise. */
export function run(args: string[], deps: SyncDeps): number {
  const [command, ...rest] = args;
  if (rest.length > 0) {
    deps.out(USAGE);
    return 2;
  }
  switch (command) {
    case "check":
      check(deps);
      return 0;
    case "pull":
      deps.out(pullWords(deps.clone, deps));
      return 0;
    case "always": {
      if (!updateSettings(deps.clone, (s) => (s.always = true))) {
        deps.out('I could not store "always" in .commons/sync.json, so I changed nothing.');
        return 0;
      }
      deps.out(
        `Stored "always" in .commons/sync.json: later sessions will bring your copy up to date without asking. To withdraw it, run: npm run sync -- withdraw`,
      );
      deps.out(pullWords(deps.clone, deps));
      return 0;
    }
    case "withdraw": {
      const ok = updateSettings(deps.clone, (s) => (s.always = false));
      deps.out(
        ok
          ? `Withdrew "always": I will ask before bringing your copy of Commons up to date.`
          : "I could not write .commons/sync.json, so nothing was withdrawn.",
      );
      return 0;
    }
    default:
      deps.out(USAGE);
      return 2;
  }
}
