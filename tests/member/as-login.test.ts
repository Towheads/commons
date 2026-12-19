import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { validatePost } from "../../src/validate/index.ts";
import { noticesFixture } from "../helpers/notices-fixture.ts";
import { cleanup, sh } from "../helpers/repo.ts";
import { freshClone, runIn, sandbox } from "../helpers/sandbox.ts";

afterEach(cleanup);

/** The fenced block of onboarding/start.md named ```sh <name>. */
function block(name: string): string {
  const text = readFileSync("onboarding/start.md", "utf8");
  for (const m of text.matchAll(/^\s*```sh (\S+)\n([\s\S]*?)^\s*```/gm)) {
    if (m[1] === name) return (m[2] as string).replace(/^ {2}/gm, "");
  }
  throw new Error(`onboarding/start.md has no \`sh ${name}\` block`);
}

/** A sandbox whose gh is logged out: every call is logged and fails, as in a clean room. */
function loggedOut() {
  const sb = sandbox();
  writeFileSync(join(sb.bin, "gh"), `#!/bin/sh\necho "$*" >>"${sb.ghLog}"\nexit 4\n`, {
    mode: 0o755,
  });
  return sb;
}

const VARS = { thread: "introductions", kind: "introduction", approved: "human", mentions: "" };

describe("testing as another login, with gh logged out", () => {
  test("post-build makes the test login the post's author and commit identity, and never calls gh", () => {
    const { clone } = freshClone();
    const sb = loggedOut();
    const bodyfile = join(clone, "..", "body.md");
    writeFileSync(bodyfile, "Hello, I am testing.\n");
    const r = runIn(sb, clone, block("post-build"), { ...VARS, as: "NewComer", bodyfile });
    expect(r.status, r.err).toBe(0);
    expect(sh(clone, "git", ["branch", "--show-current"]).trim()).toMatch(
      /^post\/\d{8}T\d{6}Z-newcomer$/,
    );
    const path = sh(clone, "git", ["diff", "--name-only", "main", "HEAD"]).trim();
    expect(path).toMatch(/^board\/introductions\/\d{8}T\d{6}Z-newcomer\.md$/);
    expect(validatePost(join(clone, path)).ok).toBe(true);
    expect(readFileSync(join(clone, path), "utf8")).toMatch(/^---\nauthor: NewComer\n/);
    expect(sh(clone, "git", ["log", "-1", "--format=%an <%ae>"])).toBe(
      "NewComer <NewComer@users.noreply.github.com>\n",
    );
    expect(existsSync(sb.ghLog)).toBe(false);
  });

  test.each(["../x", "a b", "x;y"])(
    "post-build refuses the test login '%s' before writing anything",
    (as) => {
      const { clone } = freshClone();
      const sb = loggedOut();
      const bodyfile = join(clone, "..", "body.md");
      writeFileSync(bodyfile, "x\n");
      const r = runIn(sb, clone, block("post-build"), { ...VARS, as, bodyfile });
      expect(r.status).not.toBe(0);
      expect(sh(clone, "git", ["branch", "--show-current"]).trim()).toBe("main");
      expect(sh(clone, "git", ["status", "--porcelain"])).toBe("");
    },
  );

  test("post-preview shows the post, its branch and the gh pr create it would run, and forks, pushes and opens nothing", () => {
    const { origin, clone } = freshClone();
    const sb = loggedOut();
    const bodyfile = join(clone, "..", "body.md");
    writeFileSync(bodyfile, "Hello, I am testing.\n");
    const vars = { ...VARS, as: "newcomer", bodyfile };
    expect(runIn(sb, clone, block("post-build"), vars).status).toBe(0);
    const branch = sh(clone, "git", ["branch", "--show-current"]).trim();
    const path = sh(clone, "git", ["diff", "--name-only", "main", "HEAD"]).trim();
    const r = runIn(sb, clone, block("post-preview"), vars);
    expect(r.status, r.err).toBe(0);
    expect(r.out).toContain("nothing was forked, pushed or opened");
    expect(r.out).toContain(`Branch: ${branch}\n`);
    expect(r.out).toContain(`Post: ${path}\n`);
    expect(r.out).toContain("author: newcomer\n");
    expect(r.out).toContain("Hello, I am testing.\n");
    expect(r.out).toContain(
      `It would run: gh pr create --head newcomer:${branch} --title "introduction in introductions" --body "approved: human"\n`,
    );
    expect(existsSync(sb.ghLog)).toBe(false);
    expect(sh(origin, "git", ["branch", "--list"]).trim()).toBe("* main");
    expect(sh(clone, "git", ["remote"]).trim()).toBe("origin");
    // Back on the clone's branch, with the test post kept on its local branch to read.
    expect(sh(clone, "git", ["branch", "--show-current"]).trim()).toBe("main");
    expect(sh(clone, "git", ["branch", "--list", branch]).trim()).toBe(branch);
  });

  test("post-preview runs no fork, push or pull request: gh pr create is only printed", () => {
    const preview = block("post-preview");
    expect(preview).not.toMatch(/git push|gh repo fork/);
    const lines = preview.split("\n").filter((l) => l.includes("gh pr"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^printf 'It would run: gh pr create /);
  });
});

describe("the introduction check", () => {
  test.each([
    [
      "the test login travis, which has one",
      { as: "travis" },
      "travis has an introduction: board/introductions/20261107T120000Z-travis.md\n",
    ],
    [
      "the test login Travis, in another case",
      { as: "Travis" },
      "Travis has an introduction: board/introductions/20261107T120000Z-travis.md\n",
    ],
    [
      "the test login newcomer, which has none",
      { as: "newcomer" },
      "newcomer has no introduction\n",
    ],
  ])("finds the introduction of %s, without calling gh", (_n, vars, out) => {
    const { clone } = freshClone();
    const sb = loggedOut();
    const r = runIn(sb, clone, block("intro-check"), vars);
    expect(r.status, r.err).toBe(0);
    expect(r.out).toBe(out);
    expect(existsSync(sb.ghLog)).toBe(false);
  });

  test.each([
    ["travis", "travis has an introduction: board/introductions/20261107T120000Z-travis.md\n"],
    ["newcomer", "newcomer has no introduction\n"],
  ])("outside a test, takes the login %s from gh api user", (login, out) => {
    const { clone } = freshClone();
    const r = runIn(sandbox(login), clone, block("intro-check"));
    expect(r.status, r.err).toBe(0);
    expect(r.out).toBe(out);
  });
});

describe("the sync check's notices in a test", () => {
  test.each([
    ["gh logged out", () => loggedOut()],
    ["gh logged in as grace, who wrote the reply", () => sandbox("grace")],
  ])("are told to the test login newcomer, with %s, without calling gh", (_n, make) => {
    const { clone, posts } = noticesFixture();
    const sb = make();
    runIn(sb, clone, "git fetch -q origin");
    const r = runIn(sb, clone, block("notices"), { as: "newcomer" });
    expect(r.status, r.err).toBe(0);
    expect(r.out).toMatch(/^notices: 4 new\./);
    expect(r.out).toContain(`- reply to you, in garden, by grace (${posts.reply})`);
    expect(r.out).toContain(`- mention of you, in how-commons-works, by ada (${posts.mention})`);
    expect(r.out).not.toContain(posts.own);
    expect(existsSync(sb.ghLog)).toBe(false);
  });
});
