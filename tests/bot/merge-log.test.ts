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
      mergeState: async () => "clean",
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

describe("the merge state read before the merge", () => {
  /** A setup whose GitHub reports `state` and records the update-branch call. */
  function withState(state: unknown) {
    const s = setup(undefined);
    s.deps.github.mergeState = async () => {
      s.events.push("read state");
      return state;
    };
    s.deps.github.updateBranch = async (pr, head) => {
      s.events.push(`update ${pr} ${head}`);
    };
    return s;
  }
  test("a branch that is behind is updated at the decided head: an update row, no merge, no held comment", async () => {
    const s = withState("behind");
    const d = await handlePull(s.deps, pull);
    expect(d).toMatchObject({ stage: "update", outcome: "pass" });
    expect(s.events).toEqual([
      "row first pass",
      "read state",
      "update 7 a1b2c3d",
      "row update pass",
    ]);
  });
  test("a refused update is a logged hold naming the refusal, with the held comment", async () => {
    const s = withState("behind");
    s.deps.github.updateBranch = async () => {
      throw new Error("GitHub PUT /pulls/7/update-branch: HTTP 422 not allowed");
    };
    const rows: DecisionRow[] = [];
    const append = s.deps.appendRow;
    s.deps.appendRow = async (r) => {
      rows.push(r);
      await append(r);
    };
    const d = await handlePull(s.deps, pull);
    expect(d).toMatchObject({ stage: "merge", outcome: "hold" });
    expect(d.reason).toContain("HTTP 422");
    expect(rows.at(-1)).toMatchObject({ stage: "merge", outcome: "hold", reason: d.reason });
    expect(s.events.some((e) => e.startsWith("merge "))).toBe(false);
  });
  test.each(["blocked", "dirty", "draft", "unknown", "", undefined])(
    "state %j is held before any merge call, and the hold row names it",
    async (state) => {
      const s = withState(state);
      const rows: DecisionRow[] = [];
      const append = s.deps.appendRow;
      s.deps.appendRow = async (r) => {
        rows.push(r);
        await append(r);
      };
      const d = await handlePull(s.deps, pull);
      expect(d).toMatchObject({ stage: "merge", outcome: "hold" });
      expect(rows.at(-1)).toMatchObject({ stage: "merge", outcome: "hold", reason: d.reason });
      expect(d.reason).toContain(
        state === undefined ? "absent" : state === "" ? "empty" : `"${state}"`,
      );
      expect(s.events.some((e) => e.startsWith("merge ") || e.startsWith("update "))).toBe(false);
      const quiet = state === "blocked" || state === "unknown";
      expect(s.events.includes("comment")).toBe(!quiet);
    },
  );
  test("the bot's own thread.md pull request goes through the same gate", async () => {
    const s = withState("behind");
    s.deps.github.listFiles = async () => [
      { path: "board/x/thread.md", status: "modified", sha: "b1" },
    ];
    const d = await handlePull(s.deps, { ...pull, author: "commons-bot" });
    expect(d).toMatchObject({ stage: "update", outcome: "pass" });
    expect(s.events.some((e) => e.startsWith("merge "))).toBe(false);
    expect(s.events).toContain("update 7 a1b2c3d");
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
