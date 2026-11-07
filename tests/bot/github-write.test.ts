import { describe, expect, test } from "vitest";
import { createGithub } from "../../src/bot/github.ts";

type Reply = { status: number; body: unknown };
/** A fetch that answers each call with the next reply, and records method, URL and body. */
function serve(replies: Reply[]) {
  const seen: { method: string; url: string; body: unknown }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const r = replies[seen.length] ?? { status: 500, body: {} };
    seen.push({
      method: init?.method ?? "GET",
      url: String(input),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  return { gh: createGithub("Towheads/commons", "t", fetchFn), seen };
}
const ok = (body: unknown): Reply => ({ status: 200, body });

describe("the GitHub client's write side", () => {
  test("login is the token owner's", async () => {
    const s = serve([ok({ login: "commons-bot" })]);
    expect(await s.gh.login()).toBe("commons-bot");
    expect(s.seen[0]?.url).toBe("https://api.github.com/user");
  });
  test("readFile decodes the contents and asks once per blob", async () => {
    const content = Buffer.from("héllo\n").toString("base64");
    const s = serve([ok({ content })]);
    expect(await s.gh.readFile("board/x/a.md", "c1", "b1")).toBe("héllo\n");
    expect(await s.gh.readFile("board/x/a.md", "c2", "b1")).toBe("héllo\n");
    expect(s.seen).toHaveLength(1);
  });
  test("tree refuses a truncated listing", async () => {
    const s = serve([ok({ tree: [], truncated: true })]);
    await expect(s.gh.tree("c1")).rejects.toThrow("truncated");
  });
  test("branchExists is false on 404 and throws on any other failure", async () => {
    expect(await serve([{ status: 404, body: {} }]).gh.branchExists("b")).toBe(false);
    expect(await serve([ok({})]).gh.branchExists("b")).toBe(true);
    await expect(serve([{ status: 500, body: {} }]).gh.branchExists("b")).rejects.toThrow("500");
  });
  test("setBranch moves an existing branch by force, and creates a missing one", async () => {
    const moved = serve([ok({})]);
    await moved.gh.setBranch("bot/x", "c1");
    expect(moved.seen.map((c) => [c.method, c.body])).toEqual([
      ["PATCH", { sha: "c1", force: true }],
    ]);
    const made = serve([{ status: 422, body: {} }, ok({})]);
    await made.gh.setBranch("bot/x", "c1");
    expect(made.seen[1]).toMatchObject({
      method: "POST",
      body: { ref: "refs/heads/bot/x", sha: "c1" },
    });
    await expect(serve([{ status: 500, body: {} }]).gh.setBranch("b", "c")).rejects.toThrow("500");
  });
  test("putFile sends base64 content to the branch, with the old blob when there is one", async () => {
    const s = serve([ok({}), ok({})]);
    await s.gh.putFile("bot/x", "board/x/thread.md", "hi", "msg", "old");
    await s.gh.putFile("bot/x", "board/x/new.md", "hi", "msg");
    expect(s.seen[0]?.body).toEqual({
      message: "msg",
      branch: "bot/x",
      content: "aGk=",
      sha: "old",
    });
    expect(s.seen[1]?.body).not.toHaveProperty("sha");
  });
  test("firstAuthor is the author of the pull request of the oldest commit on the path", async () => {
    const s = serve([
      ok([{ sha: "new" }, { sha: "old" }]),
      ok([{ number: 12, user: { login: "travis" } }]),
    ]);
    expect(await s.gh.firstAuthor("wiki/dune")).toEqual({ login: "travis", pull: 12 });
    expect(s.seen[1]?.url).toContain("/commits/old/pulls");
  });
  test("firstAuthor refuses a path with no commit or no pull request", async () => {
    await expect(serve([ok([])]).gh.firstAuthor("wiki/x")).rejects.toThrow("no commit");
    await expect(serve([ok([{ sha: "a" }]), ok([])]).gh.firstAuthor("wiki/x")).rejects.toThrow(
      "no pull request",
    );
  });
  test("openBranchPull returns the number, 0 when the branch already has one, and throws otherwise", async () => {
    expect(
      await serve([{ status: 201, body: { number: 5 } }]).gh.openBranchPull("b", "t", "x"),
    ).toBe(5);
    const dup = { status: 422, body: { message: "A pull request already exists for Towheads:b" } };
    expect(await serve([dup]).gh.openBranchPull("b", "t", "x")).toBe(0);
    await expect(
      serve([{ status: 422, body: { message: "No commits between" } }]).gh.openBranchPull(
        "b",
        "t",
        "x",
      ),
    ).rejects.toThrow("422");
  });
});
