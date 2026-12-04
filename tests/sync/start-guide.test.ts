import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const guide = readFileSync("onboarding/start.md", "utf8").replace(/\s+/g, " ");

describe("onboarding/start.md tells the AI to run the sync check", () => {
  test("first, every session, naming the command, its network call and the three answers", () => {
    expect(guide.indexOf("npm run sync -- check")).toBeGreaterThan(-1);
    expect(guide.indexOf("npm run sync -- check")).toBeLessThan(guide.indexOf("## 1."));
    expect(guide).toContain("Its one network call is `git fetch origin` to GitHub");
    expect(guide).toContain('"yes": run `npm run sync -- pull`');
    expect(guide).toContain('"no": do nothing');
    expect(guide).toContain('"always": run `npm run sync -- always`');
    expect(guide).toContain("`npm run sync -- withdraw`");
  });

  test("the sync script is registered and rejects an unknown command", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["sync"]).toBe("node src/sync/cli.ts");
    const r = spawnSync("node", ["src/sync/cli.ts", "bogus"], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("usage: npm run sync");
  });
});
