import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { validateWiki } from "../../src/validate/index.ts";

const ROOT = "tests/fixtures/wiki";

/** Every case's expected errors as [file relative to the case, rule]. */
const EXPECTED: Record<string, [string, string][]> = {
  pass: [],
  "pass-attachments": [],
  "fail-no-document": [["beta", "no-document"]],
  "fail-unlisted": [["index.md", "unlisted"]],
  "fail-no-folder": [["index.md", "no-folder"]],
  "fail-index-missing": [["index.md", "index-missing"]],
  "fail-index-entry": [
    ["index.md", "index-entry"],
    ["index.md", "unlisted"],
  ],
  "fail-index-entry-path": [
    ["index.md", "index-entry"],
    ["index.md", "unlisted"],
  ],
  "fail-topic-name": [["Alpha_B", "topic-name"]],
};

describe("validateWiki on the fixtures", () => {
  test.each(Object.entries(EXPECTED))("%s", (name, expected) => {
    const dir = join(ROOT, name);
    const r = validateWiki(dir);
    if (expected.length === 0) {
      expect(r).toEqual({ ok: true });
      return;
    }
    expect(r.ok).toBe(false);
    const errors = r.ok ? [] : r.errors;
    expect(errors.map((e) => [e.file.slice(dir.length + 1), e.rule])).toEqual(expected);
    for (const e of errors) expect(e.message.length).toBeGreaterThan(0);
  });

  test("every fixture has a row and every row a fixture", () => {
    expect(readdirSync(ROOT).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  test("a folder that cannot be read is an unreadable error naming it", () => {
    const r = validateWiki(join(ROOT, "nope"));
    expect(r.ok).toBe(false);
    const errors = r.ok ? [] : r.errors;
    expect(errors[0]).toMatchObject({ file: join(ROOT, "nope"), rule: "unreadable" });
  });
});
