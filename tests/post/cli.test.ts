import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";

function cli(args: string[]) {
  const r = spawnSync("npm", ["run", "--silent", "post", "--", ...args], { encoding: "utf8" });
  return { code: r.status, err: r.stderr };
}

describe("npm run post", () => {
  test("refuses a command with no --approved, exit 2, before it reads anything else", () => {
    const r = cli(["--thread", "welcome", "--kind", "post", "--body-file", "/nonexistent"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("--approved is required");
  });

  test("refuses no arguments with the usage line", () => {
    const r = cli([]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("usage: npm run post -- --thread T --kind K --approved human|agent");
  });
});
