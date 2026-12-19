import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { immutableFailures } from "../../src/check/immutable.ts";
import { parseRetired } from "../../src/check/retired.ts";
import { cleanup, commit, makeRepo, sh, write } from "../helpers/repo.ts";

afterEach(cleanup);

const base = { CHECK_BASE: "main" };

function onBranch(files: Record<string, string>): string {
  const root = makeRepo(files);
  sh(root, "git", ["checkout", "-q", "-b", "work"]);
  return root;
}

const FILES = { "tests/count": "100\n", "tests/a.test.ts": "a\n", "tests/b.test.ts": "b\n" };

describe("tests/retired excuses the deletions it lists, in the PR that adds it", () => {
  test("deleting a listed file and lowering the count by its tests passes", () => {
    const root = onBranch(FILES);
    rmSync(join(root, "tests/a.test.ts"));
    write(root, {
      "tests/count": "90\n",
      "tests/retired": "# member code\ntests/a.test.ts 10\n\n",
    });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([]);
  });

  test("a deleted file that is not listed still fails", () => {
    const root = onBranch(FILES);
    rmSync(join(root, "tests/a.test.ts"));
    rmSync(join(root, "tests/b.test.ts"));
    write(root, { "tests/count": "90\n", "tests/retired": "tests/a.test.ts 10\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([
      "tests/b.test.ts: a test file is deleted or renamed",
    ]);
  });

  test("lowering the count by more than the listed tests fails, naming the floor", () => {
    const root = onBranch(FILES);
    rmSync(join(root, "tests/a.test.ts"));
    write(root, { "tests/count": "89\n", "tests/retired": "tests/a.test.ts 10\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([
      "tests/count: 89, below 90 (100 on the base less 10 retired in tests/retired)",
    ]);
  });

  test("a listed file that is still there fails, so a listing cannot lower the count alone", () => {
    const root = onBranch(FILES);
    write(root, { "tests/count": "90\n", "tests/retired": "tests/a.test.ts 10\n" });
    commit(root);
    const got = immutableFailures(root, base);
    expect(got).toContain("tests/a.test.ts: retired, but still there");
    expect(got).toContain("tests/count: 90, below 100 on the base");
  });

  test("a file marked kept stays, and its removed tests count; kept but deleted fails", () => {
    const root = onBranch(FILES);
    write(root, { "tests/count": "97\n", "tests/retired": "tests/a.test.ts 3 kept\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([]);
    rmSync(join(root, "tests/a.test.ts"));
    expect(immutableFailures(root, base)).toEqual([
      "tests/a.test.ts: marked kept, but deleted",
      "tests/a.test.ts: a test file is deleted or renamed",
      "tests/count: 97, below 100 on the base",
    ]);
  });

  test("a listed file that is not on the base fails", () => {
    const root = onBranch(FILES);
    write(root, { "tests/count": "90\n", "tests/retired": "tests/ghost.test.ts 10\n" });
    commit(root);
    expect(immutableFailures(root, base)).toContain(
      "tests/ghost.test.ts: retired, but not a file on the base",
    );
  });

  test("a tests/issues file is never retired", () => {
    const root = onBranch({ ...FILES, "tests/issues/1.test.ts": "i\n" });
    rmSync(join(root, "tests/issues/1.test.ts"));
    write(root, { "tests/count": "90\n", "tests/retired": "tests/issues/1.test.ts 10\n" });
    commit(root);
    const got = immutableFailures(root, base);
    expect(got).toContain("tests/issues/1.test.ts: a tests/issues file is never retired");
    expect(got).toContain("tests/issues/1.test.ts: a test file is deleted or renamed");
  });

  test("a line that is not '<path> <count>' fails", () => {
    const root = onBranch(FILES);
    write(root, { "tests/retired": "tests/a.test.ts ten\n" });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([
      "tests/retired: 'tests/a.test.ts ten' is not '<tests/path> <count>[ kept]'",
    ]);
  });
});

describe("once merged, tests/retired excuses nothing", () => {
  const merged = { ...FILES, "tests/retired": "tests/gone.test.ts 5\n" };

  test("deleting a test file fails even when it is added to the list", () => {
    const root = onBranch(merged);
    rmSync(join(root, "tests/a.test.ts"));
    write(root, {
      "tests/count": "90\n",
      "tests/retired": "tests/gone.test.ts 5\ntests/a.test.ts 10\n",
    });
    commit(root);
    expect(immutableFailures(root, base)).toEqual([
      "tests/retired: exists on the base and is not changed",
      "tests/a.test.ts: a test file is deleted or renamed",
      "tests/count: 90, below 100 on the base",
    ]);
  });

  test("deleting the list itself fails; leaving it alone passes", () => {
    const root = onBranch(merged);
    expect(immutableFailures(root, base)).toEqual([]);
    rmSync(join(root, "tests/retired"));
    commit(root);
    expect(immutableFailures(root, base)).toContain(
      "tests/retired: exists on the base and is not changed",
    );
  });
});

describe("parseRetired", () => {
  test("reads entries, skipping blank lines and # notes", () => {
    expect(parseRetired("# why\n\ntests/a.test.ts 4\ntests/b.test.ts 2 kept\n")).toEqual({
      entries: [
        { path: "tests/a.test.ts", count: 4, kept: false },
        { path: "tests/b.test.ts", count: 2, kept: true },
      ],
      errors: [],
    });
  });
});
