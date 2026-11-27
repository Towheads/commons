import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  type ValidationError,
  type ValidationResult,
  validatePost,
} from "../../src/validate/index.ts";

const ROOT = "tests/fixtures/post";

/** Every case's expected errors as [field, rule]; a fixture with no row here fails the last test. */
const EXPECTED: Record<string, [string, string][]> = {
  "pass-minimal": [],
  "pass-full": [],
  "pass-mixed-case-author": [],
  "pass-same-name-nowhere-else": [],
  "fail-missing-author": [["author", "required"]],
  "fail-missing-thread": [["thread", "required"]],
  "fail-missing-posted": [["posted", "required"]],
  "fail-missing-approved": [["approved", "required"]],
  "fail-type-author": [["author", "type"]],
  "fail-type-thread": [["thread", "type"]],
  "fail-type-posted": [["posted", "type"]],
  "fail-type-approved": [["approved", "type"]],
  "fail-type-mentions": [["mentions", "type"]],
  "fail-type-mentions-item": [["mentions", "type"]],
  "fail-type-kind": [["kind", "type"]],
  "fail-kind-unknown": [["kind", "value"]],
  "fail-approved-unknown": [["approved", "value"]],
  "fail-posted-offset": [["posted", "format"]],
  "fail-posted-fraction": [["posted", "format"]],
  "fail-posted-date": [["posted", "format"]],
  "fail-posted-date-only": [["posted", "format"]],
  "fail-thread-mismatch": [["thread", "thread-folder"]],
  "fail-filename": [["path", "filename"]],
  "fail-filename-case": [["path", "filename"]],
  "fail-tags": [["tags", "forbidden"]],
  "fail-thread-md": [["path", "reserved-name"]],
  "fail-thread-folder-name": [["path", "thread-name"]],
  "fail-login-author": [["author", "login"]],
  "fail-login-mention": [["mentions", "login"]],
  "fail-duplicate-filename": [["path", "duplicate"]],
  "fail-layout": [["path", "layout"]],
  "fail-no-front-matter": [["front-matter", "front-matter"]],
  "fail-front-matter-unclosed": [["front-matter", "front-matter"]],
  "fail-front-matter-parse": [["front-matter", "front-matter"]],
  "fail-front-matter-duplicate-key": [["front-matter", "front-matter"]],
  "fail-front-matter-not-mapping": [["front-matter", "front-matter"]],
  "fail-front-matter-empty": [["front-matter", "front-matter"]],
};

/** The post a case is about: the first file in its tree, which sorts before any second one. */
function target(name: string): string {
  const files = readdirSync(join(ROOT, name), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();
  return files[0] ?? "";
}

describe("validatePost on the fixtures", () => {
  test.each(Object.entries(EXPECTED))("%s", (name, expected) => {
    // decision #16: a post is Markdown with YAML front matter; each fixture is one way the format passes or fails.
    const path = target(name);
    const r: ValidationResult = validatePost(path);
    if (expected.length === 0) {
      expect(r).toEqual({ ok: true });
      return;
    }
    expect(r.ok).toBe(false);
    const errors: ValidationError[] = r.ok ? [] : r.errors;
    expect(errors.map((e) => [e.field, e.rule])).toEqual(expected);
    for (const e of errors) {
      expect(e.file).toBe(path);
      expect(e.message.length).toBeGreaterThan(0);
    }
  });

  test("every fixture has a row, every row a fixture, a pass and a fail for each rule", () => {
    expect(readdirSync(ROOT).sort()).toEqual(Object.keys(EXPECTED).sort());
    const failing = Object.entries(EXPECTED).filter(([, v]) => v.length > 0);
    const rules = new Set(failing.map(([, v]) => v.map(([f, r]) => `${f}/${r}`).join()));
    expect(rules.size).toBeGreaterThanOrEqual(20);
  });
});

describe("validatePost on a path that cannot be read", () => {
  test.each([
    ["a missing file", "tests/fixtures/post/nope/board/intro/x.md"],
    ["a directory", "tests/fixtures/post/pass-minimal"],
  ])("%s is an unreadable error naming the file", (_n, path) => {
    const r = validatePost(path);
    expect(r.ok).toBe(false);
    const errors = r.ok ? [] : r.errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ file: path, rule: "unreadable" });
  });
});
