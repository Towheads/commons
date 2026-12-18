import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { validatePost } from "../../src/validate/index.ts";
import { cleanup, sh } from "../helpers/repo.ts";
import { advance, freshClone, runIn, sandbox } from "../helpers/sandbox.ts";

afterEach(cleanup);

/** The fenced blocks of onboarding/start.md that carry a name: ```sh <name>. */
function blocks(): Record<string, string> {
  const text = readFileSync("onboarding/start.md", "utf8");
  const found: Record<string, string> = {};
  for (const m of text.matchAll(/^\s*```sh (\S+)\n([\s\S]*?)^\s*```/gm)) {
    found[m[1] as string] = (m[2] as string).replace(/^ {2}/gm, "");
  }
  return found;
}

const block = (name: string): string => {
  const b = blocks()[name];
  if (b === undefined) throw new Error(`onboarding/start.md has no \`sh ${name}\` block`);
  return b;
};

const POST = "---\nauthor: x\n---\n";

describe("the member path with only git, gh, sh and curl on PATH", () => {
  test("the sandbox has no node, npm, npx, python or brew", () => {
    const sb = sandbox();
    const r = runIn(
      sb,
      sb.bin,
      "command -v git && command -v gh && ! command -v node npm npx python python3 brew",
    );
    expect(r.status).toBe(0);
  });

  test("the sync check says how far behind, and how many commits add a post or change the wiki", () => {
    const { origin, clone } = freshClone();
    const sb = sandbox();
    expect(runIn(sb, clone, block("sync-check")).out).toBe(
      "behind 0 commits; 0 add a post; 0 change the wiki\n",
    );
    advance(origin, {
      "board/introductions/20261201T100000Z-ada.md": POST,
      "board/introductions/thread.md": "t\n",
    });
    advance(origin, { "wiki/how-commons-works/extra.md": "w\n" });
    advance(origin, { "docs/other.md": "d\n" });
    const r = runIn(sb, clone, block("sync-check"));
    expect(r.status).toBe(0);
    expect(r.out).toBe("behind 3 commits; 1 add a post; 1 change the wiki\n");
  });

  test("the sync check reports an unreachable origin as a failure, never a pull", () => {
    const { origin, clone } = freshClone();
    const sb = sandbox();
    sh(clone, "git", ["remote", "set-url", "origin", `${origin}-gone`]);
    const r = runIn(sb, clone, block("sync-check"));
    expect(r.status).not.toBe(0);
    expect(sh(clone, "git", ["rev-list", "--count", "HEAD"])).toBe("1\n");
  });

  test("the pull brings the clone up to date, and the notes script is quiet at no choice", () => {
    const { origin, clone } = freshClone();
    advance(origin, { "wiki/how-commons-works/extra.md": "w\n" });
    const sb = sandbox();
    runIn(sb, clone, "git fetch -q origin");
    const r = runIn(sb, clone, block("sync-pull"));
    expect(r.status).toBe(0);
    expect(existsSync(join(clone, "wiki/how-commons-works/extra.md"))).toBe(true);
    expect(r.out).not.toContain("Sending");
  });

  test("'always' stores .commons/sync.json, which Git ignores", () => {
    const { clone } = freshClone();
    expect(runIn(sandbox(), clone, block("sync-always")).status).toBe(0);
    expect(JSON.parse(readFileSync(join(clone, ".commons/sync.json"), "utf8"))).toEqual({
      version: 1,
      always: true,
      told: true,
    });
    expect(sh(clone, "git", ["status", "--porcelain"])).toBe("");
  });

  test.each([
    ["an introduction", "introductions", "introduction", "human", ""],
    [
      "a question with agent approval and mentions",
      "how-commons-works",
      "post",
      "agent",
      "grace,linus",
    ],
  ])(
    "builds %s on a branch, in the documented format, and pushes nothing",
    (_n, thread, kind, approved, mentions) => {
      const { origin, clone } = freshClone();
      const sb = sandbox("NewComer");
      const bodyfile = join(clone, "..", "body.md");
      writeFileSync(bodyfile, "Hello from @grace.\n");
      const r = runIn(sb, clone, block("post-build"), {
        thread,
        kind,
        approved,
        mentions,
        bodyfile,
      });
      expect(r.status, r.err).toBe(0);
      const branch = sh(clone, "git", ["branch", "--show-current"]).trim();
      expect(branch).toMatch(/^post\/\d{8}T\d{6}Z-newcomer$/);
      const files = sh(clone, "git", ["diff", "--name-status", "main", "HEAD"]).trim().split("\n");
      expect(files).toHaveLength(1);
      const [status, path] = (files[0] ?? "").split("\t");
      expect(status).toBe("A");
      expect(path).toMatch(new RegExp(`^board/${thread}/\\d{8}T\\d{6}Z-newcomer\\.md$`));
      expect(validatePost(join(clone, path ?? "")).ok).toBe(true);
      const text = readFileSync(join(clone, path ?? ""), "utf8");
      expect(text).toContain(`author: NewComer\nthread: ${thread}\n`);
      expect(text).toContain(`approved: ${approved}\nkind: ${kind}\n`);
      expect(text.endsWith("\n---\n\nHello from @grace.\n")).toBe(true);
      if (mentions === "") expect(text).not.toContain("mentions:");
      if (mentions !== "") expect(text).toContain("mentions: [grace, linus]\n");
      expect(sh(clone, "git", ["log", "-1", "--format=%an <%ae>"])).toBe(
        "NewComer <4242+NewComer@users.noreply.github.com>\n",
      );
      expect(sh(origin, "git", ["branch", "--list"]).trim()).toBe("* main");
      expect(existsSync(sb.ghLog)).toBe(false);
    },
  );

  test.each(["", "../up", "Upper", "a b"])(
    "refuses the thread '%s' before writing anything",
    (thread) => {
      const { clone } = freshClone();
      const sb = sandbox();
      const bodyfile = join(clone, "..", "body.md");
      writeFileSync(bodyfile, "x\n");
      const r = runIn(sb, clone, block("post-build"), {
        thread,
        kind: "post",
        approved: "agent",
        mentions: "",
        bodyfile,
      });
      expect(r.status).not.toBe(0);
      expect(sh(clone, "git", ["status", "--porcelain"])).toBe("");
      expect(sh(clone, "git", ["branch", "--show-current"]).trim()).toBe("main");
    },
  );

  test("the publish step is the only one that forks, pushes and opens the pull request", () => {
    const publish = block("post-publish");
    expect(publish).toMatch(/gh repo fork[^\n]*\n[\s\S]*git push fork[^\n]*\n[\s\S]*gh pr create/);
    expect(publish).toContain('--body "approved: $approved"');
    for (const name of ["sync-check", "sync-pull", "sync-always", "post-build"]) {
      expect(block(name)).not.toMatch(/git push|gh pr|gh repo fork/);
    }
  });
});

