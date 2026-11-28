import { describe, expect, test } from "vitest";
import { GithubError } from "../../src/bot/github-util.ts";
import { gatedMerge } from "../../src/bot/merge-gate.ts";
import { stubGithub } from "../helpers/github.ts";

/** A GitHub that reports each state in turn (the last one again) and records every write. */
function setup(states: unknown[], updateError?: Error) {
  const calls: string[] = [];
  let reads = 0;
  const github = stubGithub({
    mergeState: async () => {
      calls.push("read");
      return states[Math.min(reads++, states.length - 1)];
    },
    updateBranch: async (pr, head) => {
      calls.push(`update ${pr} ${head}`);
      if (updateError !== undefined) throw updateError;
    },
    squashMerge: async (pr, head) => {
      calls.push(`merge ${pr} ${head}`);
    },
  });
  return { github, calls };
}

describe("the merge gate", () => {
  test.each(["clean", "has_hooks", "unstable"])(
    "merges at the head when the state is %s",
    async (s) => {
      const g = setup([s]);
      expect(await gatedMerge(g.github, 4, "h1")).toEqual({ kind: "merged" });
      expect(g.calls).toEqual(["read", "merge 4 h1"]);
    },
  );
  test("updates the branch at the decided head, and does not merge, when the state is behind", async () => {
    const g = setup(["behind"]);
    const r = await gatedMerge(g.github, 4, "h1");
    expect(r.kind).toBe("updated");
    expect(g.calls).toEqual(["read", "update 4 h1"]);
  });
  test("holds a branch that is behind, without updating it, when update is false", async () => {
    const g = setup(["behind"]);
    const r = await gatedMerge(g.github, 4, "h1", { update: false });
    expect(r).toMatchObject({ kind: "hold", reason: expect.stringContaining('"behind"') });
    expect(g.calls).toEqual(["read"]);
  });
  test.each([403, 422])(
    "holds, naming the refusal, when GitHub refuses the update with %s",
    async (status) => {
      const g = setup(
        ["behind"],
        new GithubError(`GitHub PUT /pulls/4/update-branch: HTTP ${status} no`, status),
      );
      const r = await gatedMerge(g.github, 4, "h1");
      expect(r).toMatchObject({ kind: "hold", reason: expect.stringContaining(`HTTP ${status}`) });
      expect(g.calls).toEqual(["read", "update 4 h1"]);
    },
  );
  test.each(["blocked", "dirty", "draft", "unknown", "", undefined, 5, "queued"])(
    "holds and makes no write when the state is %j",
    async (s) => {
      const g = setup([s]);
      expect((await gatedMerge(g.github, 4, "h1")).kind).toBe("hold");
      expect(g.calls).toEqual(["read"]);
    },
  );
  test("runs beforeMerge between the read and the merge; a failure there means no merge", async () => {
    const g = setup(["clean"]);
    await gatedMerge(g.github, 4, "h1", { beforeMerge: async () => void g.calls.push("before") });
    expect(g.calls).toEqual(["read", "before", "merge 4 h1"]);
    const f = setup(["clean"]);
    const r = await gatedMerge(f.github, 4, "h1", {
      beforeMerge: async () => {
        throw new Error("disk full");
      },
    });
    expect(r).toEqual({ kind: "hold", reason: "disk full" });
    expect(f.calls).toEqual(["read"]);
  });
  test("lets a merge GitHub refuses throw to the caller", async () => {
    const g = setup(["clean"]);
    g.github.squashMerge = async () => {
      throw new Error("HTTP 405");
    };
    await expect(gatedMerge(g.github, 4, "h1")).rejects.toThrow("HTTP 405");
  });
  test("reads an unknown state again, up to unknownReads times, then applies the table", async () => {
    const a = setup(["unknown", "unknown", "clean"]);
    const pauses: number[] = [];
    const opts = { unknownReads: 3, pause: async () => void pauses.push(1) };
    expect(await gatedMerge(a.github, 4, "h1", opts)).toEqual({ kind: "merged" });
    expect(pauses).toHaveLength(2);
    const b = setup(["unknown"]);
    expect((await gatedMerge(b.github, 4, "h1", opts)).kind).toBe("hold");
    expect(b.calls.filter((c) => c === "read")).toHaveLength(4);
    const c = setup(["blocked", "clean"]);
    expect((await gatedMerge(c.github, 4, "h1", opts)).kind).toBe("hold");
  });
});

describe("the merge gate's waiting flag", () => {
  test.each([
    ["blocked", true],
    ["unknown", true],
    ["dirty", false],
    ["draft", false],
    ["mystery", false],
    [undefined, false],
  ])("on a hold for state %j is %j", async (state, waiting) => {
    const r = await gatedMerge(setup([state]).github, 4, "h1");
    expect(r.kind).toBe("hold");
    expect("waiting" in r && r.waiting === true).toBe(waiting);
  });
});
