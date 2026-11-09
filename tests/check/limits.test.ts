import { afterEach, describe, expect, test } from "vitest";
import { countLines, lineNotes, NOTE_LINES } from "../../src/check/limits.ts";
import { cleanup, lines, makeRepo, write } from "../helpers/repo.ts";

afterEach(cleanup);

describe("countLines", () => {
  test.each([
    ["", 0],
    ["a", 1],
    ["a\n", 1],
    ["a\nb", 2],
    ["a\n\n", 2],
  ])("%j is %i", (text, n) => {
    expect(countLines(text)).toBe(n);
  });
});

describe("the 200-line note", () => {
  test("the threshold is 200", () => {
    expect(NOTE_LINES).toBe(200);
  });
  test("a tracked file of 200 lines gives no note", () => {
    const root = makeRepo({ "src/a.ts": lines(200), "tests/b.ts": lines(200) });
    expect(lineNotes(root)).toEqual([]);
  });
  test("a tracked file of 201 lines gives a note naming the file", () => {
    const root = makeRepo({ "src/deep/a.ts": lines(201), "tests/b.ts": lines(200) });
    expect(lineNotes(root)).toEqual(["note: src/deep/a.ts: 201 lines, over 200"]);
  });
  test("an untracked file of 201 lines gives a note, and one of 200 does not", () => {
    const root = makeRepo({ "src/a.ts": lines(1) });
    write(root, { "src/new.ts": lines(201), "tests/new.ts": lines(200) });
    expect(lineNotes(root)).toEqual(["note: src/new.ts: 201 lines, over 200"]);
  });
  test("a git-ignored file of 201 lines gives no note", () => {
    const root = makeRepo({ ".gitignore": "src/ignored.ts\n" });
    write(root, { "src/ignored.ts": lines(201) });
    expect(lineNotes(root)).toEqual([]);
  });
  test("a file under tests/ of 201 lines gives a note", () => {
    const root = makeRepo({ "tests/count": lines(201) });
    expect(lineNotes(root)).toHaveLength(1);
  });
  test("a long file outside src/ and tests/ gives no note", () => {
    const root = makeRepo({ "docs/a.md": lines(500) });
    write(root, { "docs/untracked.md": lines(500) });
    expect(lineNotes(root)).toEqual([]);
  });
});
