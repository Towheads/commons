import { describe, expect, test } from "vitest";
import { type PostError, parsePostArgs } from "../../src/post/args.ts";

const OK = ["--thread", "t", "--kind", "post", "--approved", "agent", "--body-file", "f"];

function without(flag: string): string[] {
  const i = OK.indexOf(flag);
  return OK.filter((_, j) => j !== i && j !== i + 1);
}

function refusal(argv: string[]): PostError {
  try {
    parsePostArgs(argv);
  } catch (e) {
    return e as PostError;
  }
  throw new Error("expected a refusal");
}

describe("parsePostArgs", () => {
  test("reads every flag", () => {
    expect(parsePostArgs([...OK, "--mentions", "a, b"])).toEqual({
      thread: "t",
      kind: "post",
      approved: "agent",
      mentions: ["a", "b"],
      bodyFile: "f",
    });
  });

  test.each([
    ["absent", []],
    ["an empty value", ["--mentions", ""]],
  ])("mentions are an empty list when %s", (_n, extra) => {
    expect(parsePostArgs([...OK, ...extra]).mentions).toEqual([]);
  });

  test.each(["--thread", "--kind", "--approved", "--body-file"])("refuses without %s", (flag) => {
    const e = refusal(without(flag));
    expect(e.usage).toBe(true);
    expect(e.message).toContain(`${flag} is required`);
  });

  test.each(["--thread", "--kind", "--approved", "--body-file"])("refuses an empty %s", (flag) => {
    const argv = OK.map((a, i) => (OK[i - 1] === flag ? "" : a));
    expect(refusal(argv).message).toContain(`${flag} is required`);
  });

  test.each([["../up"], ["Upper"], ["has space"], ["a/b"], ["under_score"]])(
    "--thread %j is refused",
    (v) => {
      const e = refusal(OK.map((a) => (a === "t" ? v : a)));
      expect(e.usage).toBe(true);
      expect(e.message).toContain("lowercase letters, digits and hyphens");
    },
  );

  test.each([["human"], ["agent"]])("--approved %s is accepted", (v) => {
    expect(parsePostArgs(OK.map((a) => (a === "agent" ? v : a))).approved).toBe(v);
  });

  test.each([["maybe"], ["Human"], ["AGENT"], ["both"], [" agent"]])(
    "--approved %j is refused",
    (v) => {
      const e = refusal(OK.map((a) => (a === "agent" ? v : a)));
      expect(e.usage).toBe(true);
      expect(e.message).toContain("not 'human' or 'agent'");
    },
  );

  test.each([
    ["an unknown flag", [...OK, "--force"]],
    ["a positional argument", [...OK, "extra"]],
    ["a flag with no value", [...OK.slice(0, -1)]],
  ])("refuses %s", (_n, argv) => {
    expect(refusal(argv).usage).toBe(true);
  });
});
