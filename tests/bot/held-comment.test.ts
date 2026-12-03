import { describe, expect, test } from "vitest";
import { type HandleDeps, handlePull } from "../../src/bot/handle.ts";
import type { DecisionRow, NamedStage } from "../../src/bot/types.ts";
import { stubGithub } from "../helpers/github.ts";

const HELD = "<!-- commons-bot:held -->";
const POST = "board/hello/20261107T071000Z-ada.md";
const pull = { number: 9, head: "h1", title: "t", author: "ada" };

const pass: NamedStage = { name: "format", run: async () => ({ outcome: "pass", reason: "ok" }) };
const firstPostHold: NamedStage = {
  name: "hold",
  run: async () => ({ outcome: "hold", reason: "first post" }),
};

/** A handler over a fake GitHub that reads each merge state in turn and keeps what the bot wrote. */
function setup(states: unknown[], stages: NamedStage[] = [pass]) {
  const comments: string[] = [];
  const merges: number[] = [];
  const rows: DecisionRow[] = [];
  let reads = 0;
  const deps: HandleDeps = {
    botLogin: "commons-bot",
    clonePath: "/nonexistent-clone",
    env: { privateClonePath: "/nonexistent-clone", approver: undefined, rows: async () => [] },
    github: stubGithub({
      listFiles: async () => [{ path: POST, status: "added", sha: "b1" }],
      hasComment: async (_pr, marker) => comments.some((c) => c.includes(marker)),
      comment: async (_pr, body) => {
        comments.push(body);
      },
      mergeState: async () => states[Math.min(reads++, states.length - 1)],
      squashMerge: async (pr) => {
        merges.push(pr);
      },
    }),
    stages,
    model: { name: "m", chat: async () => "" },
    rulebook: {},
    appendRow: async (r) => {
      rows.push(r);
    },
    now: () => new Date(0),
    warn: () => {},
  };
  return { deps, comments, merges, rows };
}

describe("the held comment", () => {
  test.each(["blocked", "unknown"])(
    "is not posted for a merge-stage hold on state %s, which is logged",
    async (state) => {
      const s = setup([state]);
      const d = await handlePull(s.deps, pull);
      expect(d).toMatchObject({ stage: "merge", outcome: "hold" });
      expect(d.reason).toContain(`"${state}"`);
      expect(s.comments).toEqual([]);
      expect(s.merges).toEqual([]);
      expect(s.rows.map((r) => [r.stage, r.outcome])).toEqual([
        ["format", "pass"],
        ["merge", "hold"],
      ]);
    },
  );
  test("is not posted on either pass of a post blocked once and clean next, which then merges", async () => {
    const s = setup(["blocked", "clean"]);
    const first = await handlePull(s.deps, pull);
    const second = await handlePull(s.deps, pull);
    expect(first).toMatchObject({ stage: "merge", outcome: "hold" });
    expect(second).toMatchObject({ stage: "merge", outcome: "pass" });
    expect(s.merges).toEqual([9]);
    expect(s.comments).toEqual([]);
  });
  test.each(["blocked", "unknown"])(
    "is not posted for the bot's own thread.md pull request held on state %s",
    async (state) => {
      const s = setup([state]);
      s.deps.github = stubGithub({
        ...s.deps.github,
        listFiles: async () => [{ path: "board/hello/thread.md", status: "modified", sha: "b1" }],
      });
      const d = await handlePull(s.deps, { ...pull, author: "commons-bot" });
      expect(d).toMatchObject({ stage: "merge", outcome: "hold" });
      expect(s.rows.map((r) => r.stage)).toEqual(["derived", "merge"]);
      expect(s.comments).toEqual([]);
    },
  );
  test.each([
    ["dirty", "dirty"],
    ["draft", "draft"],
    ["a state the bot does not know", "mystery"],
    ["an absent state", undefined],
  ])("is still posted for a merge-stage hold on %s", async (_name, state) => {
    const s = setup([state]);
    expect((await handlePull(s.deps, pull)).outcome).toBe("hold");
    expect(s.comments).toHaveLength(1);
    expect(s.comments[0]).toContain(HELD);
  });
  test("is posted when the merge call fails", async () => {
    const s = setup(["clean"]);
    s.deps.github = stubGithub({
      ...s.deps.github,
      squashMerge: async () => {
        throw new Error("HTTP 405");
      },
    });
    expect((await handlePull(s.deps, pull)).outcome).toBe("hold");
    expect(s.comments).toHaveLength(1);
  });
  test("is posted exactly once over two passes for a post the first-post hold stage holds", async () => {
    const s = setup(["clean"], [pass, firstPostHold]);
    const a = await handlePull(s.deps, pull);
    const b = await handlePull(s.deps, pull);
    expect(a).toMatchObject({ stage: "hold", outcome: "hold" });
    expect(b.outcome).toBe("hold");
    expect(s.comments).toHaveLength(1);
    expect(s.comments[0]).toContain(HELD);
    expect(s.merges).toEqual([]);
  });
  test("is posted exactly once over two passes of the first-post hold stage that follow a quiet blocked pass", async () => {
    const s = setup(["blocked"]);
    await handlePull(s.deps, pull);
    expect(s.comments).toEqual([]);
    s.deps.stages = [pass, firstPostHold];
    const a = await handlePull(s.deps, pull);
    const b = await handlePull(s.deps, pull);
    expect(a).toMatchObject({ stage: "hold", outcome: "hold" });
    expect(b).toMatchObject({ stage: "hold", outcome: "hold" });
    expect(s.comments).toHaveLength(1);
    expect(s.comments[0]).toContain(HELD);
  });
});
