import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

/** What a member's machine need not have: any command of these means an install the member lacks. */
const FORBIDDEN = ["node", "npm", "npx", "python", "python3", "brew"] as const;

/** The code a reader would run: the text of every inline code span and every fenced block. */
function commandsIn(markdown: string): string[] {
  const out: string[] = [];
  const prose = markdown.replace(/^\s*```[^\n]*\n([\s\S]*?)^\s*```/gm, (_m, code: string) => {
    out.push(code);
    return "";
  });
  for (const m of prose.matchAll(/`([^`\n]+)`/g)) out.push(m[1] as string);
  return out;
}

const hits = (code: string, word: string): boolean =>
  new RegExp(`(^|[\\s;|&(])${word}(\\s|$)`, "m").test(code);

/** The README's member section: from its start to the contributor section's heading. */
const readme = (): string => {
  const text = readFileSync("README.md", "utf8");
  const end = text.indexOf("\n## Change Commons");
  if (end < 0) throw new Error("README.md has no '## Change Commons' section");
  return text.slice(0, end);
};

const FILES: [string, () => string][] = [
  ["onboarding/start.md", () => readFileSync("onboarding/start.md", "utf8")],
  ["AGENTS.md", () => readFileSync("AGENTS.md", "utf8")],
  ["CLAUDE.md", () => readFileSync("CLAUDE.md", "utf8")],
  ["README.md, the member section", readme],
];

describe("a member needs only git and gh: no command that needs more", () => {
  test.each(FILES.flatMap(([file, read]) => FORBIDDEN.map((word) => [file, word, read] as const)))(
    "%s runs no `%s`",
    (_file, word, read) => {
      const found = commandsIn(read()).filter((c) => hits(c, word));
      expect(found).toEqual([]);
    },
  );

  test("the files hold commands to check, so the table above is not checking nothing", () => {
    for (const [, read] of FILES) expect(commandsIn(read()).length).toBeGreaterThan(0);
  });

  test("the check itself catches each forbidden command, in a span, a block and after a pipe", () => {
    for (const word of FORBIDDEN) {
      for (const md of [
        `run \`${word} ci\` now`,
        `\`\`\`sh\n${word} run x\n\`\`\`\n`,
        `\`\`\`sh\nls | ${word} x\n\`\`\`\n`,
      ]) {
        expect(commandsIn(md).some((c) => hits(c, word))).toBe(true);
      }
    }
    expect(
      commandsIn("Node 22 is not a command in prose, and `git pull` is fine").some((c) =>
        FORBIDDEN.some((w) => hits(c, w)),
      ),
    ).toBe(false);
  });
});
