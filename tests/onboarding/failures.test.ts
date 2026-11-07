import { afterEach, describe, expect, test } from "vitest";
import { cleanup } from "../helpers/repo.ts";
import { sandbox } from "./helpers.ts";

afterEach(cleanup);

const names = (calls: string[]) => calls.map((c) => c.split(" ").slice(0, 2).join(" "));

describe("scripts/setup stops when a command that changes something fails", () => {
  test("npm ci failing stops before anything is registered", () => {
    const s = sandbox({ failing: ["npm ci"] });
    const r = s.run("--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("npm ci failed");
    expect(r.stdout).not.toContain("step 5 of 5");
    expect(s.calls().join("\n")).not.toMatch(/claude|codex/);
  });

  test("brew install failing stops before npm ci and registers nothing", () => {
    const s = sandbox({ nodeVersion: "v20.0.0", failing: ["brew install"] });
    const r = s.run("--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("brew install node@22 failed");
    expect(names(s.calls())).toContain("brew install");
    expect(s.calls().join("\n")).not.toMatch(/npm|claude|codex/);
  });

  test("claude mcp add failing stops: the old entry was removed, Codex is not touched", () => {
    const s = sandbox({ failing: ["claude mcp add"] });
    const r = s.run("--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("could not register commons with Claude Code");
    expect(r.stdout).not.toContain("registered commons");
    expect(names(s.calls())).toEqual([
      "gh auth",
      "gh api",
      "node --version",
      "npm ci",
      "claude mcp",
      "claude mcp",
    ]);
    expect(s.calls()).toContain("claude mcp remove commons --scope user");
    expect(s.calls().join("\n")).not.toContain("codex");
  });

  test("codex mcp add failing stops with its own message and does not say done", () => {
    const s = sandbox({ failing: ["codex mcp add"] });
    const r = s.run("--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("could not register commons with Codex");
    expect(r.stdout).not.toContain("registered commons with Codex");
    expect(r.stdout).not.toContain("setup: done");
  });

  test("a failing remove of an earlier entry does not stop setup", () => {
    const s = sandbox({ failing: ["claude mcp remove", "codex mcp remove"] });
    const r = s.run("--yes");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("setup: done");
  });
});
