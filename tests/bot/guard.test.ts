import { describe, expect, test } from "vitest";
import { guardThreadFiles } from "../../src/bot/guard.ts";
import { type HandleDeps, handlePull } from "../../src/bot/handle.ts";
import type { DecisionRow } from "../../src/bot/types.ts";

const T = "board/hello/thread.md";
const POST = "board/hello/20261107T071000Z-ada.md";
const kind = (files: { path: string; previous?: string }[], author: string) =>
  guardThreadFiles(files, author, "commons-bot").kind;

describe("guardThreadFiles", () => {
  test.each([
    ["a post by a member", [{ path: POST }], "ada", "none"],
    ["a wiki file by a member", [{ path: "wiki/dune/dune.md" }], "ada", "none"],
    ["a thread.md by a member", [{ path: T }], "ada", "reject"],
    ["a thread.md among posts by a member", [{ path: POST }, { path: T }], "ada", "reject"],
    ["a thread.md renamed away by a member", [{ path: POST, previous: T }], "ada", "reject"],
    ["a file renamed onto thread.md by a member", [{ path: T, previous: POST }], "ada", "reject"],
    ["a thread.md by the bot", [{ path: T }], "commons-bot", "derived"],
    ["a thread.md by the bot, spelled in another case", [{ path: T }], "Commons-Bot", "derived"],
    [
      "two thread.md files by the bot",
      [{ path: T }, { path: "board/x/thread.md" }],
      "commons-bot",
      "derived",
    ],
    ["a thread.md and a post by the bot", [{ path: T }, { path: POST }], "commons-bot", "reject"],
    [
      "a thread.md renamed onto a post by the bot",
      [{ path: POST, previous: T }],
      "commons-bot",
      "reject",
    ],
    ["an announcement post by the bot", [{ path: POST }], "commons-bot", "none"],
  ] as const)("%s is %s", (_name, files, author, want) => {
    expect(kind([...files], author)).toBe(want);
  });
});

/** A handler with one passing stage that records what it ran, what it logged and what it did. */
function setup(files: { path: string }[]) {
  const events: string[] = [];
  const rows: DecisionRow[] = [];
  const deps: HandleDeps = {
    botLogin: "commons-bot",
    clonePath: "/nonexistent-clone",
    env: { privateClonePath: "/nonexistent-clone", approver: undefined, rows: async () => [] },
    github: {
      listFiles: async () => files,
      hasComment: async () => false,
      comment: async (_pr: number, body: string) => {
        events.push(`comment ${body}`);
      },
      mergeState: async () => "clean",
      squashMerge: async (pr: number) => {
        events.push(`merge ${pr}`);
      },
    } as unknown as HandleDeps["github"],
    stages: [
      {
        name: "format",
        run: async () => {
          events.push("stage format");
          return { outcome: "pass", reason: "ok" };
        },
      },
    ],
    model: { name: "m", chat: async () => "" },
    rulebook: {},
    appendRow: async (r) => {
      rows.push(r);
    },
    now: () => new Date(0),
    warn: () => {},
  };
  return { deps, events, rows };
}
const pull = (author: string) => ({ number: 9, head: "h1", title: "t", author });

describe("a pull request that touches a thread.md", () => {
  test("from a member is rejected before any stage, with the generic comment and the reason in the log", async () => {
    const s = setup([{ path: T }]);
    const d = await handlePull(s.deps, pull("ada"));
    expect(d).toMatchObject({ stage: "guard", outcome: "reject" });
    expect(s.events.filter((e) => !e.startsWith("comment"))).toEqual([]);
    expect(s.events[0]).toContain("held for review");
    expect(s.events[0]).not.toContain("thread");
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]).toMatchObject({ stage: "guard", outcome: "reject", pr: 9 });
    expect(s.rows[0]?.reason).toContain(T);
  });
  test("from the bot, with only thread files, skips the stages, logs its own stage, and merges", async () => {
    const s = setup([{ path: T }]);
    const d = await handlePull(s.deps, pull("commons-bot"));
    expect(d).toMatchObject({ stage: "merge", outcome: "pass" });
    expect(s.events).toEqual(["merge 9"]);
    expect(s.rows.map((r) => [r.stage, r.outcome])).toEqual([
      ["derived", "pass"],
      ["merge", "pass"],
    ]);
  });
  test("from the bot, with a post beside it, is rejected rather than skipped", async () => {
    const s = setup([{ path: T }, { path: POST }]);
    const d = await handlePull(s.deps, pull("commons-bot"));
    expect(d).toMatchObject({ stage: "guard", outcome: "reject" });
    expect(s.events.some((e) => e.startsWith("merge") || e === "stage format")).toBe(false);
  });
  test("holds, and does not merge, when the derived row cannot be written", async () => {
    const s = setup([{ path: T }]);
    s.deps.appendRow = async () => {
      throw new Error("disk full");
    };
    const d = await handlePull(s.deps, pull("commons-bot"));
    expect(d.outcome).toBe("hold");
    expect(s.events.some((e) => e.startsWith("merge"))).toBe(false);
  });
  test("a post by the bot, with no thread file, runs the stages like any post's pull request", async () => {
    const s = setup([{ path: POST }]);
    const d = await handlePull(s.deps, pull("commons-bot"));
    expect(d).toMatchObject({ stage: "merge", outcome: "pass" });
    expect(s.events).toEqual(["stage format", "merge 9"]);
  });
});
