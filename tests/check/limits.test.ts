import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { gateSteps, runSteps, type Tool } from "../../src/check/gate.ts";
import { cleanup, makeRepo, write } from "../helpers/repo.ts";

afterEach(cleanup);

const passing: Tool = () => () => [];
const long = "x\n".repeat(5000);

/** Every line the gate prints over `root`, with the tools stubbed. */
function printed(root: string): string[] {
  const all: string[] = [];
  runSteps(
    gateSteps(root, passing, { CHECK_BASE: "main" }),
    (l) => all.push(l),
    (l) => all.push(l),
  );
  return all;
}

describe("file length is not checked (the line-count note was removed, issue #93)", () => {
  test("a very long tracked file under src/ or tests/ prints no note", () => {
    const root = makeRepo({ "src/a.ts": long, "tests/b.ts": long });
    expect(printed(root).filter((l) => l.startsWith("note:"))).toEqual([]);
  });
  test("a very long untracked file prints no note", () => {
    const root = makeRepo({ "src/a.ts": "x\n" });
    write(root, { "src/new.ts": long, "tests/new.ts": long });
    expect(printed(root).filter((l) => l.startsWith("note:"))).toEqual([]);
  });
  test("the gate has no file-length step", () => {
    const root = makeRepo({ "src/a.ts": long });
    expect(printed(root)).not.toContain("check: file length");
  });
  test("src/check/limits.ts is gone", () => {
    expect(existsSync(join(__dirname, "../../src/check/limits.ts"))).toBe(false);
  });
});
