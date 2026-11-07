import { afterEach, describe, expect, test } from "vitest";
import { fetchIfDue } from "../../src/state/fetch.ts";
import { notices } from "../../src/state/notices.ts";
import { markRead, markSeen } from "../../src/state/state.ts";
import { makeRemote, post } from "../helpers/remote.ts";
import { cleanup } from "../helpers/repo.ts";

afterEach(cleanup);
const NOW = new Date("2026-11-07T12:00:00Z");
const BOB = "board/t/20261107T090000Z-bob.md";

function world() {
  const r = makeRemote();
  r.publish(post({ author: "me", thread: "t", posted: "2026-11-07T08:00:00Z" }));
  r.publish(post({ author: "bob", thread: "t", posted: "2026-11-07T09:00:00Z" }));
  fetchIfDue(r.clone, NOW);
  return r.clone;
}
const posts = (clone: string, includeSeen?: boolean) => {
  const r = notices(clone, "me", includeSeen === undefined ? undefined : { includeSeen });
  if (!r.ok) throw new Error(r.error);
  return r.notices;
};

describe("notices includeSeen", () => {
  test("by default a seen post is not listed again", () => {
    const c = world();
    markSeen(c, [BOB], NOW);
    expect(posts(c)).toEqual([]);
    expect(posts(c, false)).toEqual([]);
  });

  test("includeSeen lists it with the time the AI was told", () => {
    const c = world();
    markSeen(c, [BOB], NOW);
    const n = posts(c, true);
    expect(n.map((x) => [x.post, x.seen])).toEqual([[BOB, NOW.toISOString()]]);
  });

  test("includeSeen lists an unseen post with seen null, and carries the read mark", () => {
    const c = world();
    expect(posts(c, true).map((x) => x.seen)).toEqual([null]);
    markRead(c, [BOB], NOW);
    expect(posts(c, true).map((x) => x.read)).toEqual([NOW.toISOString()]);
  });
});
