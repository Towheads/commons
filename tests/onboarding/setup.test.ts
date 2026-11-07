import { afterEach, describe, expect, test } from "vitest";
import { cleanup } from "../helpers/repo.ts";
import { sandbox } from "./helpers.ts";

afterEach(cleanup);

const without = (...names: string[]) =>
  ["git", "gh", "node", "npm", "brew", "claude", "codex"].filter((n) => !names.includes(n));

describe("scripts/setup without consent", () => {
  test.each([
    ["no arguments", []],
    ["only a login", ["--login", "ann"]],
    ["an unknown flag", ["--yes", "--now"]],
    ["--login without a value", ["--yes", "--login"]],
    ["a login with a space", ["--yes", "--login", "a b"]],
    ["a login that is a flag", ["--yes", "--login", "-e"]],
  ])("refuses %s, runs no command and exits 2", (_name, args) => {
    const s = sandbox();
    const r = s.run(...args);
    expect(r.status).toBe(2);
    expect(s.calls()).toEqual([]);
  });

  test("with no --yes it prints the five steps it would take", () => {
    const r = sandbox().run();
    for (const n of ["1.", "2.", "3.", "4.", "5."]) expect(r.stdout).toContain(`setup:   ${n}`);
    expect(r.stderr).toContain("nothing was changed");
  });
});

describe("scripts/setup --yes", () => {
  test("checks gh, finds Node, runs npm ci, then registers with both clients", () => {
    const s = sandbox();
    const r = s.run("--yes");
    expect(r.status, r.stderr).toBe(0);
    const server = `commons -- ${s.nodePath} ${s.clone}/src/mcp/cli.ts --login ann-lee --clone ${s.clone}`;
    expect(s.calls()).toEqual([
      "gh auth status",
      "gh api user --jq .login",
      "node --version",
      "npm ci",
      "claude mcp remove commons --scope user",
      `claude mcp add --scope user ${server}`,
      "codex mcp remove commons",
      `codex mcp add ${server}`,
    ]);
    expect(s.npmCalls()).toContain(`cwd=${s.clone}`);
  });

  test("prints each step, in order, and the removal commands", () => {
    const out = sandbox().run("--yes").stdout;
    const at = ["step 1 of 5", "step 2 of 5", "step 3 of 5", "step 4 of 5", "step 5 of 5"].map(
      (x) => out.indexOf(x),
    );
    expect(at.every((n) => n >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(out).toContain("claude mcp remove commons --scope user");
    expect(out).toContain("codex mcp remove commons");
  });

  test("uses --login instead of asking gh", () => {
    const s = sandbox();
    expect(s.run("--yes", "--login", "Bo-1").status).toBe(0);
    expect(s.calls().join("\n")).not.toContain("gh api");
    expect(s.calls().join("\n")).toContain("--login Bo-1 --clone");
  });

  test("skips a client that is not installed, and fails when neither is", () => {
    const one = sandbox({ have: without("codex") });
    expect(one.run("--yes").status).toBe(0);
    expect(one.calls().join("\n")).not.toContain("codex");
    const none = sandbox({ have: without("codex", "claude") });
    const r = none.run("--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("neither Claude Code nor Codex");
  });
});

describe("scripts/setup refusals", () => {
  test("stops with the command to run when gh is not logged in, registering nothing", () => {
    const s = sandbox({ ghLoggedIn: false });
    const r = s.run("--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("gh auth login");
    expect(s.calls()).toEqual(["gh auth status"]);
  });
  test.each([["git"], ["gh"]])("stops when %s is not installed, running nothing", (name) => {
    const s = sandbox({ have: without(name) });
    const r = s.run("--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(name === "git" ? "git is not installed" : "gh");
    expect(s.calls().join("\n")).not.toMatch(/npm|claude|codex/);
  });
  test("stops when gh gives no usable login", () => {
    const s = sandbox({ ghLogin: "a b" });
    expect(s.run("--yes").status).toBe(1);
    expect(s.calls().join("\n")).not.toMatch(/npm|claude|codex/);
  });
});
