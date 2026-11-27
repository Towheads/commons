import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { approvedPath } from "../../src/bot/approved.ts";
import { hold, isApproveWord } from "../../src/bot/stages/hold.ts";
import { heldRow, holdWorld } from "../helpers/bot.ts";

const HELD = "2026-11-07T08:00:00Z";
const LATER = "2026-11-07T09:00:00Z";
const says = (author: string, body: string, at = LATER) => ({ author, body, at });
const labeled = (actor: string, label: string, at = LATER) => ({
  event: "labeled",
  label,
  actor,
  at,
});
const one = { pulls: [{ number: 7, author: "ada", posted: "2026-11-07T07:00:00Z" }] };

describe("a post whose author has no approved post", () => {
  test("is held with reason first-post", async () => {
    const w = holdWorld(one);
    expect(await hold(w.ctx(7))).toEqual({ outcome: "hold", reason: "first-post" });
  });
  test("is held even when the approver already spoke, until the bot has held this head", async () => {
    const w = holdWorld({
      ...one,
      comments: { 7: [says("travis", "approve", "2026-11-07T07:30:00Z")] },
    });
    expect((await hold(w.ctx(7))).outcome).toBe("hold");
  });
  test("is held, and a later post by an approved author passes, case folded", async () => {
    const w = holdWorld({ pulls: [{ number: 7, author: "Ada" }], approved: ["ada"] });
    expect(await hold(w.ctx(7))).toMatchObject({ outcome: "pass" });
    const other = holdWorld({ pulls: [{ number: 7, author: "Ada" }], approved: ["bob"] });
    expect((await hold(other.ctx(7))).reason).toBe("first-post");
  });
  test("is held, with the error in the log, when the approved file does not parse", async () => {
    const w = holdWorld({ ...one, approved: [] });
    writeFileSync(approvedPath(w.dirs.clone), "{");
    await expect(hold(w.ctx(7))).rejects.toThrow(/approved logins/);
  });
});

describe("the owner's wiki change", () => {
  const owner = { "format.json": { owner: "Travis" } };
  const by = (author: string, paths: { path: string; previous?: string }[], rulebook = owner) =>
    holdWorld({ pulls: [{ number: 7, author }], files: { 7: paths }, rulebook, approved: [] });
  const wiki = [{ path: "wiki/a/a.md" }, { path: "wiki/a/after.png" }];
  test("passes with a reason naming it, and never reads or writes the approved list", async () => {
    const w = by("travis", wiki);
    writeFileSync(approvedPath(w.dirs.clone), "{");
    const got = await hold(w.ctx(7));
    expect(got).toMatchObject({ outcome: "pass" });
    expect(readFileSync(approvedPath(w.dirs.clone), "utf8")).toBe("{");
    expect(got.reason).toContain("owner's wiki change");
  });
  test("passes a wiki file renamed inside wiki/, the owner's login in any case", async () => {
    const w = by("TRAVIS", [{ path: "wiki/b.md", previous: "wiki/a.md" }]);
    expect((await hold(w.ctx(7))).outcome).toBe("pass");
  });
  test.each([
    ["the owner's post", "travis", [{ path: "board/t/2026110700000Z-travis.md" }], owner],
    ["a wiki file mixed with a post", "travis", [...wiki, { path: "board/t/x.md" }], owner],
    ["a file moved out of wiki/", "travis", [{ path: "wiki/b.md", previous: "docs/a.md" }], owner],
    ["a file outside wiki/", "travis", [{ path: "wikipedia/a.md" }], owner],
    ["a member's wiki change", "ada", wiki, owner],
    ["no files", "travis", [], owner],
    ["a rulebook with no format.json", "travis", wiki, {}],
    ["a rulebook with a malformed owner", "travis", wiki, { "format.json": { owner: 3 } }],
  ])("still holds %s with no approved post", async (_n, author, paths, rulebook) => {
    const w = by(author, paths, rulebook as typeof owner);
    expect(await hold(w.ctx(7))).toEqual({ outcome: "hold", reason: "first-post" });
  });
});

describe("the approve word", () => {
  test.each(["approve", "Approve", "APPROVE", " approve\n", "\tapprove  "])("%j counts", (b) => {
    expect(isApproveWord(b)).toBe(true);
  });
  test.each(["approve.", "not approve", "approved", "please approve", "", "app rove"])(
    "%j does not",
    (b) => {
      expect(isApproveWord(b)).toBe(false);
    },
  );
});

describe("the approver's word", () => {
  const held = { ...one, rows: [heldRow(7, HELD)] };
  test.each([
    ["a comment of just approve", { comments: { 7: [says("travis", "Approve\n")] } }],
    ["the approved label", { events: { 7: [labeled("travis", "approved")] } }],
    [
      "a comment from the approver in another case",
      { comments: { 7: [says("Travis", "approve")] } },
    ],
  ])("%s releases the hold and records the login", async (_name, extra) => {
    const w = holdWorld({ ...held, ...extra });
    expect(await hold(w.ctx(7))).toMatchObject({ outcome: "pass" });
    expect(JSON.parse(readFileSync(approvedPath(w.dirs.clone), "utf8"))).toEqual(["ada"]);
  });
  test.each([
    ["approve from another account", { comments: { 7: [says("mallory", "approve")] } }],
    ["the author approving their own post", { comments: { 7: [says("ada", "approve")] } }],
    [
      "the approved label from another account",
      { events: { 7: [labeled("mallory", "approved")] } },
    ],
    ["another label from the approver", { events: { 7: [labeled("travis", "wontfix")] } }],
    [
      "an unlabel event",
      { events: { 7: [{ ...labeled("travis", "approved"), event: "unlabeled" }] } },
    ],
    [
      "a comment that only contains the word",
      { comments: { 7: [says("travis", "approve this")] } },
    ],
    [
      "a word said before the bot held this head",
      { comments: { 7: [says("travis", "approve", "2026-11-07T07:59:00Z")] } },
    ],
  ])("%s does nothing", async (_name, extra) => {
    const w = holdWorld({ ...held, ...extra });
    expect(await hold(w.ctx(7))).toEqual({ outcome: "hold", reason: "first-post" });
    expect(() => readFileSync(approvedPath(w.dirs.clone))).toThrow(/ENOENT/);
  });
  test("does not carry over to a new head commit the author pushed after it", async () => {
    const w = holdWorld({
      pulls: [{ number: 7, author: "ada", head: "new" }],
      rows: [heldRow(7, HELD, "old"), heldRow(7, "2026-11-07T09:30:00Z", "new")],
      comments: { 7: [says("travis", "approve", LATER)] },
    });
    expect((await hold(w.ctx(7))).outcome).toBe("hold");
    const again = holdWorld({
      pulls: [{ number: 7, author: "ada", head: "new" }],
      rows: [heldRow(7, HELD, "old"), heldRow(7, "2026-11-07T09:30:00Z", "new")],
      comments: { 7: [says("travis", "approve", "2026-11-07T09:45:00Z")] },
    });
    expect((await hold(again.ctx(7))).outcome).toBe("pass");
  });
  test("with no approver configured throws, so the post is held by the pipeline", async () => {
    const w = holdWorld(held);
    const ctx = w.ctx(7);
    await expect(hold({ ...ctx, world: { ...ctx.world, approver: undefined } })).rejects.toThrow(
      /approver/,
    );
  });
});
