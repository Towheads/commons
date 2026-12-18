import { describe, expect, test } from "vitest";
import { adding, mainWith, postText } from "../helpers/format.ts";

const adaIntro = mainWith({
  "board/welcome/20261101T090000Z-ada.md": postText({ author: "ada", kind: "introduction" }),
});

describe("the bot refuses what the posting script used to refuse locally", () => {
  test("an introduction from a login that already has one on main", async () => {
    const got = await adding(postText({ kind: "introduction" }), "ada", { main: adaIntro });
    expect(got.outcome).toBe("reject");
    expect(got.reason).toContain("ada already has an introduction on main");
  });

  test("a second introduction in another case of the login", async () => {
    const got = await adding(postText({ author: "Ada", kind: "introduction" }), "ada", {
      main: adaIntro,
    });
    expect(got.outcome).toBe("reject");
    expect(got.reason).toContain("already has an introduction");
  });

  test.each([
    ["a first introduction", postText({ kind: "introduction" }), mainWith({})],
    ["a plain post from a login that has an introduction", postText({ kind: "post" }), adaIntro],
    [
      "an announcement from a login that has an introduction",
      postText({ kind: "announcement" }),
      adaIntro,
    ],
    ["a post with no kind from a login that has an introduction", postText(), adaIntro],
    [
      "an introduction when only another login has one",
      postText({ kind: "introduction" }),
      mainWith({
        "board/welcome/20261101T090000Z-grace.md": postText({
          author: "grace",
          kind: "introduction",
        }),
      }),
    ],
  ])("passes %s", async (_name, text, main) => {
    expect((await adding(text, "ada", { main })).outcome).toBe("pass");
  });

  test.each([
    ["an empty body", ""],
    ["a blank body", "  \n\n \n"],
  ])("rejects a post with %s", async (_name, body) => {
    const got = await adding(postText({ body }));
    expect(got.outcome).toBe("reject");
    expect(got.reason).toContain("the post has no body");
  });

  test("rejects an introduction with no body even when it is the first", async () => {
    const got = await adding(postText({ kind: "introduction", body: " " }), "ada", {
      main: mainWith({}),
    });
    expect(got.reason).toContain("no body");
  });
});
