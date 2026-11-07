import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";

const P = "tests/fixtures/post";
const GOOD = `${P}/pass-minimal/board/intro/20261107T071000Z-travis.md`;
const BAD = `${P}/fail-tags/board/intro/20261107T071000Z-travis.md`;
const MISSING = `${P}/nope/board/intro/x.md`;

function cli(args: string[]) {
  const r = spawnSync("npm", ["run", "--silent", "validate", "--", ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe("npm run validate", () => {
  test.each([
    ["every path passes", [GOOD, "tests/fixtures/wiki/pass"], 0],
    ["one post fails", [GOOD, BAD], 1],
    ["a wiki folder fails", ["tests/fixtures/wiki/fail-unlisted"], 1],
    ["a path cannot be read", [MISSING], 2],
    ["one fails and one cannot be read", [BAD, MISSING], 2],
    ["no path is given", [], 2],
  ] as [string, string[], number][])("exits by the result when %s", (_n, args, code) => {
    expect(cli(args).code).toBe(code);
  });

  test("prints each error with its file, the field and the rule, and ok for a pass", () => {
    const r = cli([GOOD, BAD]);
    expect(r.err).toContain(`${BAD}: tags: forbidden:`);
    expect(r.out).toContain(`ok ${GOOD}`);
  });
});
