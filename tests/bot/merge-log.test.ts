import { describe, expect, test } from "vitest";
import { type HandleDeps, handlePull } from "../../src/bot/handle.ts";
import type { DecisionRow } from "../../src/bot/types.ts";
import { stubGithub } from "../helpers/github.ts";

const pull = { number: 7, head: "a1b2c3d", title: "t", author: "ada" };

/** A handler whose stage passes; `failOn` names the log stage whose row cannot be written. */
function setup(failOn: string | undefined) {
  const events: string[] = [];
  const deps: HandleDeps = {
    botLogin: "commons-bot",
    github: stubGithub({
      listOpenPulls: async () => [],
      listFiles: async () => [{ path: "board/x/a.md", status: "added", sha: "b1" }],
      blob: async () => "",
      mainBoard: async () => [],
      hasComment: async () => false,
      comment: async () => {
        events.push("comment");
      },
      squashMerge: async (_pr, head) => {
        events.push(`merge ${head}`);
      },
      listComments: async () => [],
      listEvents: async () => [],
      fileText: async () => "",
      addLabel: async () => {},
      removeLabel: async () => {},
    }),
    env: { privateClonePath: "/priv", approver: undefined, rows: async () => [] },
    stages: [{ name: "first", run: async () => ({ outcome: "pass", reason: "ok" }) }],
    model: { name: "m", chat: async () => "" },
    rulebook: {},
    clonePath: "/nonexistent-clone",
    appendRow: async (row: DecisionRow) => {
      if (row.stage === failOn) throw new Error("disk full");
      events.push(`row ${row.stage} ${row.outcome}`);
    },
    now: () => new Date(0),
    warn: () => {},
  };
  return { deps, events };
}

describe("the merge row", () => {
  test("is written before the merge, so a merge is never unlogged", async () => {
    const s = setup(undefined);
    const d = await handlePull(s.deps, pull);
    expect(d).toMatchObject({ stage: "merge", outcome: "pass" });
    expect(s.events).toEqual(["row first pass", "row merge pass", "merge a1b2c3d"]);
  });
  test("holds the pull request without merging when the stages' rows were written but the merge row cannot be", async () => {
    const s = setup("merge");
    const d = await handlePull(s.deps, pull);
    expect(d).toMatchObject({ stage: "merge", outcome: "hold" });
    expect(d.reason).toContain("disk full");
    expect(s.events).toEqual(["row first pass", "comment"]);
  });
});

describe("the repo reader a stage gets", () => {
  test("can read blobs and main's board, and cannot merge or comment", async () => {
    const s = setup(undefined);
    let keys: string[] = [];
    s.deps.stages = [
      {
        name: "spy",
        run: async (ctx) => {
          keys = Object.keys(ctx.repo);
          return { outcome: "pass", reason: "ok" };
        },
      },
    ];
    await handlePull(s.deps, pull);
    expect(keys.sort()).toEqual(["blob", "mainBoard"]);
  });
});

describe("the scope refusal's row", () => {
  const outside = { path: ".github/x.yml", status: "modified", sha: "b2" };
  test("is a reject when its row is written", async () => {
    const s = setup(undefined);
    s.deps.github.listFiles = async () => [outside];
    const d = await handlePull(s.deps, pull);
    expect(d).toMatchObject({ stage: "scope", outcome: "reject" });
    expect(s.events).toEqual(["row scope reject", "comment"]);
  });
  test("is a hold, not a reject, when its row cannot be written", async () => {
    const s = setup("scope");
    s.deps.github.listFiles = async () => [outside];
    const d = await handlePull(s.deps, pull);
    expect(d).toMatchObject({ stage: "scope", outcome: "hold" });
    expect(d.reason).toContain("disk full");
    expect(s.events).toEqual(["comment"]);
  });
});
