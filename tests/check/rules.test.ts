import { afterEach, describe, expect, test } from "vitest";
import {
  ciJobFailures,
  newlineFailures,
  repoRuleFailures,
  TEMPLATE_HEADINGS,
  templateFailures,
  whitespaceFailures,
} from "../../src/check/rules.ts";
import { cleanup, makeRepo, sh, write } from "../helpers/repo.ts";

afterEach(cleanup);

const template = `${TEMPLATE_HEADINGS.join("\n\n")}\n`;
const ci = "jobs:\n  checks:\n    runs-on: x\n";

describe("whitespace", () => {
  test("passes on a clean tree", () => {
    expect(whitespaceFailures(makeRepo({ "a.txt": "ok\n" }))).toEqual([]);
  });
  test("fails on trailing whitespace in a staged file", () => {
    const root = makeRepo({ "a.txt": "bad \n" });
    expect(whitespaceFailures(root).join("\n")).toContain("a.txt");
  });
  test("an unstaged edit is not in the tree as staged", () => {
    const root = makeRepo({ "a.txt": "ok\n" });
    write(root, { "a.txt": "bad \n" });
    expect(whitespaceFailures(root)).toEqual([]);
    sh(root, "git", ["add", "a.txt"]);
    expect(whitespaceFailures(root)).not.toEqual([]);
  });
});

describe("issue template headings", () => {
  test("passes with every heading", () => {
    const root = makeRepo({ ".github/ISSUE_TEMPLATE/item.md": template });
    expect(templateFailures(root)).toEqual([]);
  });
  test("names the file and the missing heading", () => {
    const text = template.replace("## Done when", "## Done");
    const root = makeRepo({ ".github/ISSUE_TEMPLATE/item.md": text });
    expect(templateFailures(root)).toEqual([
      ".github/ISSUE_TEMPLATE/item.md: missing heading '## Done when'",
    ]);
  });
  test("a heading must be a whole line", () => {
    const text = template.replace("## Acceptance\n", "## Acceptance criteria\n");
    const root = makeRepo({ ".github/ISSUE_TEMPLATE/item.md": text });
    expect(templateFailures(root)).toHaveLength(1);
  });
  test("passes with no template directory", () => {
    expect(templateFailures(makeRepo())).toEqual([]);
  });
});

describe("the checks job", () => {
  test("passes when ci.yml names the job", () => {
    expect(ciJobFailures(makeRepo({ ".github/workflows/ci.yml": ci }))).toEqual([]);
  });
  test("fails when the job is renamed", () => {
    const root = makeRepo({ ".github/workflows/ci.yml": ci.replace("checks", "gate") });
    expect(ciJobFailures(root)).toEqual([".github/workflows/ci.yml: no job named 'checks'"]);
  });
  test("fails when ci.yml is absent", () => {
    expect(ciJobFailures(makeRepo())).toHaveLength(1);
  });
});

describe("final newline", () => {
  test("passes for .md and .yml ending in a newline, and for empty files", () => {
    expect(
      newlineFailures(makeRepo({ "a.md": "x\n", "b.yml": "", "c.txt": "no newline" })),
    ).toEqual([]);
  });
  test("fails naming each .md and .yml without one", () => {
    const root = makeRepo({ "a.md": "x", "d/b.yml": "y" });
    expect(newlineFailures(root).sort()).toEqual([
      "a.md: does not end with a newline",
      "d/b.yml: does not end with a newline",
    ]);
  });
});

test("repoRuleFailures joins the four rules", () => {
  const root = makeRepo({
    "a.md": "x",
    "b.txt": "bad \n",
    ".github/ISSUE_TEMPLATE/item.md": "## Observed\n",
  });
  const out = repoRuleFailures(root).join("\n");
  expect(out).toContain("missing heading '## Class or site'");
  expect(out).toContain("no job named 'checks'");
  expect(out).toContain("a.md: does not end with a newline");
  expect(out).toContain("whitespace errors");
});
