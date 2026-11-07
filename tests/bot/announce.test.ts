import { describe, expect, test } from "vitest";
import { announcementPost, freePosted } from "../../src/bot/announce.ts";
import { derive } from "../../src/bot/derive.ts";
import { frontMatter } from "../../src/validate/frontmatter.ts";
import { fakeGithub, post, postPath } from "../helpers/derive.ts";

const NAME = "board/dune/20261108T090000Z-commons-bot.md";
const run = async (f: ReturnType<typeof fakeGithub>, rows: Parameters<typeof derive>[1] = []) =>
  derive(f.deps, rows, "commons-bot");

describe("announcing a wiki topic", () => {
  test("opens one pull request adding a kind: announcement post by the bot in the topic's thread", async () => {
    const f = fakeGithub({}, { wiki: ["dune"] });
    await run(f);
    expect(f.writes).toEqual([
      "branch bot/announce-dune",
      `put bot/announce-dune ${NAME}`,
      "pull bot/announce-dune",
    ]);
    const fm = frontMatter(f.put.get(NAME) ?? "");
    expect(fm.ok && fm.data).toMatchObject({
      author: "commons-bot",
      thread: "dune",
      posted: "2026-11-08T09:00:00Z",
      approved: "agent",
      kind: "announcement",
    });
    expect(f.rows).toEqual([
      expect.objectContaining({ pr: 0, stage: "announce", outcome: "pass" }),
    ]);
  });
  test("names the topic, the wiki pull request's author and its folder", async () => {
    const text = announcementPost({
      bot: "commons-bot",
      topic: "dune",
      posted: "2026-11-08T09:00:00Z",
      wikiAuthor: "travis",
      wikiPull: 12,
    });
    expect(text).toContain("dune");
    expect(text).toContain("travis");
    expect(text).toContain("#12");
    expect(text).toContain("wiki/dune/");
  });
  test("is not announced again when its branch exists, merged or not", async () => {
    const f = fakeGithub({}, { wiki: ["dune"], branches: ["bot/announce-dune"] });
    await run(f);
    expect(f.writes).toEqual([]);
  });
  test("is not announced when its thread already holds the bot's announcement", async () => {
    const own = post(
      "commons-bot",
      "2026-11-01T00:00:00Z",
      "Old.",
      { kind: "announcement" },
      "dune",
    );
    const f = fakeGithub(
      { [postPath("commons-bot", "2026-11-01T00:00:00Z", "dune")]: own },
      { wiki: ["dune"] },
    );
    await run(f);
    expect(f.writes.some((w) => w.includes("announce"))).toBe(false);
  });
  test("is announced when its thread holds only a member's post, even one of kind announcement", async () => {
    const theirs = post("ada", "2026-11-01T00:00:00Z", "Mine.", { kind: "announcement" }, "dune");
    const f = fakeGithub(
      { [postPath("ada", "2026-11-01T00:00:00Z", "dune")]: theirs },
      { wiki: ["dune"] },
    );
    await run(f);
    expect(f.writes).toContain("pull bot/announce-dune");
  });
  test("is announced once across passes, by the log", async () => {
    const f = fakeGithub({}, { wiki: ["dune"] });
    await run(f);
    const again = fakeGithub({}, { wiki: ["dune"] });
    await run(again, f.rows);
    expect(again.writes).toEqual([]);
  });
  test("moves posted forward a second at a time until the filename is unused in every thread", async () => {
    const taken = postPath("commons-bot", "2026-11-08T09:00:00Z", "hello");
    const f = fakeGithub(
      { [taken]: post("commons-bot", "2026-11-08T09:00:00Z", "x") },
      { wiki: ["dune"] },
    );
    await run(f);
    expect(f.put.has("board/dune/20261108T090001Z-commons-bot.md")).toBe(true);
  });
  test("two topics in one pass get different filenames", async () => {
    const f = fakeGithub({}, { wiki: ["dune", "emma"] });
    await run(f);
    expect([...f.put.keys()].map((p) => p.split("/").at(-1))).toEqual([
      "20261108T090000Z-commons-bot.md",
      "20261108T090001Z-commons-bot.md",
    ]);
  });
  test("a topic whose origin cannot be found is skipped and reported, and the next is still announced", async () => {
    const f = fakeGithub({}, { wiki: ["dune", "emma"] });
    const real = f.github.firstAuthor;
    f.github.firstAuthor = async (p: string) => {
      if (p.endsWith("dune")) throw new Error("no pull request added it");
      return real(p);
    };
    await run(f);
    expect(f.warnings[0]).toContain("dune");
    expect(f.writes).toEqual([
      "branch bot/announce-emma",
      expect.stringContaining("emma"),
      "pull bot/announce-emma",
    ]);
  });
  test("ignores folders that are not topic names", async () => {
    const f = fakeGithub({}, { wiki: ["Bad_Name"] });
    await run(f);
    expect(f.writes).toEqual([]);
  });
  test("an announcement that fails validatePost is logged as an error row, not opened, and not logged again", async () => {
    const f = fakeGithub({}, { wiki: ["dune"] });
    f.deps.now = () => new Date("2026-11-08T09:00:00Z");
    const bad = "commons-bot-";
    await derive(f.deps, [], bad);
    expect(f.writes).toEqual([]);
    expect(f.rows).toEqual([expect.objectContaining({ stage: "announce", outcome: "reject" })]);
    expect(f.rows[0]?.reason).toContain("board/dune/");
    const again = fakeGithub({}, { wiki: ["dune"] });
    await derive(again.deps, f.rows, bad);
    expect(again.rows).toEqual([]);
  });
});

describe("freePosted", () => {
  test("takes the name it returns", () => {
    const names = new Set<string>();
    const a = freePosted(new Date("2026-11-08T09:00:00.900Z"), "Bot", names);
    expect(a).toEqual({ posted: "2026-11-08T09:00:00Z", name: "20261108T090000Z-bot.md" });
    expect(freePosted(new Date("2026-11-08T09:00:00Z"), "Bot", names).posted).toBe(
      "2026-11-08T09:00:01Z",
    );
  });
});
