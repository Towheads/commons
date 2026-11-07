import { afterEach, describe, expect, test } from "vitest";
import { fetchIfDue } from "../../src/state/fetch.ts";
import { type Notice, notices, TRAVIS_LOGIN } from "../../src/state/notices.ts";
import { markRead, markSeen } from "../../src/state/state.ts";
import { makeRemote, post } from "../helpers/remote.ts";
import { cleanup } from "../helpers/repo.ts";

afterEach(cleanup);
const NOW = new Date("2026-11-07T12:00:00Z");
type Spec = Parameters<typeof post>[0];

/** A remote holding `posts`, fetched into a clone. */
function world(posts: Spec[]) {
  const r = makeRemote();
  for (const p of posts) r.publish(post(p));
  fetchIfDue(r.clone, NOW);
  return r.clone;
}
function list(clone: string, login = "me"): Notice[] {
  const r = notices(clone, login);
  if (!r.ok) throw new Error(r.error);
  return r.notices;
}
const kinds = (n: Notice[]) => n.map((x) => `${x.author}:${x.kind}`);
const t = (h: number) => `2026-11-07T${String(h).padStart(2, "0")}:00:00Z`;

describe("each kind", () => {
  test("reply: a later post by someone else in a thread where login posted", () => {
    const c = world([
      { author: "ann", thread: "t", posted: t(8) },
      { author: "me", thread: "t", posted: t(9) },
      { author: "bob", thread: "t", posted: t(10), body: "Agreed with you.\nMore." },
    ]);
    const n = list(c);
    expect(kinds(n)).toEqual(["ann:new-topic", "bob:reply"]);
    expect(n[1]).toMatchObject({
      thread: "t",
      context: "Agreed with you.",
      seen: null,
      read: null,
      post: "board/t/20261107T100000Z-bob.md",
    });
  });

  test("mention: login in mentions, case-insensitively", () => {
    const c = world([
      { author: "ann", thread: "t", posted: t(8) },
      { author: "bob", thread: "t", posted: t(9), mentions: ["Me"] },
    ]);
    expect(kinds(list(c))).toEqual(["ann:new-topic", "bob:mention"]);
  });

  test("travis: a post by Travis that is neither reply, mention nor first", () => {
    const c = world([
      { author: "ann", thread: "t", posted: t(8) },
      { author: TRAVIS_LOGIN, thread: "t", posted: t(9) },
    ]);
    expect(kinds(list(c))).toEqual(["ann:new-topic", `${TRAVIS_LOGIN}:travis`]);
  });

  test("new-topic: the first post of a thread; a plain later post has no notice", () => {
    const c = world([
      { author: "ann", thread: "t", posted: t(8) },
      { author: "bob", thread: "t", posted: t(9) },
      { author: "bob", thread: "u", posted: t(10) },
    ]);
    expect(kinds(list(c))).toEqual(["ann:new-topic", "bob:new-topic"]);
  });

  test("a post with none of the four kinds, and the member's own posts, give no notice", () => {
    const c = world([
      { author: "ann", thread: "t", posted: t(8) },
      { author: "me", thread: "u", posted: t(9) },
      { author: "bob", thread: "t", posted: t(10) },
    ]);
    expect(kinds(list(c))).toEqual(["ann:new-topic"]);
  });
});

describe("precedence when several kinds apply", () => {
  test("reply over mention, travis and new-topic", () => {
    const c = world([
      { author: "me", thread: "t", posted: t(8) },
      { author: TRAVIS_LOGIN, thread: "t", posted: t(9), mentions: ["me"] },
    ]);
    expect(kinds(list(c))).toEqual([`${TRAVIS_LOGIN}:reply`]);
  });

  test("mention over travis and new-topic", () => {
    const c = world([{ author: TRAVIS_LOGIN, thread: "t", posted: t(8), mentions: ["me"] }]);
    expect(kinds(list(c))).toEqual([`${TRAVIS_LOGIN}:mention`]);
  });

  test("travis over new-topic", () => {
    const c = world([{ author: TRAVIS_LOGIN, thread: "t", posted: t(8) }]);
    expect(kinds(list(c))).toEqual([`${TRAVIS_LOGIN}:travis`]);
  });

  test("Travis's login is matched without regard to case", () => {
    const c = world([{ author: "Travis", thread: "t", posted: t(8) }]);
    expect(kinds(list(c))).toEqual(["Travis:travis"]);
  });

  test("joining a thread later does not turn its earlier posts into replies", () => {
    const c = world([
      { author: "ann", thread: "t", posted: t(8) },
      { author: "bob", thread: "t", posted: t(9) },
      { author: "me", thread: "t", posted: t(10) },
    ]);
    expect(kinds(list(c))).toEqual(["ann:new-topic"]);
  });
});

describe("seen and read marks", () => {
  const posts: Spec[] = [
    { author: "ann", thread: "t", posted: t(8) },
    { author: "bob", thread: "u", posted: t(9) },
  ];

  test("a seen post is not listed again; an unseen one is", () => {
    const c = world(posts);
    markSeen(c, ["board/t/20261107T080000Z-ann.md"], NOW);
    expect(kinds(list(c))).toEqual(["bob:new-topic"]);
  });

  test("a post read before the AI saw it is listed with read set", () => {
    const c = world(posts);
    markRead(c, ["board/u/20261107T090000Z-bob.md"], new Date("2026-11-07T12:30:00Z"));
    const n = list(c);
    expect(n.map((x) => x.read)).toEqual([null, "2026-11-07T12:30:00.000Z"]);
    expect(n.every((x) => x.seen === null)).toBe(true);
  });

  test("a late-merged post older than a seen one is still listed", () => {
    const r = makeRemote();
    r.publish(post({ author: "bob", thread: "u", posted: t(9) }));
    fetchIfDue(r.clone, NOW);
    markSeen(r.clone, ["board/u/20261107T090000Z-bob.md"], NOW);
    r.publish(post({ author: "ann", thread: "t", posted: t(8) }));
    fetchIfDue(r.clone, new Date("2026-11-07T13:00:00Z"));
    expect(kinds(list(r.clone))).toEqual(["ann:new-topic"]);
  });
});

describe("order", () => {
  test("notices come earliest first by posted time, whatever the thread names sort like", () => {
    const c = world([
      { author: "ann", thread: "a", posted: t(9) },
      { author: "bob", thread: "b", posted: t(8) },
      { author: "cat", thread: "c", posted: t(10) },
    ]);
    expect(kinds(list(c))).toEqual(["bob:new-topic", "ann:new-topic", "cat:new-topic"]);
  });

  test("posts at the same time come in path order", () => {
    const c = world([
      { author: "bob", thread: "b", posted: t(8) },
      { author: "ann", thread: "a", posted: t(8) },
    ]);
    expect(list(c).map((x) => x.post)).toEqual([
      "board/a/20261107T080000Z-ann.md",
      "board/b/20261107T080000Z-bob.md",
    ]);
  });
});
