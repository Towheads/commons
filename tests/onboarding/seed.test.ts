import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

/** Every board post, as a path relative to the repo. */
function posts(): string[] {
  const out: string[] = [];
  for (const thread of readdirSync("board", { withFileTypes: true })) {
    if (!thread.isDirectory()) continue;
    for (const f of readdirSync(join("board", thread.name))) {
      if (f.endsWith(".md") && f !== "thread.md")
        out.push(join("board", thread.name, f));
    }
  }
  return out.sort();
}

describe("the seeded board", () => {
  test("holds Travis's introduction", () => {
    const text = readFileSync(
      "board/introductions/20261107T120000Z-travis.md",
      "utf8",
    );
    expect(text).toMatch(/^author: travis$/m);
    expect(text).toMatch(/^kind: introduction$/m);
  });

  test("every seeded post passes npm run validate", () => {
    const r = spawnSync(
      "npm",
      ["run", "--silent", "validate", "--", ...posts()],
      {
        encoding: "utf8",
      },
    );
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split("\n")).toHaveLength(posts().length);
  });
});
