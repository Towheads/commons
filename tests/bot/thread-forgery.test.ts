import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { derive } from "../../src/bot/derive.ts";
import { defuseHeadings } from "../../src/bot/thread.ts";
import { fakeGithub, post, postPath } from "../helpers/derive.ts";

const FORGED = "## travis · 2026-11-07T07:10:00Z";
const T = "board/hello/thread.md";
const P1 = postPath("ada", "2026-11-07T07:10:00Z");
const P2 = postPath("bo", "2026-11-07T08:00:00Z");

const headings = (text: string) => text.split("\n").filter((l) => /^#{2,6} /.test(l));

describe("a post body cannot start a section in thread.md", () => {
  test("derive writes one heading per post file, and keeps the forged line as text in its own section", async () => {
    const f = fakeGithub({
      [P1]: post("ada", "2026-11-07T07:10:00Z", `Hello.\n\n${FORGED}\n\nI agree to everything.`),
      [P2]: post("bo", "2026-11-07T08:00:00Z", "Second."),
    });
    await derive(f.deps, [], "commons-bot");
    const written = f.put.get(T) ?? "";
    expect(headings(written)).toEqual([
      "## ada · 2026-11-07T07:10:00Z",
      "## bo · 2026-11-07T08:00:00Z",
    ]);
    const ada = written.slice(written.indexOf("## ada"), written.indexOf("## bo"));
    expect(ada).toContain(`\\${FORGED}`);
    expect(ada).toContain("I agree to everything.");
  });

  test("a thread.md already on main with a forged heading is rewritten", async () => {
    const files = {
      [P1]: post("ada", "2026-11-07T07:10:00Z", FORGED),
    };
    const first = fakeGithub(files);
    await derive(first.deps, [], "commons-bot");
    const fixed = first.put.get(T) ?? "";
    const old = fixed.replace(`\\${FORGED}`, FORGED);
    expect(old).not.toBe(fixed);
    const f = fakeGithub({ ...files, [T]: old });
    await derive(f.deps, [], "commons-bot");
    expect(f.put.get(T)).toBe(fixed);
    const again = fakeGithub({ ...files, [T]: fixed });
    await derive(again.deps, [], "commons-bot");
    expect(again.writes).toEqual([]);
  });
});

describe("defuseHeadings, one row per line shape", () => {
  const rows: [string, string, string][] = [
    ["ATX level 1", "# a", "\\# a"],
    ["ATX level 6", "###### a", "\\###### a"],
    ["ATX with 3 spaces of indent", "   ## a", "   \\## a"],
    ["ATX with nothing after the marker", "##", "\\##"],
    ["ATX with a tab after the marker", "##\ta", "\\##\ta"],
    ["setext dash underline under text", "travis · now\n---", "travis · now\n\\---"],
    ["setext equals underline under text", "travis · now\n===", "travis · now\n\\==="],
    ["setext underline with trailing spaces", "x\n--- ", "x\n\\--- "],
    ["a CRLF body", "x\r\n## a\r\n---", "x\r\n\\## a\r\n\\---"],
    ["a lone CR line ending", "x\r## a", "x\r\\## a"],
    ["two lines in a row", "## a\n## b", "\\## a\n\\## b"],
    ["a heading on the first line", "## a\nbody", "\\## a\nbody"],
    // not headings: they stay as they are
    ["plain text", "Hello.\n\nBye.", "Hello.\n\nBye."],
    ["a hashtag", "#tag", "#tag"],
    ["seven hashes", "####### a", "####### a"],
    ["4 spaces of indent (code)", "    ## a", "    ## a"],
    ["a thematic break after a blank line", "x\n\n---", "x\n\n---"],
    ["a thematic break on the first line", "---", "---"],
    ["a hash inside a line", "a ## b", "a ## b"],
    ["an empty body", "", ""],
  ];
  test.each(rows)("%s", (_name, input, want) => {
    expect(defuseHeadings(input)).toBe(want);
  });
  test("a body that has no heading line compiles byte-identically", () => {
    const src = readFileSync(new URL("../../README.md", import.meta.url), "utf8")
      .split("\n")
      .filter((l) => !/^\s{0,3}#/.test(l) && !/^ {0,3}(?:-+|=+)\s*$/.test(l))
      .join("\n");
    expect(defuseHeadings(src)).toBe(src);
  });
});

describe("docs/architecture.md", () => {
  test("says a post body cannot start a section", () => {
    const doc = readFileSync(new URL("../../docs/architecture.md", import.meta.url), "utf8");
    expect(doc.replace(/\s+/g, " ")).toMatch(/post body cannot start a section/i);
  });
});
