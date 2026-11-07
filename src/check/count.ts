import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface VitestCounts {
  passed: number;
  failed: number;
}

export function parseVitestJson(text: string): VitestCounts {
  const j: unknown = JSON.parse(text);
  const o = (j ?? {}) as Record<string, unknown>;
  const num = (k: string): number => (typeof o[k] === "number" ? o[k] : 0);
  return { passed: num("numPassedTests"), failed: num("numFailedTests") };
}

/** The text of a tests/count file: a single non-negative integer, else undefined. */
export function parseCount(text: string): number | undefined {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : undefined;
}

/** Reads tests/count. */
export function readCommitted(root: string): number | undefined {
  const path = join(root, "tests", "count");
  return existsSync(path) ? parseCount(readFileSync(path, "utf8")) : undefined;
}

function vitestBin(): string {
  const pkg = createRequire(import.meta.url).resolve("vitest/package.json");
  return join(dirname(pkg), "vitest.mjs");
}

/** Runs vitest once in `root`; its report goes to the terminal, its counts come back. */
function runVitest(root: string): { counts: VitestCounts | undefined; status: number } {
  const dir = mkdtempSync(join(tmpdir(), "commons-vitest-"));
  const file = join(dir, "report.json");
  try {
    const args = [vitestBin(), "run", "--root", root, "--reporter=default", "--reporter=json"];
    args.push(`--outputFile.json=${file}`);
    const r = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
    const counts = existsSync(file) ? parseVitestJson(readFileSync(file, "utf8")) : undefined;
    return { counts, status: r.status ?? 1 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** vitest passes and reports at least as many passing tests as tests/count commits. */
export function testCountFailures(root: string): string[] {
  const committed = readCommitted(root);
  const { counts, status } = runVitest(root);
  const out: string[] = [];
  if (committed === undefined) out.push("tests/count: missing, or not a single integer");
  if (status !== 0) out.push("vitest: the tests did not all pass");
  if (counts === undefined) out.push("vitest: reported no result");
  else if (committed !== undefined && counts.passed < committed) {
    out.push(`tests/count: vitest passed ${counts.passed} tests, below the committed ${committed}`);
  }
  return out;
}
