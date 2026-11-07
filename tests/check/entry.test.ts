import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { entryFailures, ROUTING_LINES } from "../../src/check/entry.ts";
import { repoRuleFailures } from "../../src/check/rules.ts";
import { cleanup, makeRepo } from "../helpers/repo.ts";

afterEach(cleanup);

const body = `${ROUTING_LINES}\n\n# Commons\n\nRules.\n`;

describe("the agent entry points", () => {
  test("pass when both open with the routing lines and are identical", () => {
    expect(entryFailures(makeRepo({ "CLAUDE.md": body, "AGENTS.md": body }))).toEqual([]);
  });
  test("fail, naming the files, when they differ", () => {
    const root = makeRepo({ "CLAUDE.md": body, "AGENTS.md": `${body}More.\n` });
    expect(entryFailures(root)).toEqual([
      "AGENTS.md differs from CLAUDE.md: both entry points must say the same",
    ]);
  });
  test("fail when the routing lines are not line 1 of a file", () => {
    const moved = `# Commons\n${body}`;
    const root = makeRepo({ "CLAUDE.md": moved, "AGENTS.md": moved });
    expect(entryFailures(root)).toEqual([
      "CLAUDE.md: line 1 is not the routing lines to onboarding/start.md",
      "AGENTS.md: line 1 is not the routing lines to onboarding/start.md",
    ]);
  });
  test("fail when the routing lines are reworded in both", () => {
    const reworded = body.replace("follow it", "skim it");
    const root = makeRepo({ "CLAUDE.md": reworded, "AGENTS.md": reworded });
    expect(entryFailures(root)).toHaveLength(2);
  });
  test("fail when a file is missing", () => {
    expect(entryFailures(makeRepo({ "CLAUDE.md": body }))).toEqual(["AGENTS.md: missing"]);
  });
  test("run in the repo rules", () => {
    const root = makeRepo({ "CLAUDE.md": body, "AGENTS.md": `${body}More.\n` });
    expect(repoRuleFailures(root).join("\n")).toContain("AGENTS.md differs from CLAUDE.md");
  });
  test("this repo's two files pass", () => {
    const read = (f: string) => readFileSync(f, "utf8");
    expect(read("AGENTS.md")).toBe(read("CLAUDE.md"));
    expect(entryFailures(".")).toEqual([]);
  });
});
