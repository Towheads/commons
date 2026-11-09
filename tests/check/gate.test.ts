import { afterEach, describe, expect, test } from "vitest";
import { ROUTING_LINES } from "../../src/check/entry.ts";
import { gateSteps, runSteps, type Tool } from "../../src/check/gate.ts";
import { fixtureProject } from "../helpers/fixture.ts";
import { cleanup, commit, lines, sh, write } from "../helpers/repo.ts";

afterEach(cleanup);

const env = { CHECK_BASE: "main" };
const passing: Tool = () => () => [];

/** Runs the whole gate over `root` with the tools stubbed; returns [ok, stdout, stderr]. */
function gate(root: string, tool: Tool = passing): [boolean, string[], string[]] {
  const out: string[] = [];
  const err: string[] = [];
  const ok = runSteps(
    gateSteps(root, tool, env),
    (l) => out.push(l),
    (l) => err.push(l),
  );
  return [ok, out, err];
}

describe("runSteps", () => {
  test("runs every step even after a failure, reports each message, and is not ok", () => {
    const out: string[] = [];
    const err: string[] = [];
    const ok = runSteps(
      [
        ["a", () => ["bad one", "bad two"]],
        ["b", () => []],
      ],
      (l) => out.push(l),
      (l) => err.push(l),
    );
    expect(ok).toBe(false);
    expect(out).toEqual(["check: a", "check: b"]);
    expect(err).toEqual(["check: bad one", "check: bad two"]);
  });
  test("prints a step's notes on stdout after its name, and they never fail the gate", () => {
    const out: string[] = [];
    const err: string[] = [];
    const ok = runSteps(
      [["a", () => [], () => ["note: x"]]],
      (l) => out.push(l),
      (l) => err.push(l),
    );
    expect(ok).toBe(true);
    expect(out).toEqual(["check: a", "note: x", "check: ok"]);
    expect(err).toEqual([]);
  });
  test("with no failures prints ok and is ok", () => {
    const out: string[] = [];
    expect(
      runSteps(
        [["a", () => []]],
        (l) => out.push(l),
        () => {},
      ),
    ).toBe(true);
    expect(out).toEqual(["check: a", "check: ok"]);
  });
});

describe("gateSteps is what npm run check runs", () => {
  test("the steps, in order, with Biome, tsc and knip as the tools run in the root", () => {
    const calls: string[] = [];
    const tool: Tool = (name, args) => {
      calls.push([name, ...args].join(" "));
      return () => [];
    };
    const names = gateSteps("/nowhere", tool, env).map(([n]) => n);
    expect(names).toEqual([
      "biome",
      "tsc",
      "knip",
      "vitest",
      "repo rules",
      "acceptance tests read-only",
      "file length",
    ]);
    expect(calls).toEqual(["biome check", "tsc --noEmit", "knip"]);
  });
  test("a failing tool fails the gate", () => {
    const root = cleanFixture();
    const failing: Tool = (name) => () => (name === "knip" ? ["knip: failed"] : []);
    const [ok, , err] = gate(root, failing);
    expect(ok).toBe(false);
    expect(err).toEqual(["check: knip: failed"]);
  });
});

/** A fixture project that passes every step: 3 tests, count 3, a CI job, on branch work. */
function cleanFixture(): string {
  const root = fixtureProject({ tests: 3, count: "3\n" });
  write(root, {
    ".github/workflows/ci.yml": "jobs:\n  checks:\n    runs-on: x\n",
    "tests/issues/1.txt": "a\n",
    "CLAUDE.md": `${ROUTING_LINES}\n`,
    "AGENTS.md": `${ROUTING_LINES}\n`,
  });
  commit(root);
  sh(root, "git", ["checkout", "-q", "-b", "work"]);
  return root;
}

describe("the gate over a repo", () => {
  test("a clean repo passes", () => {
    expect(gate(cleanFixture())).toEqual([true, expect.arrayContaining(["check: ok"]), []]);
  });
  test("each repo-level rule is in the gate: the failing rules fail together", () => {
    const root = cleanFixture();
    write(root, {
      "tests/count": "4\n",
      "tests/issues/1.txt": "changed\n",
      "src/long.ts": lines(201),
      "docs/a.md": "no newline",
    });
    commit(root);
    const [ok, , err] = gate(root);
    expect(ok).toBe(false);
    expect(err.join("\n")).toContain("vitest passed 3 tests, below the committed 4");
    expect(err.join("\n")).toContain("docs/a.md: does not end with a newline");
    expect(err.join("\n")).toContain(
      "tests/issues/1.txt: an acceptance test that exists on the base is changed",
    );
    expect(err.join("\n")).not.toContain("src/long.ts");
  });
  test("a 201-line file is a note on stdout and the gate stays ok", () => {
    const root = cleanFixture();
    write(root, { "src/long.ts": lines(201), "src/untracked.ts": lines(201) });
    commit(root);
    write(root, { "tests/new-long.ts": lines(201) });
    const [ok, out, err] = gate(root);
    expect(ok).toBe(true);
    expect(err).toEqual([]);
    expect(out).toEqual(
      expect.arrayContaining([
        "note: src/long.ts: 201 lines, over 200",
        "note: src/untracked.ts: 201 lines, over 200",
        "note: tests/new-long.ts: 201 lines, over 200",
        "check: ok",
      ]),
    );
  });
  test("lowering tests/count against the base fails the gate", () => {
    const root = cleanFixture();
    write(root, { "tests/count": "2\n" });
    commit(root);
    expect(gate(root)[2]).toEqual(["check: tests/count: 2, below 3 on the base"]);
  });
});
