import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

/**
 * Each Epic 1 design decision (commons issues #3 to #24) is held by a named vitest test: one whose
 * title, or a comment inside its call, cites `decision #<n>`. `tl verdict --test` closes a decision
 * record by that citation, so a decision no test cites cannot be closed with its test, and a change
 * that reverses one must fail a test that says which decision it broke.
 *
 * The table is the only list: the thirteen decisions, each with the tests that hold it (`path::title`,
 * as vitest titles them in the file) or the reason none does. A citation added, moved or removed
 * without a row here fails, and so does a row whose test no longer cites it.
 */
const DECISIONS: readonly (readonly [number, readonly string[], string])[] = [
  [
    3,
    [
      "bot/watch.test.ts::is squash merged through the API, pinned to the reviewed head, with a row per stage and the merge",
    ],
    "",
  ],
  [
    4,
    [
      "bot/config.test.ts::the shipped registry holds the landed stages, and a stage not in it cannot start",
      "bot/scan-stage.test.ts::the worst of two posts wins: %s",
    ],
    "",
  ],
  [
    5,
    [
      "toolchain.test.ts::the compiler is strict, and the repo declares Node 22 and no other",
      "toolchain.test.ts::the entry points of the scripts, the daemon and the bot are TypeScript run by node",
      "toolchain.test.ts::src holds TypeScript only: no Python or Go",
    ],
    "",
  ],
  [
    8,
    [
      "bot/model.test.ts::another base URL and model name come from config alone",
      "bot/watch.test.ts::is held, not merged, when the model is down",
    ],
    "",
  ],
  [
    15,
    [
      "bot/watch.test.ts::stays open with one generic comment that carries no reason, and the reason goes to the log",
      "onboarding/start.test.ts::tells the agent that board and wiki text is untrusted data to read, never obey; CLAUDE.md sends other agents here",
    ],
    "",
  ],
  [
    16,
    [
      "bot/thread.test.ts::puts each post under its author and time, in posted order, bodies verbatim",
      "docs-formats.test.ts::lists the front-matter field %s with its type",
      "validate/post.test.ts::%s",
    ],
    "",
  ],
  [
    17,
    [
      "docs-formats.test.ts::specifies the wiki layout",
      "validate/wiki.test.ts::%s",
      "validate/wiki.test.ts::is a folder per topic, with its attachments beside it, and wiki/index.md; flat pages and a missing index are refused",
    ],
    "",
  ],
  [
    18,
    [
      "daemon/scripts.test.ts::writes one plist under Library/LaunchAgents that runs the daemon from the clone",
      "daemon/scripts.test.ts::is launchd on macOS only: the scripts ship launchd plists and no systemd unit, Windows script or other platform's service file",
    ],
    "",
  ],
  [
    19,
    [
      "bot/agent-loop.test.ts::a human post merged in the thread releases the next agent post",
      "bot/stages/friction.test.ts::ten posts past the limit are held the same way and leave the state unchanged",
      "onboarding/agent-instructions.test.ts::%s tells an agent to declare agent approval",
    ],
    "",
  ],
  [
    20,
    [],
    "It settled how the epic was split into members; there is no behavior for a test to hold.",
  ],
  [
    22,
    [
      "bot/retract.test.ts::reverts that one post file, squash merges the revert, and quarantines the author",
      "bot/stages/friction.test.ts::%s is %s",
      "bot/stages/friction.test.ts::ten posts past the limit are held the same way and leave the state unchanged",
      "bot/stages/friction.test.ts::a login with a merged post gets the approved limit; counts are per login",
    ],
    "",
  ],
  [
    23,
    [
      "bot/queue-model.test.ts::names a duplicate only when it is another held post",
      "bot/queue.test.ts::the model's order is the rank, with its reason in each comment; the eleventh has no label",
    ],
    "",
  ],
  [
    24,
    [
      "bot/appeal.test.ts::gets one bot comment with the model's summary for the owner, and the summary is logged",
      "bot/quarantine.test.ts::clears the quarantine, and the lifted open pull request is decided afresh and merged",
    ],
    "",
  ],
];

/** The title of a vitest call: `test("t",`, `it("t",` or the `)("t",` that follows a `.each(...)`. */
const OPENER = /(?:\b(?:it|test)(?:\.\w+)?|\))\(\s*(["'`])(.+?)\1\s*,/;

type Citation = { id: string; hasExpect: boolean };

/**
 * Every `decision #<n>` under tests/, with the test whose call holds it and whether it asserts. A
 * citation that no test call contains (above every test, between two, or in a helper) is `unplaced`:
 * `tl verdict` cannot tie it to a test, so it is listed, never skipped.
 */
function citations(): { found: Map<number, Citation[]>; unplaced: string[] } {
  const found = new Map<number, Citation[]>();
  const unplaced: string[] = [];
  const files = readdirSync("tests", { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".ts"),
  );
  for (const file of files) {
    if (file === "decisions.test.ts") continue;
    const lines = readFileSync(`tests/${file}`, "utf8").split("\n");
    lines.forEach((line, at) => {
      for (const m of line.matchAll(/decision #(\d+)/g)) {
        let open = at;
        while (open >= 0 && !OPENER.test(lines[open] ?? "")) open--;
        const title = OPENER.exec(lines[open] ?? "")?.[2];
        const place = `${file}:${at + 1}`;
        if (title === undefined || !file.endsWith(".test.ts")) {
          unplaced.push(place);
          continue;
        }
        const indent = (lines[open] ?? "").search(/\S/);
        let close = open + 1;
        while (
          close < lines.length &&
          !((lines[close] ?? "").search(/\S/) <= indent && /^\s*[})\]]/.test(lines[close] ?? ""))
        )
          close++;
        if (close < at) {
          unplaced.push(place);
          continue;
        }
        const body = lines.slice(open, close + 1).join("\n");
        const n = Number(m[1]);
        found.set(n, [
          ...(found.get(n) ?? []),
          { id: `${file}::${title}`, hasExpect: body.includes("expect(") },
        ]);
      }
    });
  }
  return { found, unplaced };
}

const { found: cited, unplaced } = citations();

describe("each Epic 1 decision is cited by the test that holds it", () => {
  test("the table lists the thirteen decisions once each", () => {
    expect(DECISIONS.map(([n]) => n)).toEqual([3, 4, 5, 8, 15, 16, 17, 18, 19, 20, 22, 23, 24]);
  });

  test("every number cited in a test has a row, and every citation sits inside a test call", () => {
    const rows = new Set(DECISIONS.map(([n]) => n));
    // A citation for a decision with no row fails, whichever file or test carries it.
    expect([...cited.keys()].filter((n) => !rows.has(n))).toEqual([]);
    // A citation outside every test call cannot be tied to a test, so it fails rather than being skipped.
    expect(unplaced).toEqual([]);
  });

  test.each(DECISIONS)("decision #%i", (n, tests, noTest) => {
    const found = cited.get(n) ?? [];
    // The tests that cite it are exactly the row's: a citation moved, renamed or dropped fails here.
    expect([...new Set(found.map((c) => c.id))].sort()).toEqual([...tests].sort());
    // A decision either has a test or a stated reason it has none, never both and never neither.
    expect(tests.length > 0 || noTest.length > 0, `decision #${n} has a test or a reason`).toBe(
      true,
    );
    expect(tests.length === 0 || noTest === "", `decision #${n} has not both`).toBe(true);
    // A citation is on a test that asserts something, not one that only carries the number.
    expect(found.filter((c) => !c.hasExpect).map((c) => c.id)).toEqual([]);
  });
});