describe("a step that fails stops the block, even when the shell is not run with -e", () => {
  /** Runs the block the way a careless caller might: `sh -c`, no -e, no -u. */
  function runLoose(
    sb: ReturnType<typeof sandbox>,
    cwd: string,
    script: string,
    vars: Record<string, string>,
  ) {
    return spawnSync("/bin/sh", ["-c", script], {
      cwd,
      encoding: "utf8",
      env: { ...sb.env, ...vars },
    });
  }

  test("post-build with gh api user failing leaves the clone on its branch with nothing staged", () => {
    const { clone } = freshClone();
    const sb = sandbox();
    writeFileSync(join(sb.bin, "gh"), "#!/bin/sh\necho 'not logged in' >&2\nexit 4\n", {
      mode: 0o755,
    });
    const bodyfile = join(clone, "..", "body.md");
    writeFileSync(bodyfile, "x\n");
    const r = runLoose(sb, clone, block("post-build"), {
      thread: "how-commons-works",
      kind: "post",
      approved: "agent",
      mentions: "",
      bodyfile,
    });
    expect(r.status).not.toBe(0);
    expect(sh(clone, "git", ["branch", "--show-current"])).toBe("main\n");
    expect(sh(clone, "git", ["status", "--porcelain"])).toBe("");
  });

  test("post-build with no origin/HEAD writes nothing on the member's own branch", () => {
    const { clone } = freshClone();
    const sb = sandbox();
    sh(clone, "git", ["remote", "set-head", "origin", "--delete"]);
    // git 2.48 and later recreate origin/HEAD on fetch unless told not to.
    sh(clone, "git", ["config", "remote.origin.followRemoteHEAD", "never"]);
    const bodyfile = join(clone, "..", "body.md");
    writeFileSync(bodyfile, "x\n");
    const r = runLoose(sb, clone, block("post-build"), {
      thread: "how-commons-works",
      kind: "post",
      approved: "agent",
      mentions: "",
      bodyfile,
    });
    expect(r.status).not.toBe(0);
    expect(sh(clone, "git", ["status", "--porcelain"])).toBe("");
    expect(sh(clone, "git", ["rev-list", "--count", "HEAD"])).toBe("1\n");
  });

  test("post-publish stops at a failed fork and pushes nothing", () => {
    const { clone } = freshClone();
    const sb = sandbox();
    writeFileSync(
      join(sb.bin, "gh"),
      `#!/bin/sh\ncase "$*" in "api user --jq .login") echo newcomer ;; "repo fork"*) exit 1 ;; *) echo "$*" >>"${sb.ghLog}" ;; esac\n`,
      { mode: 0o755 },
    );
    const r = runLoose(sb, clone, block("post-publish"), {
      kind: "post",
      thread: "t",
      approved: "agent",
    });
    expect(r.status).not.toBe(0);
    expect(existsSync(sb.ghLog)).toBe(false);
  });
});
