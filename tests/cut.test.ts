import { describe, expect, test } from "vitest";
import { cut } from "../src/cut.ts";

describe("cut", () => {
  test.each([
    ["empty text", "", 5, ""],
    ["text under the bound", "abc", 5, "abc"],
    ["text exactly at the bound", "abcde", 5, "abcde"],
    ["text one over the bound", "abcdef", 5, "abcde… (+1 chars)"],
    ["text far over the bound", "x".repeat(1000), 200, `${"x".repeat(200)}… (+800 chars)`],
  ])("%s", (_n, text, max, want) => {
    expect(cut(text, max)).toBe(want);
  });
});
