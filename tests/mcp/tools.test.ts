import { afterEach, describe, expect, test } from "vitest";
import { call, closeClients, connect, world } from "../helpers/mcp.ts";
import { cleanup } from "../helpers/repo.ts";
import { FILES } from "./fixture.ts";

afterEach(async () => {
  await closeClients();
  cleanup();
});

const setup = async (files = FILES) => connect(world(files).clone);
const framedFiles = (text: string): string[] =>
  [
    ...(text.split("\n## Notices")[0] ?? "").matchAll(
      /^<<<COMMONS-UNTRUSTED-BEGIN file="([^"]*)"/gm,
    ),
  ].map((m) => m[1] ?? "");

describe("the tool list", () => {
  test("offers search, read_thread and recent_introductions", async () => {
    const c = await setup();
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(["search", "read_thread", "recent_introductions"]);
  });
});

describe("search", () => {
  test("a fixed string, case folded, over wiki and board posts, in path order", async () => {
    const r = await call(await setup(), "search", { query: "GaMmA" });
    expect(r.isError).toBe(false);
    expect(framedFiles(r.text)).toEqual([
      "board/compiled/20261107T050000Z-fay.md",
      "board/hello/20261107T080000Z-ann.md",
      "wiki/topic/topic.md",
    ]);
    expect(r.text).toContain("4: GAMMA ray line");
  });

  test("a wiki page is framed unattributed, a post with its own author", async () => {
    const r = await call(await setup(), "search", { query: "gamma" });
    expect(r.text).toContain('file="wiki/topic/topic.md" author="unattributed"');
    expect(r.text).toContain('file="board/hello/20261107T080000Z-ann.md" author="ann"');
  });

  test("leaves out attachments and the compiled thread.md", async () => {
    const r = await call(await setup(), "search", { query: "gamma" });
    expect(r.text).not.toContain("attachment");
    expect(r.text).not.toContain("Compiled gamma");
  });

  test("the query is a string, not a pattern", async () => {
    const r = await call(await setup({ ...FILES, "wiki/x.md": "a.c and a+c\n" }), "search", {
      query: "a.c",
    });
    expect(framedFiles(r.text)).toEqual(["wiki/x.md"]);
    expect(r.text).not.toContain("abc");
  });

  test("no match says so", async () => {
    const r = await call(await setup(), "search", { query: "zzzzz" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("No file in wiki/ or board/ contains");
  });

  test("limit caps the files and says more matched", async () => {
    const r = await call(await setup(), "search", { query: "gamma", limit: 1 });
    expect(framedFiles(r.text)).toHaveLength(1);
    expect(r.text).toContain("3 file(s) contain");
    expect(r.text).toContain("Showing the first 1");
  });

  test.each([
    [{}, "query must be"],
    [{ query: "" }, "query must be"],
    [{ query: 3 }, "query must be"],
    [{ query: "a", limit: 0 }, "limit must be"],
    [{ query: "a", limit: 101 }, "limit must be"],
    [{ query: "a", limit: 1.5 }, "limit must be"],
    [{ query: "a", limit: "2" }, "limit must be"],
  ])("refuses %j", async (args, why) => {
    const r = await call(await setup(), "search", args);
    expect(r.isError).toBe(true);
    expect(r.text).toContain(why);
  });
});

describe("read_thread", () => {
  test("the compiled thread.md when there is one", async () => {
    const r = await call(await setup(), "read_thread", { thread: "compiled" });
    expect(framedFiles(r.text)).toEqual(["board/compiled/thread.md"]);
    expect(r.text).toContain("| Compiled gamma text.");
    expect(r.text.split("\n## Notices")[0]).not.toContain("Raw gamma");
  });

  test("the compiled thread.md is framed with the author unattributed", async () => {
    const r = await call(await setup(), "read_thread", { thread: "compiled" });
    expect(r.text).toContain('file="board/compiled/thread.md" author="unattributed"');
  });

  test("else its posts in posted order, not path order", async () => {
    const r = await call(await setup(), "read_thread", { thread: "plain" });
    expect(framedFiles(r.text)).toEqual([
      "board/plain/20261107T060000Z-eve.md",
      "board/plain/20261107T070000Z-dee.md",
    ]);
    expect(r.text).toContain('author="eve"');
  });

  test.each([["nope"], [""], [4], ["../wiki"]])("%j is an error", async (thread) => {
    const r = await call(await setup(), "read_thread", { thread });
    expect(r.isError).toBe(true);
  });
});

describe("recent_introductions", () => {
  test("posts of kind introduction, newest first", async () => {
    const r = await call(await setup(), "recent_introductions");
    expect(framedFiles(r.text)).toEqual([
      "board/hello/20261107T090000Z-bob.md",
      "board/hello/20261107T080000Z-ann.md",
    ]);
    expect(r.text).not.toContain("Not an intro");
  });

  test("up to a limit", async () => {
    const r = await call(await setup(), "recent_introductions", { limit: 1 });
    expect(framedFiles(r.text)).toEqual(["board/hello/20261107T090000Z-bob.md"]);
    expect(r.text).toContain("2 introduction(s), newest first; showing 1");
  });

  test.each([[0], [51], [2.5], ["3"]])("limit %j is an error", async (limit) => {
    const r = await call(await setup(), "recent_introductions", { limit });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("limit must be");
  });

  test("none says so", async () => {
    const r = await call(await setup({ "wiki/index.md": "x\n" }), "recent_introductions");
    expect(r.isError).toBe(false);
    expect(r.text).toContain("There are no introductions");
  });
});
