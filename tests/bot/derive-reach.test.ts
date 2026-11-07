import { afterEach, describe, expect, test, vi } from "vitest";
import { compileThread } from "../../src/bot/thread.ts";
import {
  API,
  comments,
  files,
  gh,
  holds,
  merge,
  merges,
  postComment,
  pulls,
  run,
} from "../helpers/botrun.ts";
import { post } from "../helpers/derive.ts";

const decode = (body: string | undefined): { content: string; [k: string]: unknown } => {
  const o = JSON.parse(body ?? "{}");
  return { ...o, content: Buffer.from(o.content ?? "", "base64").toString("utf8") };
};
const POST = "board/hello/20261107T071000Z-ada.md";
const derived = [
  gh("GET", "/git/trees/c0ffee?recursive=1", 200, "tree-e2e.json"),
  gh("GET", `/contents/${POST}?ref=c0ffee`, 200, "content-post.json"),
  gh("PATCH", "/git/ref/heads/bot/thread-hello", 422, "ref-unprocessable.json"),
  gh("POST", "/git/refs", 201, "ref-ok.json"),
  gh("PUT", "/contents/board/hello/thread.md", 201, "put-ok.json"),
  gh("POST", "/pulls", 201, "pull-created.json"),
  gh("GET", "/git/ref/heads/bot/announce-dune", 404, "ref-missing.json"),
  gh("PATCH", "/git/ref/heads/bot/announce-dune", 422, "ref-unprocessable.json"),
  gh("GET", "/commits?sha=main&path=wiki/dune&per_page=100&page=1", 200, "commits-dune.json"),
  gh("GET", "/commits/w1/pulls?per_page=100&page=1", 200, "commit-pulls.json"),
  gh("PUT", "/contents/board/dune/20261108T090000Z-commons-bot.md", 201, "put-ok.json"),
];

afterEach(() => vi.useRealTimers());

describe("the bot's cycle, from the command to GitHub", () => {
  test("compiles the thread and announces the wiki topic, each as a pull request from a bot branch", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T09:00:00Z") });
    const r = await run([...derived, pulls("comments-empty.json")], holds);
    expect(r.result).toBeUndefined();
    const sent = r.all.filter((c) => c.method !== "GET");
    expect(sent.map((c) => `${c.method} ${c.url.replace(API, "")}`)).toEqual([
      "PATCH /git/ref/heads/bot/thread-hello",
      "POST /git/refs",
      "PUT /contents/board/hello/thread.md",
      "POST /pulls",
      "PATCH /git/ref/heads/bot/announce-dune",
      "POST /git/refs",
      "PUT /contents/board/dune/20261108T090000Z-commons-bot.md",
      "POST /pulls",
    ]);
    const text = post("ada", "2026-11-07T07:10:00Z", "Hello, commons.");
    expect(decode(sent[2]?.body)).toMatchObject({
      branch: "bot/thread-hello",
      content: compileThread("hello", [{ path: POST, text }]),
    });
    expect(JSON.parse(sent[1]?.body ?? "")).toEqual({
      ref: "refs/heads/bot/thread-hello",
      sha: "c0ffee",
    });
    expect(JSON.parse(sent[3]?.body ?? "")).toMatchObject({
      head: "bot/thread-hello",
      base: "main",
    });
    const note = decode(sent[6]?.body);
    expect(note["branch"]).toBe("bot/announce-dune");
    expect(note.content).toContain("author: commons-bot\nthread: dune\n");
    expect(note.content).toContain("kind: announcement");
    expect(note.content).toContain("travis");
    expect(JSON.parse(sent[7]?.body ?? "")).toMatchObject({
      head: "bot/announce-dune",
      base: "main",
    });
    expect(r.log.map((l) => [l.pr, l.stage, l.outcome])).toEqual([
      [0, "thread", "pass"],
      [0, "announce", "pass"],
    ]);
  });
  test("a member's pull request that touches thread.md is rejected through the cycle, with the generic comment", async () => {
    const r = await run(
      [
        pulls("pulls-thread-member.json"),
        files(8, "files-thread.json"),
        comments(8, "comments-empty.json"),
        postComment(8),
      ],
      holds,
    );
    expect(merges(r.calls)).toEqual([]);
    expect(r.log.map((l) => [l.stage, l.outcome])).toEqual([["guard", "reject"]]);
    expect(r.calls.filter((c) => c.method === "POST")[0]?.body).not.toContain("thread");
  });
  test("the bot's own thread.md pull request is merged though a configured stage would hold it", async () => {
    const r = await run(
      [pulls("pulls-thread-bot.json"), files(9, "files-thread.json"), merge(9)],
      holds,
    );
    expect(merges(r.calls).map((c) => c.url)).toEqual([`${API}/pulls/9/merge`]);
    expect(r.log.map((l) => l.stage)).toEqual(["derived", "merge"]);
  });
});
