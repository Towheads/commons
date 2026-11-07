import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { RECORD_STATES, type RecordState, recordState } from "../../src/bot/quarantine.ts";
import type { Stage } from "../../src/bot/types.ts";
import { botDirs } from "../helpers/bot.ts";
import { comments, merge, merges, postComment } from "../helpers/botrun.ts";
import { commandRun, filesJson, inline, type Setup } from "../helpers/commands.ts";

const dir = (clone: string) => join(clone, "quarantine");
interface RecordCase {
  name: string;
  author: string;
  setup: Setup;
  state: RecordState;
}
/** Every state a login's record can be in. A state added to RECORD_STATES with no row fails. */
const RECORDS: RecordCase[] = [
  { name: "no record", author: "ada", setup: {}, state: "clear" },
  {
    name: "no quarantine folder",
    author: "ada",
    setup: { prepare: (c) => rmSync(dir(c), { recursive: true }) },
    state: "clear",
  },
  {
    name: "another login's record",
    author: "ada",
    setup: { quarantined: ["bob"] },
    state: "clear",
  },
  { name: "a login GitHub cannot have", author: "a/../b", setup: {}, state: "clear" },
  { name: "a record", author: "ada", setup: { quarantined: ["ada"] }, state: "quarantined" },
  {
    name: "an empty record file",
    author: "ada",
    setup: { prepare: (c) => writeFileSync(join(dir(c), "ada.json"), "") },
    state: "quarantined",
  },
  {
    name: "the login in mixed case",
    author: "Ada",
    setup: { quarantined: ["ada"] },
    state: "quarantined",
  },
  {
    name: "a record that cannot be read",
    author: "ada",
    setup: {
      prepare: (c) => {
        rmSync(dir(c), { recursive: true });
        writeFileSync(dir(c), "not a folder");
      },
    },
    state: "unreadable",
  },
];
/** Every shape of change a pull request can have: the scope decides it only for a clear login. */
const SHAPES = [
  { name: "a post", paths: ["board/hello/20261107T071000Z-ada.md"], inScope: true },
  { name: "a wiki change", paths: ["wiki/topic/page.md"], inScope: true },
  {
    name: "a change outside board/ and wiki/",
    paths: [".github/workflows/check.yml"],
    inScope: false,
  },
  { name: "a post and a change outside", paths: ["board/h/p.md", "README.md"], inScope: false },
];

describe("the quarantine record's states", () => {
  test("the table has a row for every state, and only states the code knows", () => {
    expect([...new Set(RECORDS.map((r) => r.state))].sort()).toEqual([...RECORD_STATES].sort());
  });
  test.each(RECORDS)("recordState reads $name as $state", async ({ author, setup, state }) => {
    const dirs = botDirs();
    mkdirSync(dir(dirs.clone), { recursive: true });
    for (const l of setup.quarantined ?? [])
      writeFileSync(join(dir(dirs.clone), `${l}.json`), "{}\n");
    setup.prepare?.(dirs.clone);
    expect(await recordState(dirs.clone, author)).toBe(state);
  });
});

describe("a pull request, by the state of its author's record and the shape of the change", () => {
  const cases = RECORDS.flatMap((rec) => SHAPES.map((shape) => ({ rec, shape })));
  test.each(cases)("$rec.name, $shape.name", async ({ rec, shape }) => {
    let stageRan = false;
    const stage: Stage = async () => {
      stageRan = true;
      return { outcome: "pass", reason: "ok" };
    };
    const pulls = inline("GET", "/pulls?state=open&per_page=100&page=1", 200, [
      {
        number: 7,
        title: "Add a post",
        state: "open",
        user: { login: rec.author },
        head: { sha: "a1b2c3d", ref: "ada-post" },
        base: { ref: "main" },
      },
    ]);
    const r = await commandRun(
      [
        pulls,
        filesJson(7, shape.paths),
        comments(7, "comments-empty.json"),
        postComment(7),
        merge(7),
      ],
      { ...rec.setup, stage },
    );
    const outcomes = r.rows.map((l) => [l.stage, l.outcome]);
    const askedFiles = r.calls.some((c) => c.url.includes("/files"));
    if (rec.state === "quarantined") {
      expect(outcomes).toEqual([["quarantine", "quarantine"]]);
    } else if (rec.state === "unreadable") {
      expect(outcomes).toEqual([]);
      expect(r.posted).toEqual([]);
    }
    if (rec.state !== "clear") {
      expect(stageRan).toBe(false);
      expect(askedFiles).toBe(false);
      expect(merges(r.calls)).toEqual([]);
    } else if (shape.inScope) {
      expect(stageRan).toBe(true);
      expect(merges(r.calls)).toHaveLength(1);
    } else {
      expect(outcomes[0]).toEqual(["scope", "reject"]);
      expect(stageRan).toBe(false);
      expect(merges(r.calls)).toEqual([]);
    }
  });
});
