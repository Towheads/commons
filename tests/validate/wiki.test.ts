import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { validateWiki } from "../../src/validate/index.ts";
import { cleanup, tempDir, write } from "../helpers/repo.ts";

afterEach(cleanup);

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
    // decision #17: the wiki is a folder per topic, wiki/<topic>/, with wiki/index.md; each fixture is one way the layout passes or fails.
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

describe("the wiki layout", () => {
  const entry = (name: string, link: string) => `# Wiki\n\n- [${name}](${link}): about ${name}\n`;
  test("is a folder per topic, with its attachments beside it, and wiki/index.md; flat pages and a missing index are refused", () => {
    // decision #17: the wiki is a folder per topic, wiki/<topic>/<topic>.md, with wiki/index.md.
    const folder = tempDir();
    write(folder, {
      "index.md": entry("alpha", "alpha/alpha.md"),
      "alpha/alpha.md": "about alpha\n",
      "alpha/diagram.png": "png",
    });
    expect(validateWiki(folder)).toEqual({ ok: true });

    const flat = tempDir();
    write(flat, { "index.md": entry("alpha", "alpha.md"), "alpha.md": "about alpha\n" });
    expect(validateWiki(flat).ok).toBe(false);

    const noIndex = tempDir();
    write(noIndex, { "alpha/alpha.md": "about alpha\n" });
    const r = validateWiki(noIndex);
    expect(r.ok).toBe(false);
    expect(r.ok ? [] : r.errors.map((e) => e.rule)).toContain("index-missing");
  });
});
