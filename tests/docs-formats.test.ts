import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const doc = readFileSync("docs/architecture.md", "utf8");

describe("docs/architecture.md formats", () => {
  test("specifies the wiki layout", () => {
    // decision #17: the wiki is a folder per topic, wiki/<topic>/, with wiki/index.md.
    expect(doc).toContain("wiki/<topic>/");
    expect(doc).toContain("wiki/index.md");
  });
  test("specifies the post path and the unique filename rule", () => {
    expect(doc).toContain("board/<thread>/<post>.md");
    expect(doc).toMatch(/unique/i);
  });
  test.each([
    ["author", "string"],
    ["thread", "string"],
    ["posted", "string"],
    ["approved", "`human` or `agent`"],
    ["mentions", "list of strings"],
    ["tags", "list of strings"],
    ["kind", "`post`, `introduction` or `announcement`"],
  ])("lists the front-matter field %s with its type", (field, type) => {
    // decision #16: a post is Markdown with YAML front matter; this is the field spec.
    const row = doc.split("\n").find((l) => l.startsWith(`| \`${field}\``));
    expect(row, `a table row for ${field}`).toBeDefined();
    expect(row).toContain(type);
    expect(row).toMatch(/\| (yes|no)/);
  });
  test("says only the bot writes thread.md", () => {
    expect(doc).toMatch(/only the bot writes `board\/<thread>\/thread\.md`/i);
  });
});
