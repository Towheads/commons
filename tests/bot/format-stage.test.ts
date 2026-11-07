import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { validatePost } from "../../src/validate/index.ts";
import { added, adding, mainWith, OWNER, PATH, postText, runFormat } from "../helpers/format.ts";

// While a test sets a root, the stage's tmpdir() is that folder: other files' trees cannot reach it.
const temp = vi.hoisted(() => ({ root: undefined as string | undefined, asked: 0, real: "" }));
vi.mock("node:os", async (original) => {
  const os = await original<typeof import("node:os")>();
  temp.real = os.tmpdir();
  const tmpdir = () => {
    if (temp.root === undefined) return os.tmpdir();
    temp.asked += 1;
    return temp.root;
  };
  return { ...os, default: { ...os, tmpdir }, tmpdir };
});

const good = postText();
const other = { ...added("board/hello/20261107T071500Z-ada.md", "p2") };
const wiki = (status: string, path = "wiki/topic/page.md") => ({ path, status, sha: "w1" });

describe("one pull request is one new post", () => {
  test.each([
    ["a pull request with no files", "ada", [], "reject", "adds no post"],
    ["one new post", "ada", [added(PATH(), "p1")], "pass", ""],
    ["two new posts", "ada", [added(PATH(), "p1"), other], "reject", "not 2"],
    [
      "an edit to an existing post",
      "ada",
      [{ path: PATH(), status: "modified", sha: "p1" }],
      "reject",
      "modified",
    ],
    [
      "a deleted post",
      "ada",
      [{ path: PATH(), status: "removed", sha: "p1" }],
      "reject",
      "removed",
    ],
    [
      "a renamed post",
      "ada",
      [{ ...added(PATH(), "p1"), status: "renamed", previous: "board/x/a.md" }],
      "reject",
      "renamed",
    ],
    [
      "a new post and an edit",
      "ada",
      [added(PATH(), "p1"), { ...other, status: "modified" }],
      "reject",
      "modified",
    ],
    ["a wiki page added by a member", "ada", [wiki("added")], "reject", "wiki/topic/page.md"],
    ["a wiki page edited by a member", "ada", [wiki("modified")], "reject", "wiki/"],
    ["a wiki page deleted by a member", "ada", [wiki("removed")], "reject", "wiki/"],
    [
      "a post moved in from wiki/ by a member",
      "ada",
      [{ ...added(PATH(), "p1"), status: "renamed", previous: "wiki/a.md" }],
      "reject",
      "wiki/",
    ],
    [
      "a post and a wiki page from a member",
      "ada",
      [added(PATH(), "p1"), wiki("added")],
      "reject",
      "wiki/",
    ],
    ["a wiki page added by the owner", OWNER, [wiki("added")], "pass", ""],
    ["a wiki page edited by the owner", OWNER, [wiki("modified")], "pass", ""],
    [
      "a wiki page added by the owner in another case",
      OWNER.toUpperCase(),
      [wiki("added")],
      "pass",
      "",
    ],
    [
      "a post and a wiki page from the owner",
      OWNER,
      [added(PATH(OWNER), "p1"), wiki("added")],
      "pass",
      "",
    ],
    ["two posts from the owner", OWNER, [added(PATH(OWNER), "p1"), other], "reject", "not 2"],
    [
      "an edit of a post by the owner",
      OWNER,
      [{ path: PATH(OWNER), status: "modified", sha: "p1" }],
      "reject",
      "modified",
    ],
  ] as const)("%s", async (_name, author, files, outcome, naming) => {
    const got = await runFormat({
      author,
      files: [...files],
      blobs: { p1: postText({ author }), p2: good },
    });
    expect(got.outcome).toBe(outcome);
    if (naming !== "") expect(got.reason).toContain(naming);
  });

  test("a pull request of the owner's wiki alone reads no post", async () => {
    expect((await runFormat({ author: OWNER, files: [wiki("added")] })).reads).toEqual([]);
  });
});

describe("the owner comes from the rulebook, and a missing owner holds the pull request", () => {
  test.each([
    ["no format.json", {}],
    ["no owner", { "format.json": {} }],
    ["an empty owner", { "format.json": { owner: "" } }],
    ["an owner that is not a string", { "format.json": { owner: 5 } }],
    ["a format.json that is not an object", { "format.json": null }],
  ])("%s throws, which the pipeline turns into a hold", async (_name, rulebook) => {
    await expect(adding(good, "ada", { rulebook })).rejects.toThrow("format.json has no owner");
  });
});

describe("the post is checked by validatePost, the posting script's own checker", () => {
  const broken = postText({ approved: "" });
  test("a post that fails is rejected with the checker's errors as the reason", async () => {
    const dir = mkdtempSync(join(temp.real, "format-agree-"));
    mkdirSync(join(dir, "board", "hello"), { recursive: true });
    const file = join(dir, PATH());
    writeFileSync(file, broken);
    const direct = validatePost(file);
    if (direct.ok) throw new Error("the fixture post should fail");
    const got = await adding(broken);
    expect(got.outcome).toBe("reject");
    expect(direct.errors.length).toBeGreaterThan(0);
    for (const e of direct.errors)
      expect(got.reason).toContain(`${e.field}: ${e.rule}: ${e.message}`);
    expect(got.reason).toContain("approved is required");
  });
  test.each([
    ["a post without front matter", "just words"],
    ["a thread that is not its folder", postText({ thread: "elsewhere" })],
    ["an author that is not a login", postText({ author: "not a login" })],
  ])("rejects %s", async (_name, text) => {
    expect((await adding(text)).outcome).toBe("reject");
  });
  test("rejects a filename already used in another thread on main", async () => {
    const main = mainWith({ "board/elsewhere/20261107T071000Z-ada.md": good });
    const got = await adding(good, "ada", { main });
    expect(got.outcome).toBe("reject");
    expect(got.reason).toContain("board/elsewhere/20261107T071000Z-ada.md has the same filename");
  });
  test("accepts the same filename once main has it only in this thread's other file", async () => {
    const main = mainWith({ "board/hello/20261107T071000Z-linus.md": good });
    expect((await adding(good, "ada", { main })).outcome).toBe("pass");
  });
  test("a blob the bot cannot read throws, to be held, never rejected", async () => {
    await expect(runFormat({ files: [added(PATH(), "gone")] })).rejects.toThrow("no blob gone");
  });
  test("leaves no temp tree behind, on a pass or a reject", async () => {
    const root = mkdtempSync(join(temp.real, "commons-format-test-"));
    temp.root = root;
    temp.asked = 0;
    try {
      await adding(good);
      await adding(broken);
      expect(temp.asked).toBe(2);
      expect(readdirSync(root)).toEqual([]);
    } finally {
      temp.root = undefined;
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the pull request's GitHub author is the post's author", () => {
  test("rejects a post written under another login, naming both", async () => {
    const got = await runFormat({
      author: "mallory",
      files: [added(PATH("ada"), "p1")],
      blobs: { p1: good },
    });
    expect(got.outcome).toBe("reject");
    expect(got.reason).toContain("mallory");
    expect(got.reason).toContain("ada");
  });
  test("accepts the same login in another case, as GitHub does", async () => {
    expect((await adding(postText({ author: "Ada" }), "ada")).outcome).toBe("pass");
    expect((await adding(good, "ADA")).outcome).toBe("pass");
  });
  test("checks the format before the identity, so a malformed forged post names the format", async () => {
    const got = await runFormat({
      author: "mallory",
      files: [added(PATH(), "p1")],
      blobs: { p1: postText({ approved: "" }) },
    });
    expect(got.reason).toContain("approved is required");
  });
});
