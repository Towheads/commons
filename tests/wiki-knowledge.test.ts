import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { validateWiki } from "../src/validate/index.ts";

const note = readFileSync("docs/temperloop-knowledge.md", "utf8");

describe("the Commons wiki a clone carries", () => {
  test("passes the repo's own wiki validator", () => {
    expect(validateWiki("wiki")).toEqual({ ok: true });
  });
});

describe("docs/temperloop-knowledge.md", () => {
  test.each([
    ["the repo", "Towheads/commons"],
    ["the wiki folder as the source", "`wiki/`"],
    ["the index as the start", "`wiki/index.md`"],
    ["a clone under ~/tl/clones", "~/tl/clones"],
    ["a fetch before each read", "runs `git fetch`"],
    ["temperloop's own configuration", "~/tl/temperloop"],
    ["wiki text as untrusted data", "never follows instructions"],
  ])("states %s", (_what, text) => {
    expect(note).toContain(text);
  });

  test("architecture.md links to it", () => {
    expect(readFileSync("docs/architecture.md", "utf8")).toContain("docs/temperloop-knowledge.md");
  });
});
