import { describe, expect, test } from "vitest";
import { bodyLogins } from "../../src/bot/stages/format-mentions.ts";
import { adding, INTRODUCTIONS, mainWith, postText } from "../helpers/format.ts";

describe("the @logins of a body", () => {
  test.each([
    ["@grace", ["grace"]],
    ["thanks (@grace), and @linus.", ["grace", "linus"]],
    ["@Grace and @grace are one login", ["grace"]],
    ["@grace-hopper", ["grace-hopper"]],
    ["@grace- and @a--b", ["grace", "a"]],
    ["mail me at ada@example.com", []],
    ["x@grace", []],
    ["`@types/node` in code still counts", ["types"]],
    ["```\n@linus\n```", ["linus"]],
    ["a lone @ and @-x", []],
    ["@@grace", ["grace"]],
    ["no mentions", []],
    ["", []],
  ])("%j", (body, expected) => {
    expect([...bodyLogins(body)]).toEqual(expected);
  });
});

describe("mentions and introductions", () => {
  const withMentions = (body: string, mentions?: string[]) => postText({ body, mentions });
  const intro = (body: string, mentions?: string[]) =>
    postText({ kind: "introduction", body, mentions });

  test.each([
    ["no mention anywhere", withMentions("Hi."), "pass", ""],
    ["an empty mentions list and no mention", withMentions("Hi.", []), "pass", ""],
    ["a mention of an introduced member", withMentions("Hi @grace", ["grace"]), "pass", ""],
    ["two introduced members", withMentions("@grace @linus", ["grace", "linus"]), "pass", ""],
    ["a login written in another case", withMentions("Hi @Grace", ["grace"]), "pass", ""],
    ["a mention listed twice", withMentions("Hi @grace", ["grace", "grace"]), "pass", ""],
    ["a body mention missing from mentions", withMentions("Hi @grace"), "reject", "@grace"],
    ["a body mention missing from a list", withMentions("Hi @grace", ["linus"]), "reject", "@"],
    ["a listed mention not in the body", withMentions("Hi.", ["grace"]), "reject", "@grace"],
    [
      "a mention of someone who never joined",
      withMentions("Hi @mallory", ["mallory"]),
      "reject",
      "@mallory",
    ],
    [
      "one introduced and one not",
      withMentions("@grace @mallory", ["grace", "mallory"]),
      "reject",
      "@mallory",
    ],
    ["a mention in a code fence", withMentions("```\n@mallory\n```", []), "reject", "@mallory"],
    ["an email address", withMentions("ada@example.com", []), "pass", ""],
    [
      "a post mentioning its own author with no introduction",
      withMentions("I am @ada", ["ada"]),
      "reject",
      "@ada",
    ],
    ["an introduction naming its own author", intro("I am @ada", ["ada"]), "pass", ""],
    ["an introduction naming its author in another case", intro("I am @ADA", ["ada"]), "pass", ""],
    ["an introduction naming an introduced member", intro("via @grace", ["grace"]), "pass", ""],
    [
      "an introduction naming someone with no introduction",
      intro("via @mallory", ["mallory"]),
      "reject",
      "@mallory",
    ],
    [
      "an introduction naming itself and a stranger",
      intro("@ada @mallory", ["ada", "mallory"]),
      "reject",
      "@mallory",
    ],
    ["an introduction not listing what its body names", intro("I am @ada"), "reject", "@ada"],
  ])("%s", async (_name, text, outcome, naming) => {
    const got = await adding(text);
    expect(got.outcome).toBe(outcome);
    if (naming !== "") expect(got.reason).toContain(naming);
  });

  const stranger = withMentions("Hi @linus", ["linus"]);
  test.each([
    [
      "a merged post that is not an introduction",
      { "board/t/20261101T090000Z-linus.md": postText({ author: "linus" }) },
    ],
    [
      "a merged introduction in the reserved thread.md",
      { "board/t/thread.md": postText({ author: "linus", kind: "introduction" }) },
    ],
    [
      "a merged file that has no front matter",
      { "board/t/20261101T090000Z-linus.md": "linus introduces himself" },
    ],
    ["an empty main", {}],
  ])("does not count %s", async (_name, posts) => {
    const got = await adding(stranger, "ada", { main: mainWith(posts) });
    expect(got).toMatchObject({ outcome: "reject" });
    expect(got.reason).toContain("@linus");
  });

  test("counts an introduction the moment it is on main", async () => {
    const main = mainWith({
      "board/t/20261101T090000Z-linus.md": postText({ author: "linus", kind: "introduction" }),
    });
    expect((await adding(stranger, "ada", { main })).outcome).toBe("pass");
  });

  test("reads main's board only when the post mentions someone", async () => {
    const quiet = await adding(withMentions("Hi."));
    expect(quiet.reads).toEqual(["p1"]);
    const named = await adding(withMentions("Hi @grace", ["grace"]));
    expect(named.reads).toEqual(["p1", ...Object.keys(INTRODUCTIONS.blobs)]);
  });
});
