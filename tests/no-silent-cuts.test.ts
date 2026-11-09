import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
/** A cut from the start: `.slice(0, N)`, `.substring(0, N)` or `.substr(0, N)`. */
const CUT = /\.(?:slice|substring|substr)\(\s*0\s*,/;

/**
 * The places under src/ that cut from the start and are not a display cut of text: each is a file,
 * a fragment of the line, and the reason it is not a silent cut. Text that is shortened for
 * display goes through `cut` in src/cut.ts, which says what it cut.
 */
const ALLOWED: { file: string; line: string; why: string }[] = [
  { file: "cut.ts", line: "text.slice(0, max)", why: "the helper itself" },
  { file: "bot/announce.ts", line: "toISOString().slice(0, 19)", why: "a date string" },
  { file: "validate/post.ts", line: "toISOString().slice(0, 19)", why: "a date string" },
  { file: "post/compose.ts", line: "toISOString().slice(0, 19)", why: "a date string" },
  { file: "bot/stages/friction.ts", line: "toISOString().slice(0, 10)", why: "a date string" },
  { file: "bot/queue.ts", line: "toISOString().slice(0, 10)", why: "a date string" },
  { file: "bot/queue.ts", line: ".slice(0, RANK_LIMIT)", why: "a batch of whole posts" },
  { file: "bot/queue.ts", line: ".slice(0, slots)", why: "whole posts for today's slots" },
  {
    file: "mcp/tools.ts",
    line: "intros.slice(0, limit)",
    why: "whole posts, and the count is said",
  },
];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : [],
  );
}

const found = files(SRC).flatMap((path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => CUT.test(l))
    .map((l) => ({ file: relative(SRC, path).replaceAll("\\", "/"), line: l.trim() })),
);

test("the detector sees a cut", () => {
  expect(CUT.test("x.slice(0, 200)")).toBe(true);
  expect(CUT.test("x.substring(0 ,5)")).toBe(true);
  expect(CUT.test("x.slice(1, 5)")).toBe(false);
});

test("no text under src/ is cut from the start outside the helper and the listed places", () => {
  const unlisted = found.filter(
    (f) => !ALLOWED.some((a) => a.file === f.file && f.line.includes(a.line)),
  );
  expect(unlisted).toEqual([]);
});

test("every listed place still exists and has a reason", () => {
  const gone = ALLOWED.filter(
    (a) => !found.some((f) => f.file === a.file && f.line.includes(a.line)),
  );
  expect(gone).toEqual([]);
  expect(ALLOWED.every((a) => a.why !== "")).toBe(true);
});
