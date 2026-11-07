import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, write } from "./repo.ts";

interface Fixture {
  tests: number;
  skipped?: number;
  failing?: number;
  count: string | undefined;
}

/** A project with its own vitest tests: `tests` passing ones, plus skipped and failing ones. */
export function fixtureProject(f: Fixture): string {
  const body = ['import { expect, test } from "vitest";'];
  for (let i = 0; i < f.tests; i++) body.push(`test("pass ${i}", () => { expect(1).toBe(1); });`);
  for (let i = 0; i < (f.skipped ?? 0); i++) body.push(`test.skip("skip ${i}", () => {});`);
  for (let i = 0; i < (f.failing ?? 0); i++) {
    body.push(`test("fail ${i}", () => { expect(1).toBe(2); });`);
  }
  const root = makeRepo({ "tests/a.test.ts": `${body.join("\n")}\n` });
  if (f.count !== undefined) write(root, { "tests/count": f.count });
  symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"));
  return root;
}
