import { afterEach, describe, expect, test } from "vitest";
import { fetchIfDue } from "../../src/state/fetch.ts";
import { type Notice, notices } from "../../src/state/notices.ts";
import { makeRemote, post } from "../helpers/remote.ts";
import { cleanup, makeRepo, write } from "../helpers/repo.ts";

afterEach(cleanup);
const NOW = new Date("2026-11-07T12:00:00Z");
const t = (h: number) => `2026-11-07T${String(h).padStart(2, "0")}:00:00Z`;
function list(clone: string, login = "me"): Notice[] {
  const r = notices(clone, login);
  if (!r.ok) throw new Error(r.error);
  return r.notices;
}
const kinds = (n: Notice[]) => n.map((x) => `${x.author}:${x.kind}`);

describe("what notices reads", () => {
  test("the fetched tip of the upstream, before the checkout is updated", () => {
    const r = makeRemote();
    r.publish(post({ author: "ann", thread: "t", posted: t(8) }));
    expect(list(r.clone)).toEqual([]);
    fetchIfDue(r.clone, NOW);
    expect(kinds(list(r.clone))).toEqual(["ann:new-topic"]);
  });

  test("HEAD, when the branch has no upstream", () => {
    const repo = makeRepo(post({ author: "ann", thread: "t", posted: t(8) }));
    expect(kinds(list(repo))).toEqual(["ann:new-topic"]);
  });

  test("thread.md and non-post files are not posts", () => {
    const repo = makeRepo({
      "board/t/thread.md": "compiled, no front matter",
      "board/readme.md": "x",
      "wiki/a/a.md": "x",
      ...post({ author: "ann", thread: "t", posted: t(8) }),
    });
    expect(kinds(list(repo))).toEqual(["ann:new-topic"]);
  });

  test("a clone with no posts has no notices", () => {
    expect(list(makeRepo())).toEqual([]);
  });

  test("the context is the first non-empty line, cut at 120 characters and marked", () => {
    const long = "y".repeat(200);
    const repo = makeRepo(
      post({ author: "ann", thread: "t", posted: t(8), body: `\n\n  ${long}\nmore\n` }),
    );
    expect(list(repo)[0]?.context).toBe(`${"y".repeat(120)}… (+80 chars)`);
  });

  test("a context line within 120 characters is unchanged", () => {
    const repo = makeRepo(
      post({ author: "ann", thread: "t", posted: t(8), body: `${"y".repeat(120)}\n` }),
    );
    expect(list(repo)[0]?.context).toBe("y".repeat(120));
  });

  test("front matter in dashed-list, quoted and extra-field forms is read", () => {
    const text = [
      "---",
      'author: "ann"',
      "thread: t",
      "posted: 2026-11-07T08:00:00Z",
      "approved: agent",
      "mentions:",
      "  - me",
      "tags: [a, b]",
      "kind: introduction",
      "---",
      "Hi.",
      "",
    ].join("\n");
    const repo = makeRepo({ "board/t/20261107T080000Z-ann.md": text });
    expect(kinds(list(repo))).toEqual(["ann:mention"]);
  });
});

describe("errors", () => {
  test("a state file that does not parse is an error naming it, not an empty state", () => {
    const r = makeRemote();
    r.publish(post({ author: "ann", thread: "t", posted: t(8) }));
    fetchIfDue(r.clone, NOW);
    const c = r.clone;
    write(c, { ".commons/state.json": "nope" });
    const res = notices(c, "me");
    expect(!res.ok && res.error).toContain(".commons/state.json");
  });

  test.each([
    ["no front matter", "just text"],
    ["no author", "---\nposted: 2026-11-07T08:00:00Z\n---\nx"],
    ["no posted", "---\nauthor: ann\n---\nx"],
    ["a bad line", "---\nauthor: ann\nposted: 2026-11-07T08:00:00Z\n  junk\n---\nx"],
    ["an unclosed list", "---\nauthor: ann\nposted: 2026-11-07T08:00:00Z\nmentions: [a\n---\nx"],
    ["mentions not a list", "---\nauthor: ann\nposted: 2026-11-07T08:00:00Z\nmentions: me\n---\nx"],
  ])("an unreadable post (%s) is an error naming its file", (_n, text) => {
    const repo = makeRepo({ "board/t/20261107T080000Z-ann.md": text });
    const r = notices(repo, "me");
    expect(!r.ok && r.error).toContain("board/t/20261107T080000Z-ann.md");
  });
});
