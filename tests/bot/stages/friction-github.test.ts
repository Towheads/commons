import { describe, expect, test } from "vitest";
import { createStanding } from "../../../src/bot/stages/friction-github.ts";
import { EVENTS, SEARCH, USER } from "../../helpers/friction.ts";
import { replay } from "../../helpers/replay.ts";

const standing = (ex: Parameters<typeof replay>[0]) => {
  const r = replay(ex);
  return { ...r, s: createStanding("Towheads/commons", "tok", r.fetchFn) };
};

describe("the friction stage's GitHub reads", () => {
  test("reads the account's creation time from the users API", async () => {
    const { s } = standing([USER("ada", "user-30d.json")]);
    expect((await s.createdAt("ada")).toISOString()).toBe("2026-10-08T12:00:00.000Z");
  });
  test.each([
    ["no events", "events-none.json", false],
    ["one event on another repository", "events-one-other.json", true],
    ["only the commons and the login's own fork of it", "events-commons-only.json", false],
  ])("activity elsewhere with %s", async (_n, fixture, want) => {
    const { s } = standing([EVENTS("ada", fixture)]);
    expect(await s.hasActivityElsewhere("ada")).toBe(want);
  });
  test.each([
    ["no merged post", "search-none.json", false],
    ["a merged post", "search-one.json", true],
  ])("merged posts: %s", async (_n, fixture, want) => {
    const { s, calls } = standing([SEARCH("ada", fixture)]);
    expect(await s.hasMergedPost("ada")).toBe(want);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });
  test("an incomplete search is an error, not an answer", async () => {
    const { s } = standing([SEARCH("ada", "search-incomplete.json")]);
    await expect(s.hasMergedPost("ada")).rejects.toThrow("incomplete");
  });
  test("an HTTP failure throws with the status", async () => {
    const { s } = standing([USER("ada", "error-rate-limit.json", 403)]);
    await expect(s.createdAt("ada")).rejects.toThrow("HTTP 403");
  });
  test.each([
    ["a short body", "x".repeat(200), "x".repeat(200)],
    ["a long body", "y".repeat(500), `${"y".repeat(200)}… (+300 chars)`],
  ])(
    "an error with %s: the message marks any cut, the log keeps the whole",
    async (_n, body, shown) => {
      const logged: string[] = [];
      const fetchFn = (async () => new Response(body, { status: 500 })) as unknown as typeof fetch;
      const s = createStanding("Towheads/commons", "tok", fetchFn, (m) => logged.push(m));
      await expect(s.createdAt("ada")).rejects.toThrow(`HTTP 500 ${shown}`);
      expect(logged).toHaveLength(1);
      expect(logged[0]).toContain(body);
    },
  );
});
