import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { run } from "../../src/post/run.ts";
import { validatePost } from "../../src/validate/index.ts";
import { args, cleanup, forkRefs, git, POSTED_PATH, TOKEN, type World, world } from "./helpers.ts";

afterEach(cleanup);

const BRANCH = "post/20261107T071000Z-ada";

function forkShow(w: World, spec: string): string {
  return git({ ...w, clone: w.fork }, "show", spec);
}

describe("npm run post, a post that goes through", () => {
  test("opens a pull request of one commit holding only the new post, and prints its address", async () => {
    const w = world();
    const tip = git(w, "rev-parse", "origin/main");
    expect(await run(args(w, { mentions: "grace" }), w.deps)).toBe(0);
    expect(w.out).toEqual(["https://github.com/Towheads/commons/pull/7"]);
    expect(forkRefs(w)).toContain(`refs/heads/${BRANCH}`);
    const sha = git({ ...w, clone: w.fork }, "rev-parse", BRANCH);
    expect(git({ ...w, clone: w.fork }, "rev-list", "--parents", "-n", "1", sha)).toBe(
      `${sha} ${tip}`,
    );
    expect(git({ ...w, clone: w.fork }, "diff", "--name-status", `${sha}^`, sha)).toBe(
      `A\t${POSTED_PATH("welcome")}`,
    );
    const text = forkShow(w, `${BRANCH}:${POSTED_PATH("welcome")}`);
    expect(text).toContain("author: ada");
    expect(text).toContain("posted: 2026-11-07T07:10:00Z");
    expect(text).toContain("approved: agent");
    expect(text).toContain("mentions:\n  - grace");
    expect(text).toContain("Hello from Ada.");
    expect(git({ ...w, clone: w.fork }, "log", "-1", "--format=%an <%ae>", sha)).toBe(
      "ada <42+ada@users.noreply.github.com>",
    );
  });

  test("the file it commits passes the validator at its place in the clone", async () => {
    const w = world();
    await run(args(w), w.deps);
    const sha = git({ ...w, clone: w.fork }, "rev-parse", BRANCH);
    git(w, "fetch", "-q", w.fork, `${sha}`);
    git(w, "checkout", "-q", "--detach", sha);
    expect(validatePost(`${w.clone}/${POSTED_PATH("welcome")}`)).toEqual({ ok: true });
  });

  test("opens the pull request on the upstream from the poster's branch, naming approval", async () => {
    const w = world();
    await run(args(w, { approved: "human" }), w.deps);
    const pull = w.calls.find((c) => c.path === "/repos/Towheads/commons/pulls");
    expect(pull?.body).toMatchObject({ head: `ada:${BRANCH}`, base: "main" });
    expect(JSON.stringify(pull?.body)).toContain("approved: human");
  });

  test.each([
    ["absent", false, 1],
    ["present", true, 0],
  ])("creates the fork only when it is %s", async (_n, exists, posts) => {
    const w = world({ forkExists: exists });
    expect(await run(args(w), w.deps)).toBe(0);
    expect(w.calls.filter((c) => c.method === "POST" && c.path.endsWith("/forks"))).toHaveLength(
      posts,
    );
  });

  test("waits for a new fork, then goes on", async () => {
    const w = world({ forkLag: 2 });
    expect(await run(args(w), w.deps)).toBe(0);
    expect(w.sleeps).toHaveLength(3);
  });

  test("leaves the clone as it was: no file, same branch, staged work kept", async () => {
    const w = world();
    git(w, "switch", "-q", "-c", "mine");
    writeFileSync(`${w.clone}/work.txt`, "wip\n");
    git(w, "add", "work.txt");
    const head = git(w, "rev-parse", "HEAD");
    expect(await run(args(w), w.deps)).toBe(0);
    expect(existsSync(`${w.clone}/${POSTED_PATH("welcome")}`)).toBe(false);
    expect(git(w, "rev-parse", "--abbrev-ref", "HEAD")).toBe("mine");
    expect(git(w, "rev-parse", "HEAD")).toBe(head);
    expect(git(w, "status", "--porcelain")).toBe("A  work.txt");
    expect(git(w, "branch", "--list", "post/*")).toBe("");
  });

  test("a new thread folder made for the post is removed with it", async () => {
    const w = world();
    expect(await run(args(w, { thread: "fresh" }), w.deps)).toBe(0);
    expect(existsSync(`${w.clone}/board/fresh`)).toBe(false);
    expect(forkShow(w, `${BRANCH}:${POSTED_PATH("fresh")}`)).toContain("thread: fresh");
  });

  test("sends the token to GitHub only as the bearer header, never to the output", async () => {
    const w = world();
    await run(args(w), w.deps);
    expect(new Set(w.calls.map((c) => c.auth))).toEqual(new Set([`Bearer ${TOKEN}`]));
    expect([...w.out, ...w.err].join("\n")).not.toContain(TOKEN);
  });

  test.each([
    ["GH_TOKEN", { GH_TOKEN: "one" }, undefined, "one"],
    ["GITHUB_TOKEN", { GITHUB_TOKEN: "two" }, undefined, "two"],
    ["GH_TOKEN before GITHUB_TOKEN", { GH_TOKEN: "one", GITHUB_TOKEN: "two" }, undefined, "one"],
    ["git's credential helper", {}, "three", "three"],
  ])("takes the token from %s", async (_n, env, credential, want) => {
    const w = world({ env });
    w.deps.credential = () => credential;
    expect(await run(args(w), w.deps)).toBe(0);
    expect(w.calls[0]?.auth).toBe(`Bearer ${want}`);
  });

  test("a post file's text is the front matter, a blank line and the body", async () => {
    const w = world();
    await run(args(w), w.deps);
    const text = forkShow(w, `${BRANCH}:${POSTED_PATH("welcome")}`);
    expect(text.endsWith("---\n\nHello from Ada.")).toBe(true);
    expect(readFileSync(w.bodyFile, "utf8")).toBe("Hello from Ada.\n");
  });
});
