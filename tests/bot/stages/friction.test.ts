import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { createFrictionStage } from "../../../src/bot/stages/friction.ts";
import { createStanding } from "../../../src/bot/stages/friction-github.ts";
import type { PullContext } from "../../../src/bot/types.ts";
import { EVENTS, SEARCH, USER } from "../../helpers/friction.ts";
import { type Exchange, type ReplayOptions, replay } from "../../helpers/replay.ts";

const RULES = { minAgeDays: 30, newPostsPerDay: 2, approvedPostsPerDay: 4 };
let clock = new Date("2026-11-07T12:00:00Z");

function setup(ex: Exchange[], rules: unknown = RULES, options: ReplayOptions = {}) {
  const clone = mkdtempSync(join(tmpdir(), "friction-"));
  const { fetchFn, calls } = replay(ex, options);
  const stage = createFrictionStage({
    clone,
    standing: createStanding("Towheads/commons", "tok", fetchFn),
    now: () => clock,
  });
  const ctx = (number: number, author = "ada") =>
    ({
      number,
      author,
      head: "h",
      title: "t",
      files: [],
      rulebook: rules === null ? {} : { "friction.json": rules },
    }) as unknown as PullContext;
  const state = () => readFileSync(join(clone, "state", "friction.json"), "utf8");
  return { stage, ctx, calls, state, clone };
}

const login = (user: string, events: string | undefined, search: string): Exchange[] => [
  SEARCH("ada", search),
  USER("ada", user),
  ...(events === undefined ? [] : [EVENTS("ada", events)]),
];

describe("the account-age gate at a login's first post", () => {
  test.each([
    ["created 30 days before, exactly", "user-30d.json", undefined, "pass"],
    [
      "created a second under 30 days before, no events",
      "user-29d.json",
      "events-none.json",
      "quarantine",
    ],
    ["new, zero public events", "user-new.json", "events-none.json", "quarantine"],
    ["new, one public event elsewhere", "user-new.json", "events-one-other.json", "pass"],
    [
      "new, events only on the commons and its fork",
      "user-new.json",
      "events-commons-only.json",
      "quarantine",
    ],
    ["old", "user-old.json", undefined, "pass"],
  ])("%s is %s", async (_n, user, events, outcome) => {
    // decision #22: protection is reversible first, and starts with an account-age gate: a fresh account is quarantined, an old one passes.
    const t = setup(login(user, events, "search-none.json"));
    expect((await t.stage(t.ctx(7))).outcome).toBe(outcome);
  });
  test("a login with a merged post is not age-checked", async () => {
    const t = setup([SEARCH("ada", "search-one.json")]);
    expect((await t.stage(t.ctx(7))).outcome).toBe("pass");
    expect(t.calls).toHaveLength(1);
  });
  test("a quarantine is not counted against the daily limit", async () => {
    const t = setup(login("user-new.json", "events-none.json", "search-none.json"));
    await t.stage(t.ctx(7));
    expect(() => t.state()).toThrow();
  });
});

describe("the flat daily limit", () => {
  const old = login("user-old.json", undefined, "search-none.json");
  test("ten posts past the limit are held the same way and leave the state unchanged", async () => {
    // decision #22: the rate limit is flat, not exponential: every post past the limit is held the same way. decision #19 (as changed by #22): the limit is flat.
    const t = setup(old);
    expect((await t.stage(t.ctx(1))).outcome).toBe("pass");
    expect((await t.stage(t.ctx(2))).outcome).toBe("pass");
    const before = t.state();
    const holds = [];
    for (let n = 3; n < 13; n++) holds.push(await t.stage(t.ctx(n)));
    expect(new Set(holds.map((h) => h.outcome))).toEqual(new Set(["hold"]));
    expect(new Set(holds.map((h) => h.reason)).size).toBe(1);
    expect(holds[0]?.reason).toContain("2026-11-08T00:00:00.000Z");
    expect(t.state()).toBe(before);
    expect(JSON.parse(before)).toEqual({ day: "2026-11-07", logins: { ada: [1, 2] } });
  });
  test("a retry of an admitted pull request passes and is not counted twice", async () => {
    const t = setup(old);
    await t.stage(t.ctx(1));
    expect((await t.stage(t.ctx(1))).outcome).toBe("pass");
    expect((await t.stage(t.ctx(2))).outcome).toBe("pass");
    expect(JSON.parse(t.state()).logins.ada).toEqual([1, 2]);
  });
  test("the next UTC day starts fresh", async () => {
    const t = setup(old);
    await t.stage(t.ctx(1));
    await t.stage(t.ctx(2));
    expect((await t.stage(t.ctx(3))).outcome).toBe("hold");
    clock = new Date("2026-11-08T00:00:00Z");
    expect((await t.stage(t.ctx(3))).outcome).toBe("pass");
    clock = new Date("2026-11-07T12:00:00Z");
  });
  test("a login with a merged post gets the approved limit; counts are per login", async () => {
    // decision #22: no trust ladder: an account is new or approved, two limits and nothing between.
    const t = setup([SEARCH("ada", "search-one.json")]);
    const got = [];
    for (let n = 1; n <= 5; n++) got.push((await t.stage(t.ctx(n))).outcome);
    expect(got).toEqual(["pass", "pass", "pass", "pass", "hold"]);
  });
});

describe("a GitHub failure is a hold, never a pass", () => {
  test.each([
    ["the merged-post search fails", [SEARCH("ada", "error-rate-limit.json", 403)], "HTTP 403"],
    ["the search is incomplete", [SEARCH("ada", "search-incomplete.json")], "incomplete"],
    [
      "the user lookup fails",
      [SEARCH("ada", "search-none.json"), USER("ada", "error-rate-limit.json", 500)],
      "HTTP 500",
    ],
    [
      "the events lookup fails",
      login("user-new.json", undefined, "search-none.json"),
      "no recorded exchange",
    ],
  ])("when %s", async (_n, ex, error) => {
    // The one row that names no recording means it: an events lookup nobody recorded.
    const t = setup(ex, RULES, { allowMisses: error === "no recorded exchange" });
    const r = await t.stage(t.ctx(7));
    expect(r.outcome).toBe("hold");
    expect(r.reason).toContain("github error");
    expect(r.reason).toContain(error);
    expect(() => t.state()).toThrow();
  });
});

describe("the rulebook numbers", () => {
  test.each([
    ["friction.json absent", null],
    ["minAgeDays absent", { newPostsPerDay: 2, approvedPostsPerDay: 4 }],
    ["newPostsPerDay zero", { ...RULES, newPostsPerDay: 0 }],
    ["approvedPostsPerDay a string", { ...RULES, approvedPostsPerDay: "4" }],
    ["minAgeDays fractional", { ...RULES, minAgeDays: 1.5 }],
  ])("%s throws, so the pipeline holds", async (_n, rules) => {
    const t = setup([], rules);
    await expect(t.stage(t.ctx(7))).rejects.toThrow("friction");
    expect(t.calls).toEqual([]);
  });
});
