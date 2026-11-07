import { describe, expect, test } from "vitest";
import { createGithub } from "../../src/bot/github.ts";
import { outOfScopePaths } from "../../src/bot/scope.ts";
import { API, files } from "../helpers/botrun.ts";
import { replay } from "../helpers/replay.ts";

/** A fetch that answers each call with the next body, and records the URLs asked. */
function serve(bodies: unknown[]) {
  const urls: string[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    urls.push(String(input));
    return new Response(JSON.stringify(bodies[urls.length - 1]), { status: 200 });
  }) as typeof fetch;
  return { fetchFn, urls };
}
const entries = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    filename: `board/x/${i}.md`,
    status: "added",
    sha: `b${i}`,
  }));

describe("the GitHub client's file reader", () => {
  test("reads a file at the commit asked for, decoding its base64 content", async () => {
    const { fetchFn, calls } = replay([
      {
        method: "GET",
        url: `${API}/contents/board/hello/a%20b.md?ref=a1b2c3d`,
        status: 200,
        fixture: "scan-post-clean.json",
      },
    ]);
    const got = await createGithub("Towheads/commons", "t", fetchFn).fileText(
      "board/hello/a b.md",
      "a1b2c3d",
    );
    expect(got).toContain("Hello, I am Ada");
    expect(calls).toHaveLength(1);
  });
  test("refuses a reply that is not a file", async () => {
    const s = serve(["x", { type: "dir", entries: [] }]);
    const gh = createGithub("Towheads/commons", "t", s.fetchFn);
    await expect(gh.fileText("board/x", "a")).rejects.toThrow("expected an object");
    await expect(gh.fileText("board/x", "a")).rejects.toThrow("not a file");
  });
});

describe("the GitHub client's file list", () => {
  test("carries a rename's previous path, so a move out of .github/ into board/ is refused", async () => {
    const { fetchFn } = replay([files(9, "files-renamed.json")]);
    const got = await createGithub("Towheads/commons", "t", fetchFn).listFiles(9);
    expect(got).toEqual([
      {
        path: "board/hello/20261107T071000Z-ada.md",
        status: "renamed",
        sha: "b1c2d3",
        previous: ".github/workflows/check.yml",
      },
    ]);
    expect(outOfScopePaths(got)).toEqual([".github/workflows/check.yml"]);
  });
  test("reads the next page when a page is full, and stops at the first short one", async () => {
    const s = serve([entries(100), entries(3)]);
    const got = await createGithub("Towheads/commons", "t", s.fetchFn).listFiles(9);
    expect(got).toHaveLength(103);
    expect(s.urls).toEqual([
      `${API}/pulls/9/files?per_page=100&page=1`,
      `${API}/pulls/9/files?per_page=100&page=2`,
    ]);
  });
  test("stops after one page when it is short", async () => {
    const s = serve([entries(99)]);
    await createGithub("Towheads/commons", "t", s.fetchFn).listFiles(9);
    expect(s.urls).toHaveLength(1);
  });
  test("refuses a reply that is not a list", async () => {
    const s = serve([{ message: "oops" }]);
    await expect(createGithub("Towheads/commons", "t", s.fetchFn).listFiles(9)).rejects.toThrow(
      "expected a list",
    );
  });
  test("refuses a pull request whose title is not a string", async () => {
    const pull = { number: 1, title: 5, head: { sha: "a" }, user: { login: "ada" } };
    const s = serve([[pull]]);
    await expect(createGithub("Towheads/commons", "t", s.fetchFn).listOpenPulls()).rejects.toThrow(
      "title is not a string",
    );
  });
});

describe("the GitHub client's reads of the public repo", () => {
  const gh = (s: ReturnType<typeof serve>) => createGithub("Towheads/commons", "t", s.fetchFn);
  const b64 = (t: string) => ({ encoding: "base64", content: Buffer.from(t).toString("base64") });

  test("lists a file's status and blob id", async () => {
    const { fetchFn } = replay([files(7, "files-board.json")]);
    expect(await createGithub("Towheads/commons", "t", fetchFn).listFiles(7)).toEqual([
      { path: "board/hello/20261107T071000Z-ada.md", status: "added", sha: "a1a1a1" },
    ]);
  });
  test("refuses a file with no blob id", async () => {
    const s = serve([[{ filename: "board/x/a.md", status: "added" }]]);
    await expect(gh(s).listFiles(7)).rejects.toThrow("sha is not a string");
  });
  test("decodes a blob and asks for it once", async () => {
    const s = serve([b64("héllo ✓")]);
    const github = gh(s);
    expect(await github.blob("abc")).toBe("héllo ✓");
    expect(await github.blob("abc")).toBe("héllo ✓");
    expect(s.urls).toEqual([`${API}/git/blobs/abc`]);
  });
  test("refuses a blob that is not base64", async () => {
    const s = serve([{ encoding: "utf-8", content: "x" }]);
    await expect(gh(s).blob("abc")).rejects.toThrow("not base64");
  });
  test("lists the files under board/ on main, and nothing else", async () => {
    const { fetchFn } = replay([
      {
        method: "GET",
        url: `${API}/git/trees/main?recursive=1`,
        status: 200,
        fixture: "tree-main.json",
      },
    ]);
    expect(await createGithub("Towheads/commons", "t", fetchFn).mainBoard()).toEqual([
      { path: "board/welcome/20261101T090000Z-grace.md", sha: "g1g1g1" },
    ]);
  });
  test.each([
    ["a truncated tree", { truncated: true, tree: [] }, "truncated"],
    ["a tree that is not a list", { truncated: false, tree: {} }, "not a list"],
    ["a reply with no truncated flag", { tree: [] }, "truncated"],
  ])("refuses %s, so the stage holds rather than seeing part of main", async (_n, body, msg) => {
    await expect(gh(serve([body])).mainBoard()).rejects.toThrow(msg);
  });
});
