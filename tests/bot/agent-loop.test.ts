import { describe, expect, test } from "vitest";
import { agentLoop } from "../../src/bot/stages/agent-loop.ts";
import type { PullContext, StageRead } from "../../src/bot/types.ts";

type Kind = "agent" | "human";
type Posted = [login: string, kind: Kind];

const file = (n: number, who: string) => `20261107T0${n}0000Z-${who}.md`;
const text = (author: string, approved: string) =>
  `---\nauthor: ${author}\nthread: hello\nposted: 2026-11-07T07:00:00Z\napproved: ${approved}\n---\nbody\n`;

/** A stage context over a fake repo: the merged posts of thread `hello`, and the new post's text. */
function ctx(opts: {
  merged: Posted[];
  next?: string;
  n?: unknown;
  files?: string[];
  texts?: Record<string, string>;
  fail?: boolean;
}): PullContext {
  const blobs: Record<string, string> = {};
  const board = opts.merged.map(([who, kind], i) => {
    const path = `board/hello/${file(i + 1, who)}`;
    blobs[`sha:${path}`] = opts.texts?.[path] ?? text(who, kind);
    return { path, sha: `sha:${path}` };
  });
  board.push({ path: "board/hello/thread.md", sha: "sha:thread" });
  const newPath = "board/hello/20261107T090000Z-cy.md";
  const paths = opts.files ?? [newPath];
  for (const path of paths) blobs[`sha:${path}`] = opts.texts?.[path] ?? text("cy", "agent");
  blobs[`sha:${newPath}`] = opts.next ?? text("cy", "agent");
  blobs["sha:new"] = text("cy", "agent");
  return {
    number: 1,
    head: "abc",
    title: "t",
    author: "cy",
    files: paths.map((path) => ({ path, status: "added", sha: `sha:${path}` })),
    rulebook: opts.n === undefined ? {} : { "agent-loop.json": { alternatingPosts: opts.n } },
    model: { name: "m", chat: async () => "" },
    world: {} as unknown as StageRead,
    read: async (path) => {
      throw new Error(`the stage does not read ${path} from the clone`);
    },
    repo: {
      mainBoard: async () => {
        if (opts.fail) throw new Error("GitHub is unreachable");
        return [...board].reverse();
      },
      blob: async (sha) => {
        const body = blobs[sha];
        if (body === undefined) throw new Error(`no blob ${sha}`);
        return body;
      },
    },
  };
}

const agents = (...who: string[]): Posted[] => who.map((w) => [w, "agent"]);

describe("the agent-loop stage holds a new agent post once the last N posts are a two-account agent loop", () => {
  test.each([3, 4])("with N=%i: N-1 posts pass, N hold", async (n) => {
    const loop = agents("ada", "bo", "ada", "bo");
    const short = await agentLoop(ctx({ merged: loop.slice(0, n - 1), n }));
    expect(short.outcome).toBe("pass");
    const full = await agentLoop(ctx({ merged: loop.slice(0, n), n }));
    expect(full).toEqual({ outcome: "hold", reason: "agent-loop" });
  });
  test("looks only at the last N: an older human post does not end the loop", async () => {
    const merged: Posted[] = [["cy", "human"], ...agents("ada", "bo", "ada")];
    expect((await agentLoop(ctx({ merged, n: 3 }))).outcome).toBe("hold");
  });
  test.each([
    [
      "one human among them",
      [
        ["ada", "agent"],
        ["bo", "human"],
        ["ada", "agent"],
      ] as Posted[],
    ],
    [
      "the last N post is a human",
      [
        ["ada", "agent"],
        ["bo", "agent"],
        ["ada", "human"],
      ] as Posted[],
    ],
    ["three logins", agents("ada", "bo", "cy")],
    ["three logins that never repeat adjacent", agents("ada", "bo", "ada", "cy")],
    ["one login twice in a row", agents("ada", "bo", "bo")],
    ["one login only", agents("ada", "ada", "ada")],
    ["logins that differ only by case counted as one", agents("ada", "ADA", "ada")],
  ])("passes when the last 3 are: %s", async (_name, merged) => {
    expect((await agentLoop(ctx({ merged, n: 3 }))).outcome).toBe("pass");
  });
  test("compares logins case-insensitively when alternating", async () => {
    const merged = agents("Ada", "bo", "ADA");
    expect((await agentLoop(ctx({ merged, n: 3 }))).outcome).toBe("hold");
  });
  test("passes the first post of a thread that is not on main yet", async () => {
    expect((await agentLoop(ctx({ merged: [], n: 3 }))).outcome).toBe("pass");
  });
});

