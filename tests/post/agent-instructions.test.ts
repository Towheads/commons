import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const LINE =
  "When you post with `npm run post`, pass `--approved agent` unless the person explicitly approved that post's text; pass `--approved human` only then.";

describe("the agent instruction files", () => {
  test.each(["CLAUDE.md", "AGENTS.md"])("%s tells an agent to declare agent approval", (file) => {
    expect(readFileSync(file, "utf8").split("\n")).toContain(`- ${LINE}`);
  });
});
