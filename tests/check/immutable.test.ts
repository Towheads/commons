import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { immutableFailures, parseNameStatus, resolveBase } from "../../src/check/immutable.ts";
import { cleanup, commit, makeRepo, sh, write } from "../helpers/repo.ts";

afterEach(cleanup);

const base = { CHECK_BASE: "main" };

/** A repo whose main holds the given files, on a branch `work` cut from it. */
function onBranch(files: Record<string, string>): string {
  const root = makeRepo(files);
  sh(root, "git", ["checkout", "-q", "-b", "work"]);
  return root;
}

describe("tests/count never falls below the base's", () => {
  test("lowering it fails, even with the tests deleted inside a file that stays", () => {
    const root = onBranch({ "tests/count": "60\n", "tests/a.test.ts": "a\n" });
    write(root, { "tests/count": "50\n", "tests/a.test.ts": "fewer\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual(["tests/count: 50, below 60 on the base"]);
  });
  test("an uncommitted lowering is caught too", () => {
    const root = onBranch({ "tests/count": "60\n" });
    write(root, { "tests/count": "59\n" });
    expect(immutableFailures(root, base)).toHaveLength(1);
  });
  test("deleting it, or making it not an integer, fails", () => {
    const root = onBranch({ "tests/count": "60\n" });
    write(root, { "tests/count": "many\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([
      "tests/count: missing or not an integer, below 60 on the base",
    ]);
  });
  test("keeping it or raising it passes", () => {
    const root = onBranch({ "tests/count": "60\n" });
    expect(immutableFailures(root, base)).toEqual([]);
    write(root, { "tests/count": "61\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([]);
  });
  test("a base with no tests/count has nothing to fall below", () => {
    const root = onBranch({});
    write(root, { "tests/count": "1\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([]);
  });
});

describe("tests are read-only to the PR", () => {
  test("adding new files, even under tests/issues/, passes", () => {
    const root = onBranch({ "tests/issues/1.test.ts": "a\n" });
    write(root, { "tests/issues/2.test.ts": "b\n", "tests/new.test.ts": "c\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([]);
  });
  test("changing a tests/issues file that exists on the base fails", () => {
    const root = onBranch({ "tests/issues/1.test.ts": "a\n" });
    write(root, { "tests/issues/1.test.ts": "changed\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([
      "tests/issues/1.test.ts: an acceptance test that exists on the base is changed",
    ]);
  });
  test("an uncommitted edit is caught too", () => {
    const root = onBranch({ "tests/issues/1.test.ts": "a\n" });
    write(root, { "tests/issues/1.test.ts": "changed\n" });
    expect(immutableFailures(root, base)).toHaveLength(1);
  });
  test("deleting a tests/issues file fails", () => {
    const root = onBranch({ "tests/issues/1.test.ts": "a\n" });
    rmSync(join(root, "tests/issues/1.test.ts"));
    commit(root);
    expect(immutableFailures(root, base)).toHaveLength(1);
  });
  test("deleting any other test file fails", () => {
    const root = onBranch({ "tests/a.test.ts": "a\n" });
    sh(root, "git", ["rm", "-q", "tests/a.test.ts"]);
    commit(root);
    expect(immutableFailures(root, base)).toEqual([
      "tests/a.test.ts: a test file is deleted or renamed",
    ]);
  });
  test("renaming a test file fails", () => {
    const root = onBranch({ "tests/a.test.ts": "a\n" });
    sh(root, "git", ["mv", "tests/a.test.ts", "tests/b.test.ts"]);
    commit(root);
    expect(immutableFailures(root, base)).toEqual([
      "tests/a.test.ts: a test file is deleted or renamed",
    ]);
  });
  test("editing a test file outside tests/issues/ passes", () => {
    const root = onBranch({ "tests/a.test.ts": "a\n" });
    write(root, { "tests/a.test.ts": "more\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([]);
  });
  test("files outside tests/ are not this rule's", () => {
    const root = onBranch({ "src/a.ts": "a\n" });
    sh(root, "git", ["rm", "-q", "src/a.ts"]);
    commit(root);
    expect(immutableFailures(root, base)).toEqual([]);
  });
  test("the base is the merge base, so main moving ahead is not the PR's change", () => {
    const root = onBranch({ "tests/issues/1.test.ts": "a\n" });
    sh(root, "git", ["checkout", "-q", "main"]);
    write(root, { "tests/issues/1.test.ts": "changed on main\n" });
    commit(root);
    sh(root, "git", ["checkout", "-q", "work"]);
    expect(immutableFailures(root, base)).toEqual([]);
  });
});

describe("the base", () => {
  test("an unresolvable base fails loudly rather than passing", () => {
    const root = makeRepo();
    const out = immutableFailures(root, { CHECK_BASE: "origin/nope" });
    expect(out.join()).toContain("cannot resolve the base 'origin/nope'");
  });
  test("with no CHECK_BASE the default is origin/main", () => {
    const root = makeRepo();
    expect(resolveBase(root, {})).toEqual({
      error: expect.stringContaining("'origin/main'"),
    });
  });
  test("CHECK_BASE=HEAD^ resolves to the parent", () => {
    const root = makeRepo();
    const parent = sh(root, "git", ["rev-parse", "HEAD"]).trim();
    write(root, { x: "1\n" });
    commit(root);
    expect(resolveBase(root, { CHECK_BASE: "HEAD^" })).toEqual({ base: parent });
  });
  test("parseNameStatus pairs statuses with paths", () => {
    expect(parseNameStatus("M\0a b\0D\0c\0")).toEqual([
      ["M", "a b"],
      ["D", "c"],
    ]);
  });
});
