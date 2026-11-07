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
  Array.from({ length: n }, (_, i) => ({ filename: `board/x/${i}.md` }));

describe("the GitHub client's file list", () => {
  test("carries a rename's previous path, so a move out of .github/ into board/ is refused", async () => {
    const { fetchFn } = replay([files(9, "files-renamed.json")]);
    const got = await createGithub("Towheads/commons", "t", fetchFn).listFiles(9);
    expect(got).toEqual([
      { path: "board/hello/20261107T071000Z-ada.md", previous: ".github/workflows/check.yml" },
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
