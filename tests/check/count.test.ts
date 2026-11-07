import { afterEach, describe, expect, test } from "vitest";
import { parseVitestJson, readCommitted, testCountFailures } from "../../src/check/count.ts";
import { fixtureProject } from "../helpers/fixture.ts";
import { cleanup, makeRepo } from "../helpers/repo.ts";

afterEach(cleanup);

describe("tests/count", () => {
  test("is a single integer", () => {
    expect(readCommitted(makeRepo({ "tests/count": "12\n" }))).toBe(12);
  });
  test.each(["", "x\n", "1 2\n", "-1\n", "1.5\n"])("%j is not one", (text) => {
    expect(readCommitted(makeRepo({ "tests/count": text }))).toBeUndefined();
  });
  test("a missing file is undefined", () => {
    expect(readCommitted(makeRepo())).toBeUndefined();
  });
});

test("parseVitestJson reads passed and failed counts", () => {
  expect(parseVitestJson('{"numPassedTests":3,"numFailedTests":1}')).toEqual({
    passed: 3,
    failed: 1,
  });
  expect(parseVitestJson("{}")).toEqual({ passed: 0, failed: 0 });
});

describe("the test-count gate, on a fixture project with 3 tests", () => {
  test("passes when the committed count equals the tests vitest reports", () => {
    expect(testCountFailures(fixtureProject({ tests: 3, count: "3\n" }))).toEqual([]);
  });
  test("passes above the committed count", () => {
    expect(testCountFailures(fixtureProject({ tests: 3, count: "2\n" }))).toEqual([]);
  });
  test("fails when one test fewer than committed", () => {
    expect(testCountFailures(fixtureProject({ tests: 3, count: "4\n" }))).toEqual([
      "tests/count: vitest passed 3 tests, below the committed 4",
    ]);
  });
  test("a skipped test does not count", () => {
    const root = fixtureProject({ tests: 3, skipped: 1, count: "4\n" });
    expect(testCountFailures(root)).toEqual([
      "tests/count: vitest passed 3 tests, below the committed 4",
    ]);
  });
  test("fails when a test fails", () => {
    const root = fixtureProject({ tests: 3, failing: 1, count: "2\n" });
    expect(testCountFailures(root)).toEqual(["vitest: the tests did not all pass"]);
  });
  test("fails when tests/count is missing", () => {
    const root = fixtureProject({ tests: 3, count: undefined });
    expect(testCountFailures(root)).toEqual(["tests/count: missing, or not a single integer"]);
  });
});