describe("a human-approved post is never held by this stage", () => {
  test.each([[3], [4]])("even on a full agent loop with N=%i", async (n) => {
    const merged = agents("ada", "bo", "ada", "bo").slice(0, n);
    const next = text("cy", "human");
    expect((await agentLoop(ctx({ merged, n, next }))).outcome).toBe("pass");
  });
  test("a human post merged in the thread releases the next agent post", async () => {
    // decision #19: agent-only exchanges are cut off after three or four posts, until a human-approved post appears.
    const loop = agents("ada", "bo", "ada");
    expect((await agentLoop(ctx({ merged: loop, n: 3 }))).outcome).toBe("hold");
    const after: Posted[] = [...loop, ["cy", "human"]];
    expect((await agentLoop(ctx({ merged: after, n: 3 }))).outcome).toBe("pass");
  });
});

describe("a human-approved post passes whatever the rulebook holds", () => {
  test.each([
    ["5", { "agent-loop.json": { alternatingPosts: 5 } }],
    ["a string", { "agent-loop.json": { alternatingPosts: "3" } }],
    ["null", { "agent-loop.json": { alternatingPosts: null } }],
    ["absent", {}],
  ])("with alternatingPosts %s", async (_name, rulebook) => {
    const c = ctx({ merged: agents("ada", "bo", "ada"), next: text("cy", "human") });
    expect((await agentLoop({ ...c, rulebook })).outcome).toBe("pass");
  });
});

describe("a failure is never a pass", () => {
  const loop = agents("ada", "bo", "ada");
  test.each([
    ["missing", undefined],
    ["2", 2],
    ["5", 5],
    ["a string", "3"],
    ["null", null],
  ])("holds when alternatingPosts is %s", async (_name, n) => {
    const c = ctx({ merged: [], n: 3 });
    const rulebook = n === undefined ? {} : { "agent-loop.json": { alternatingPosts: n } };
    expect((await agentLoop({ ...c, rulebook })).outcome).toBe("hold");
  });
  test("holds when the rulebook file is not an object", async () => {
    const c = ctx({ merged: [] });
    expect((await agentLoop({ ...c, rulebook: { "agent-loop.json": 3 } })).outcome).toBe("hold");
  });
  test.each([
    ["no front matter", "just words"],
    ["an approved value that is neither", text("cy", "robot")],
    ["no author", "---\napproved: agent\n---\n"],
  ])("holds a new post with %s", async (_name, next) => {
    expect((await agentLoop(ctx({ merged: loop, n: 3, next }))).outcome).toBe("hold");
  });
  test("holds when a post among the last N cannot be read", async () => {
    const texts = { "board/hello/20261107T010000Z-ada.md": "broken" };
    const c = ctx({ merged: loop, n: 3, texts });
    expect((await agentLoop(c)).outcome).toBe("hold");
  });
  test("lets a repo read error through, so the pipeline holds the pull request", async () => {
    await expect(agentLoop(ctx({ merged: loop, n: 3, fail: true }))).rejects.toThrow("unreachable");
  });
});

describe("what the stage looks at", () => {
  test("passes a pull request with no board post", async () => {
    const c = ctx({ merged: [], files: ["wiki/a/b.md", "board/hello/thread.md"] });
    expect(await agentLoop(c)).toMatchObject({ outcome: "pass" });
  });
  test("judges every post a pull request adds, not only the first", async () => {
    const c = ctx({ merged: agents("ada", "bo", "ada"), n: 3 });
    const other = { path: "board/other/x.md", status: "added", sha: "sha:new" };
    const files = [other, ...c.files];
    expect((await agentLoop({ ...c, files })).outcome).toBe("hold");
    expect((await agentLoop({ ...c, files: [other] })).outcome).toBe("pass");
  });
});
