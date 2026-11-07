import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { run } from "../../src/post/run.ts";
import {
  args,
  cleanup,
  forkRefs,
  type Options,
  POSTED_PATH,
  type World,
  world,
} from "./helpers.ts";

afterEach(cleanup);

const intro = (author: string, kind: string) =>
  `---\nauthor: ${author}\nthread: welcome\nposted: 2026-11-01T00:00:00Z\napproved: human\nkind: ${kind}\n---\n\nhi\n`;

/** After a refusal nothing was written: no file, no fetch, nothing on the fork, no fork or pull. */
function nothingWritten(w: World): void {
  expect(existsSync(`${w.clone}/${POSTED_PATH("welcome")}`)).toBe(false);
  expect(existsSync(`${w.clone}/.git/FETCH_HEAD`)).toBe(false);
  expect(forkRefs(w)).toBe("");
  expect(w.calls.filter((c) => c.method === "POST")).toEqual([]);
}

async function refused(w: World, over: Record<string, string | undefined>, code: number) {
  expect(await run(args(w, over), w.deps)).toBe(code);
  nothingWritten(w);
  return w.err.join("\n");
}

describe("npm run post, a refusal before any git write", () => {
  test.each([
    ["a mention that is no login", { mentions: "not a login" }, "mentions: login"],
    ["a kind the format lacks", { kind: "essay" }, "kind: value"],
  ])("a malformed post (%s) prints the validator's errors", async (_n, over, error) => {
    const w = world();
    expect(await refused(w, over, 1)).toContain(error);
  });

  test.each([
    ["a thread that is not a folder name", { thread: "../Up" }],
    ["no --approved", { approved: undefined }],
    ["--approved of another value", { approved: "robot" }],
    ["no --kind", { kind: undefined }],
    ["no --thread", { thread: undefined }],
  ])("refuses %s as a usage error, with no GitHub call", async (_n, over) => {
    const w = world();
    await refused(w, over, 2);
    expect(w.calls).toEqual([]);
  });

  test.each([
    ["an empty body file", "", "is empty"],
    ["a blank body file", " \n\n", "is empty"],
  ])("refuses %s", async (_n, text, why) => {
    const w = world();
    writeFileSync(w.bodyFile, text);
    expect(await refused(w, {}, 2)).toContain(why);
  });

  test("refuses a body file that cannot be read", async () => {
    const w = world();
    expect(await refused(w, { "body-file": "/nonexistent/body.md" }, 2)).toContain("cannot read");
  });

  test("refuses a file that already exists and leaves it as it was", async () => {
    const same = intro("ada", "post");
    const w = world({ files: { [POSTED_PATH("welcome")]: same } });
    expect(await run(args(w), w.deps)).toBe(1);
    expect(w.err.join("\n")).toContain("already exists");
    expect(readFileSync(`${w.clone}/${POSTED_PATH("welcome")}`, "utf8")).toBe(same);
    expect(forkRefs(w)).toBe("");
    expect(w.calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  test.each([
    ["the login", "ada"],
    ["the login in another case", "Ada"],
  ])("refuses a second introduction by %s, in any thread", async (_n, author) => {
    const w = world({
      files: { "board/other/20261101T000000Z-ada.md": intro(author, "introduction") },
    });
    const why = await refused(w, { kind: "introduction" }, 1);
    expect(why).toContain("already has an introduction: board/other/20261101T000000Z-ada.md");
  });

  test.each([
    [
      "an introduction by someone else",
      { "board/other/20261101T000000Z-grace.md": intro("grace", "introduction") },
    ],
    [
      "an ordinary post by the same login",
      { "board/other/20261101T000000Z-ada.md": intro("ada", "post") },
    ],
    ["a file that is not a post", { "board/other/notes.md": "no front matter\n" }],
  ])("lets an introduction through next to %s", async (_n, files) => {
    const w = world({ files });
    expect(await run(args(w, { kind: "introduction" }), w.deps)).toBe(0);
  });

  test("an ordinary post is not held back by the login's earlier introduction", async () => {
    const w = world({
      files: { "board/other/20261101T000000Z-ada.md": intro("ada", "introduction") },
    });
    expect(await run(args(w), w.deps)).toBe(0);
  });
});

describe("npm run post, a refusal while talking to GitHub or git", () => {
  const refusals: [string, Options, string][] = [
    ["no token is found", { env: {} }, "no GitHub token"],
    [
      "the token is rejected",
      { replies: { "GET /user": [401, "bad-credentials.json"] } },
      "did not accept the token",
    ],
    [
      "the fork name is taken by a repository that is no fork",
      { replies: { "GET /repos/ada/commons": [200, "not-a-fork.json"] } },
      "is not a fork",
    ],
    [
      "the pull request is refused",
      { replies: { "POST /repos/Towheads/commons/pulls": [422, "validation-failed.json"] } },
      "Validation Failed",
    ],
    ["the fork never becomes ready", { forkLag: 99 }, "not ready yet; run the command again"],
    ["origin is no GitHub address", { upstream: false }, "not a GitHub repository address"],
  ];

  test.each(refusals)("exits 1 and leaves no file when %s", async (_n, opts, why) => {
    const w = world(opts);
    expect(await run(args(w), w.deps)).toBe(1);
    expect(w.err.join("\n")).toContain(why);
    expect(existsSync(`${w.clone}/${POSTED_PATH("welcome")}`)).toBe(false);
  });

  test("a fork that never becomes ready is waited for a bounded number of times", async () => {
    const w = world({ forkLag: 99 });
    await run(args(w), w.deps);
    expect(w.sleeps).toHaveLength(10);
    expect(forkRefs(w)).toBe("");
  });

  test("a rejected token stops the run before it touches the clone", async () => {
    const w = world({ replies: { "GET /user": [401, "bad-credentials.json"] } });
    await run(args(w), w.deps);
    nothingWritten(w);
    expect(w.calls).toHaveLength(1);
  });
});
