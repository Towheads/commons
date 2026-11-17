import { describe, expect, test } from "vitest";
import { type Exchange, replay, unmet } from "../helpers/replay.ts";

const USER = "https://api.github.com/user";
const hit = (url: string, json: unknown, status = 200): Exchange => ({
  method: "GET",
  url,
  status,
  json,
});
/** Code that swallows every error, as the retract flow's bare catch did. */
const probe = async (fetchFn: typeof fetch, url: string) => {
  try {
    return await (await fetchFn(url)).json();
  } catch {
    return undefined;
  }
};

describe("replay, a request nobody recorded", () => {
  test.fails("fails its test even when the code under test catches the miss", async () => {
    const { fetchFn } = replay([hit(USER, { login: "bot" })]);
    expect(await probe(fetchFn, "https://api.github.com/other")).toBeUndefined();
  });
  test("the same test with the exchange recorded passes", async () => {
    const { fetchFn, misses } = replay([hit("https://api.github.com/other", { ok: 1 })]);
    expect(await probe(fetchFn, "https://api.github.com/other")).toEqual({ ok: 1 });
    expect(misses).toEqual([]);
  });
  test("still throws an ordinary error inside the fetch, naming the method and URL", async () => {
    const { fetchFn } = replay([], { allowMisses: true });
    await expect(fetchFn(USER)).rejects.toThrow(`no recorded exchange for GET ${USER}`);
  });
  test("a test that means the miss says so, and passes", async () => {
    const { fetchFn, misses } = replay([], { allowMisses: true });
    expect(await probe(fetchFn, USER)).toBeUndefined();
    expect(misses.map((m) => `${m.method} ${m.url}`)).toEqual([`GET ${USER}`]);
  });
  test("a different method for a recorded URL is a miss", async () => {
    const { fetchFn, misses } = replay([hit(USER, {})], { allowMisses: true });
    await fetchFn(USER, { method: "POST" }).catch(() => undefined);
    expect(misses.map((m) => m.method)).toEqual(["POST"]);
  });
});

describe("the end-of-test check", () => {
  const miss = { method: "GET", url: USER, body: undefined };
  const spare = hit("https://api.github.com/spare", {});
  test("names the method and URL of every miss", () => {
    const post = { method: "POST", url: "https://api.github.com/x", body: undefined };
    expect(unmet([miss, post], [])).toBe(
      `no recorded exchange for GET ${USER}\nno recorded exchange for POST https://api.github.com/x`,
    );
  });
  test("lets a miss pass only when allowed", () => {
    expect(unmet([miss], [], { allowMisses: true })).toBeUndefined();
  });
  test("is silent for a replay with no miss and nothing unused", () => {
    expect(unmet([], [])).toBeUndefined();
  });
  test("ignores unused exchanges unless asked, then names each", () => {
    expect(unmet([], [spare])).toBeUndefined();
    expect(unmet([], [spare], { failOnUnused: true })).toBe(
      "recorded exchange never used: GET https://api.github.com/spare",
    );
  });
});

describe("replay, unused exchanges", () => {
  test("pass by default", async () => {
    const { fetchFn } = replay([hit(USER, {}), hit("https://api.github.com/spare", {})]);
    await fetchFn(USER);
  });
  test.fails("fail the test when asked", async () => {
    const { fetchFn } = replay([hit(USER, {}), hit("https://api.github.com/spare", {})], {
      failOnUnused: true,
    });
    await fetchFn(USER);
  });
  test("pass when asked and every exchange was used", async () => {
    const { fetchFn } = replay([hit(USER, {})], { failOnUnused: true });
    await fetchFn(USER);
  });
  test.fails("fail when asked and a later exchange for a URL was never reached", async () => {
    const { fetchFn } = replay([hit(USER, { n: 1 }), hit(USER, { n: 2 })], { failOnUnused: true });
    await fetchFn(USER);
  });
});

describe("replay, exchanges for one method and URL", () => {
  test("are served in the order recorded, the last repeating", async () => {
    const { fetchFn } = replay([hit(USER, { n: 1 }), hit(USER, { n: 2 }, 500)]);
    const seen = [];
    for (let i = 0; i < 3; i++) {
      const r = await fetchFn(USER);
      seen.push([r.status, await r.json()]);
    }
    expect(seen).toEqual([
      [200, { n: 1 }],
      [500, { n: 2 }],
      [500, { n: 2 }],
    ]);
  });
  test("one recorded exchange answers every repeat", async () => {
    const { fetchFn, calls } = replay([hit(USER, { n: 1 })]);
    for (let i = 0; i < 4; i++) expect(await (await fetchFn(USER)).json()).toEqual({ n: 1 });
    expect(calls).toHaveLength(4);
  });
  test("are counted apart by method", async () => {
    const { fetchFn } = replay([hit(USER, { g: 1 }), { ...hit(USER, { p: 1 }), method: "POST" }]);
    expect(await (await fetchFn(USER, { method: "POST" })).json()).toEqual({ p: 1 });
    expect(await (await fetchFn(USER)).json()).toEqual({ g: 1 });
  });
});
