import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { fetchIfDue } from "../../src/state/fetch.ts";
import { readState, STATE_FILE } from "../../src/state/state.ts";
import { makeRemote, post } from "../helpers/remote.ts";
import { cleanup, makeRepo, sh, write } from "../helpers/repo.ts";

afterEach(cleanup);
const at = (s: string) => new Date(s);
const head = (clone: string) => sh(clone, "git", ["rev-parse", "origin/main"]).trim();
const lastFetch = (clone: string) => {
  const r = readState(clone);
  return r.ok ? r.state.lastFetch : "unreadable";
};
const one = post({ author: "ann", thread: "t", posted: "2026-11-07T08:00:00Z" });

describe("fetchIfDue with a fake clock and a local bare remote", () => {
  test("fetches on a clone with no recorded fetch, and records the time", () => {
    const r = makeRemote();
    r.publish(one);
    const before = head(r.clone);
    expect(fetchIfDue(r.clone, at("2026-11-07T10:00:00Z"))).toEqual({ ok: true, fetched: true });
    expect(head(r.clone)).not.toBe(before);
    expect(lastFetch(r.clone)).toBe("2026-11-07T10:00:00.000Z");
  });

  test("does not fetch within ten minutes, and leaves the time alone", () => {
    const r = makeRemote();
    fetchIfDue(r.clone, at("2026-11-07T10:00:00Z"));
    r.publish(one);
    const before = head(r.clone);
    expect(fetchIfDue(r.clone, at("2026-11-07T10:09:59Z"))).toEqual({ ok: true, fetched: false });
    expect(head(r.clone)).toBe(before);
    expect(lastFetch(r.clone)).toBe("2026-11-07T10:00:00.000Z");
  });

  test("fetches at exactly ten minutes and records the new time", () => {
    const r = makeRemote();
    fetchIfDue(r.clone, at("2026-11-07T10:00:00Z"));
    r.publish(one);
    const before = head(r.clone);
    expect(fetchIfDue(r.clone, at("2026-11-07T10:10:00Z"))).toEqual({ ok: true, fetched: true });
    expect(head(r.clone)).not.toBe(before);
    expect(lastFetch(r.clone)).toBe("2026-11-07T10:10:00.000Z");
  });

  test("a recorded time later than now (clock skew) is due", () => {
    const r = makeRemote();
    fetchIfDue(r.clone, at("2026-11-07T10:00:00Z"));
    expect(fetchIfDue(r.clone, at("2026-11-07T09:00:00Z"))).toEqual({ ok: true, fetched: true });
    expect(lastFetch(r.clone)).toBe("2026-11-07T09:00:00.000Z");
  });

  test("a failed fetch returns git's message and leaves the recorded time unchanged", () => {
    const r = makeRemote();
    fetchIfDue(r.clone, at("2026-11-07T10:00:00Z"));
    sh(r.clone, "git", ["remote", "set-url", "origin", join(r.bare, "missing")]);
    const res = fetchIfDue(r.clone, at("2026-11-07T11:00:00Z"));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toMatch(/missing|repository/i);
    expect(lastFetch(r.clone)).toBe("2026-11-07T10:00:00.000Z");
  });

  test("a failed first fetch records no time and creates no state", () => {
    const clone = makeRepo();
    sh(clone, "git", ["remote", "add", "origin", join(clone, "no-such-remote")]);
    const res = fetchIfDue(clone, at("2026-11-07T10:00:00Z"));
    expect(res.ok).toBe(false);
    expect(lastFetch(clone)).toBeNull();
  });

  test("an unparsable state file is an error naming it, and nothing is fetched", () => {
    const r = makeRemote();
    write(r.clone, { [STATE_FILE]: "{oops" });
    r.publish(one);
    const before = head(r.clone);
    const res = fetchIfDue(r.clone, at("2026-11-07T10:00:00Z"));
    expect(!res.ok && res.error).toContain(".commons/state.json");
    expect(head(r.clone)).toBe(before);
    expect(readFileSync(join(r.clone, STATE_FILE), "utf8")).toBe("{oops");
  });
});

describe("the state file stays out of git status", () => {
  test("after a fetch, in a clone whose .gitignore lists .commons/", () => {
    const r = makeRemote({ ".gitignore": ".commons/\n" });
    fetchIfDue(r.clone, at("2026-11-07T10:00:00Z"));
    expect(sh(r.clone, "git", ["status", "--porcelain"])).toBe("");
  });
});
