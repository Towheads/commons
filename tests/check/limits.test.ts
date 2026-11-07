import { afterEach, describe, expect, test } from "vitest";
import { countLines, lineLimitFailures, MAX_LINES } from "../../src/check/limits.ts";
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

describe("the 200-line limit", () => {
  test("the limit is 200", () => {
    expect(MAX_LINES).toBe(200);
  });
  test("a file of 200 lines passes", () => {
    const root = makeRepo({ "src/a.ts": lines(200), "tests/b.ts": lines(200) });
    expect(lineLimitFailures(root)).toEqual([]);
  });
  test("a file of 201 lines fails, naming the file", () => {
    const root = makeRepo({ "src/deep/a.ts": lines(201), "tests/b.ts": lines(200) });
    expect(lineLimitFailures(root)).toEqual(["src/deep/a.ts: 201 lines, over the limit of 200"]);
  });
  test("a file under tests/ of 201 lines fails", () => {
    const root = makeRepo({ "tests/count": lines(201) });
    expect(lineLimitFailures(root)).toHaveLength(1);
  });
  test("a long file outside src/ and tests/, or untracked, is not counted", () => {
    const root = makeRepo({ "docs/a.md": lines(500) });
    write(root, { "src/untracked.ts": lines(500) });
    expect(lineLimitFailures(root)).toEqual([]);
  });
});
