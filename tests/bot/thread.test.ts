import { describe, expect, test } from "vitest";
import { compileThread } from "../../src/bot/thread.ts";
import { post, postPath } from "../helpers/derive.ts";

const A = {
  path: postPath("ada", "2026-11-07T07:10:00Z"),
  text: post("ada", "2026-11-07T07:10:00Z", "First."),
};
const B = {
  path: postPath("bo", "2026-11-07T08:00:00Z"),
  text: post("bo", "2026-11-07T08:00:00Z", "Second.\n\nTwo paragraphs."),
};
const C = {
  path: postPath("cy", "2026-11-07T08:00:00Z"),
  text: post("cy", "2026-11-07T08:00:00Z", "Tied with bo."),
};
const D = {
  path: postPath("di", "2026-11-06T23:59:59Z"),
  text: post("di", "2026-11-06T23:59:59Z", "Earliest."),
};

describe("compileThread", () => {
  test("puts each post under its author and time, in posted order, bodies verbatim", () => {
    // decision #16: a post is Markdown with YAML front matter and the bot compiles the thread's posts into thread.md.
    const out = compileThread("hello", [B, A, D]);
    expect(out).toContain(
      "## di · 2026-11-06T23:59:59Z\n\nEarliest.\n\n## ada · 2026-11-07T07:10:00Z\n\nFirst.\n\n## bo · 2026-11-07T08:00:00Z\n\nSecond.\n\nTwo paragraphs.\n",
    );
    expect(out.endsWith("Two paragraphs.\n")).toBe(true);
  });
  test("starts with a do-not-edit notice, and shows no front matter", () => {
    const out = compileThread("hello", [A]);
    expect(out.startsWith("<!-- Derived by the commons bot")).toBe(true);
    expect(out).toContain("Do not edit");
    expect(out).not.toContain("approved:");
  });
  test("breaks a tie on posted by path", () => {
    const out = compileThread("hello", [C, B]);
    expect(out.indexOf("## bo")).toBeLessThan(out.indexOf("## cy"));
  });
  test("compiled twice gives the same bytes", () => {
    expect(compileThread("hello", [A, B, C, D])).toBe(compileThread("hello", [A, B, C, D]));
  });
  test("compiled from shuffled input gives the same bytes, for every order", () => {
    const all = [A, B, C, D];
    const want = compileThread("hello", all);
    const orders = (xs: typeof all): (typeof all)[] =>
      xs.length <= 1
        ? [xs]
        : xs.flatMap((x, i) =>
            orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]),
          );
    const got = orders(all);
    expect(got).toHaveLength(24);
    for (const order of got) expect(compileThread("hello", order)).toBe(want);
  });
  test("an empty thread is the notice and the heading", () => {
    expect(compileThread("hello", [])).toMatch(/^<!--.*-->\n\n# hello\n$/s);
  });
  test("refuses a file that is not a post", () => {
    expect(() =>
      compileThread("hello", [{ path: "board/hello/x.md", text: "no front matter" }]),
    ).toThrow("not a post");
  });
});
