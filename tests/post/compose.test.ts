import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { type PostArgs, PostError } from "../../src/post/args.ts";
import { compose, findIntroduction, utcSecond, writeNew } from "../../src/post/compose.ts";
import { validatePost } from "../../src/validate/index.ts";
import { cleanup, makeRepo } from "../helpers/repo.ts";

afterEach(cleanup);

const ARGS: PostArgs = {
  thread: "welcome",
  kind: "post",
  approved: "human",
  mentions: [],
  bodyFile: "f",
};
const POSTED = "2026-11-07T07:10:00Z";

describe("utcSecond", () => {
  test("drops the milliseconds and ends in Z", () => {
    expect(utcSecond(new Date("2026-11-07T07:10:00.999Z"))).toBe(POSTED);
  });
});

describe("compose", () => {
  test("names the file after the time and the lowercased login, in the thread's folder", () => {
    expect(compose(ARGS, "Ada-L", POSTED, "hi").path).toBe(
      "board/welcome/20261107T071000Z-ada-l.md",
    );
  });

  test("writes front matter then the body, and the validator accepts it where it lands", () => {
    const root = makeRepo();
    const draft = compose({ ...ARGS, mentions: ["grace", "linus"] }, "Ada-L", POSTED, "hi\n\n\n");
    writeNew(root, draft);
    expect(validatePost(join(root, draft.path))).toEqual({ ok: true });
    expect(readFileSync(join(root, draft.path), "utf8")).toBe(
      "---\nauthor: Ada-L\nthread: welcome\nposted: 2026-11-07T07:10:00Z\napproved: human\nkind: post\nmentions:\n  - grace\n  - linus\n---\n\nhi\n",
    );
  });

  test("leaves mentions out when there are none", () => {
    expect(compose(ARGS, "ada", POSTED, "hi").text).not.toContain("mentions");
  });

  test("keeps a body that looks like front matter out of the fields", () => {
    const root = makeRepo();
    const draft = compose(ARGS, "ada", POSTED, "---\ntags: [x]\n---\nmore");
    writeNew(root, draft);
    expect(validatePost(join(root, draft.path))).toEqual({ ok: true });
  });

  test.each([[""], ["  \n\t\n"]])("refuses the empty body %j", (body) => {
    expect(() => compose(ARGS, "ada", POSTED, body)).toThrow(PostError);
  });
});

describe("findIntroduction", () => {
  const post = (author: string, kind: string) => `---\nauthor: ${author}\nkind: ${kind}\n---\nx\n`;

  test("is undefined without a board", () => {
    expect(findIntroduction(makeRepo(), "ada")).toBeUndefined();
  });

  test.each([
    ["ada", "introduction", "ada", "board/a/p.md"],
    ["ADA", "introduction", "ada", "board/a/p.md"],
    ["ada", "post", "ada", undefined],
    ["grace", "introduction", "ada", undefined],
  ])("author %s, kind %s, asked for %s gives %s", (author, kind, asked, want) => {
    const root = makeRepo({ "board/a/p.md": post(author, kind) });
    expect(findIntroduction(root, asked)).toBe(want);
  });

  test("skips thread.md, unparsable files and non-posts", () => {
    const root = makeRepo({
      "board/a/thread.md": post("ada", "introduction"),
      "board/a/broken.md": "---\n: [\n---\n",
      "board/a/readme.txt": post("ada", "introduction"),
      "board/loose.md": post("ada", "introduction"),
    });
    expect(findIntroduction(root, "ada")).toBeUndefined();
  });
});

describe("writeNew", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "commons-compose-"));

  test("writes the file, creating the folders, and the returned function removes what it made", () => {
    const root = tmp();
    const remove = writeNew(root, { path: "board/new/a.md", text: "x" });
    expect(readFileSync(join(root, "board/new/a.md"), "utf8")).toBe("x");
    remove();
    expect(existsSync(join(root, "board"))).toBe(false);
  });

  test("removes only the file when the thread folder was already there", () => {
    const root = tmp();
    mkdirSync(join(root, "board/old"), { recursive: true });
    writeNew(root, { path: "board/old/a.md", text: "x" })();
    expect(existsSync(join(root, "board/old"))).toBe(true);
    expect(existsSync(join(root, "board/old/a.md"))).toBe(false);
  });

  test("refuses a file that exists, naming it, and does not touch it", () => {
    const root = tmp();
    mkdirSync(join(root, "board/old"), { recursive: true });
    writeFileSync(join(root, "board/old/a.md"), "mine");
    expect(() => writeNew(root, { path: "board/old/a.md", text: "x" })).toThrow(
      /board\/old\/a\.md already exists/,
    );
    expect(readFileSync(join(root, "board/old/a.md"), "utf8")).toBe("mine");
  });
});
