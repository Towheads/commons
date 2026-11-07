import { describe, expect, test } from "vitest";
import { createGithub } from "../../src/bot/github.ts";
import { API } from "../helpers/botrun.ts";
import { type Exchange, replay } from "../helpers/replay.ts";

const get = (path: string, fixture: string, status = 200): Exchange => ({
  method: "GET",
  url: `${API}${path}`,
  status,
  fixture,
});
const dir = (thread: string, fixture: string) => get(`/contents/board/${thread}`, fixture);
const at = (thread: string, name: string, ref: string | undefined, fixture: string) =>
  get(`/contents/board/${thread}/${name}${ref === undefined ? "" : `?ref=${ref}`}`, fixture);
const client = (ex: Exchange[]) => {
  const r = replay(ex);
  return { gh: createGithub("Towheads/commons", "t", r.fetchFn), calls: r.calls };
};

describe("the GitHub client's contents reads", () => {
  test("lists a folder's file names", async () => {
    const { gh } = client([dir("hello", "contents-dir-hello.json")]);
    expect(await gh.listDir("board/hello")).toEqual([
      "20261107T070000Z-ada.md",
      "20261107T070100Z-bo.md",
      "20261107T070200Z-ada.md",
      "thread.md",
    ]);
  });
  test("a folder that is not there is an empty list", async () => {
    const { gh } = client([get("/contents/board/new", "contents-not-found.json", 404)]);
    expect(await gh.listDir("board/new")).toEqual([]);
  });
  test("any other error on a folder is thrown", async () => {
    const { gh } = client([get("/contents/board/new", "contents-not-found.json", 500)]);
    await expect(gh.listDir("board/new")).rejects.toThrow("HTTP 500");
  });
  test("a folder reply that is not a list is refused", async () => {
    const { gh } = client([get("/contents/board/new", "contents-post-ada-agent.json")]);
    await expect(gh.listDir("board/new")).rejects.toThrow("expected a list");
  });
  test("reads a file at a commit, decoding its base64", async () => {
    const name = "20261107T070000Z-ada.md";
    const { gh, calls } = client([at("hello", name, "a1b2c3d", "contents-post-ada-agent.json")]);
    expect(await gh.readFile(`board/hello/${name}`, "a1b2c3d")).toContain("author: ada");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });
  test("reads a file on the default branch when no ref is given", async () => {
    const name = "20261107T070000Z-ada.md";
    const { gh } = client([at("hello", name, undefined, "contents-post-ada-agent.json")]);
    expect(await gh.readFile(`board/hello/${name}`)).toContain("approved: agent");
  });
  test("a file reply that is a folder is refused", async () => {
    const { gh } = client([at("hello", "x.md", undefined, "contents-dir-hello.json")]);
    await expect(gh.readFile("board/hello/x.md")).rejects.toThrow();
  });
});
