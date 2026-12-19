import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { built, calls, cleanroom, machine, snapshot, without, XDG } from "../helpers/cleanroom.ts";
import { cleanup, sh } from "../helpers/repo.ts";

afterEach(cleanup);

const DOCKERFILE = "scripts/cleanroom.Dockerfile";

/** The one temporary folder a run made under the machine's TMPDIR. */
function room(tmp: string): string {
  const made = readdirSync(tmp);
  expect(made).toHaveLength(1);
  expect(made[0]).toMatch(/^commons-cleanroom\./);
  return join(tmp, made[0] as string);
}

describe("scripts/cleanroom", () => {
  test("runs claude in a fresh clone with HOME, CLAUDE_CONFIG_DIR and GH_CONFIG_DIR in one new temporary folder, and writes nothing under the real HOME", () => {
    const m = machine();
    const before = snapshot(m.home);
    const r = cleanroom(m, []);
    expect(r.status, r.err).toBe(0);
    const dir = room(m.tmp);
    const session = calls(m).filter((c) => c.tool === "claude");
    expect(session).toHaveLength(1);
    const c = session[0];
    expect(c?.HOME).toBe(join(dir, "home"));
    expect(c?.CLAUDE_CONFIG_DIR).toBe(join(dir, "claude"));
    expect(c?.GH_CONFIG_DIR).toBe(join(dir, "gh"));
    expect(c?.pwd).toBe(join(dir, "commons"));
    expect(c?.args).toEqual([]);
    // The clone is this checkout's committed HEAD, with none of the machine's .commons state.
    expect(sh(join(dir, "commons"), "git", ["rev-parse", "HEAD"])).toBe(
      sh(process.cwd(), "git", ["rev-parse", "HEAD"]),
    );
    expect(sh(join(dir, "commons"), "git", ["remote", "get-url", "origin"]).trim()).toBe(
      process.cwd(),
    );
    // What the session wrote landed in the room; the real HOME is exactly as it was.
    expect(existsSync(join(dir, "claude", "session"))).toBe(true);
    expect(existsSync(join(dir, "home", ".claude.json"))).toBe(true);
    expect(snapshot(m.home)).toEqual(before);
    expect(r.out).toContain(`Remove it with: rm -rf '${dir}'`);
  });

  test("leaves the real gh login and tokens out: gh in the room is logged out and the tokens are unset", () => {
    const m = machine();
    const r = cleanroom(m, [], {
      GH_TOKEN: "gh-from-shell",
      GITHUB_TOKEN: "github-from-shell",
      GH_ENTERPRISE_TOKEN: "ghe-from-shell",
    });
    expect(r.status, r.err).toBe(0);
    const dir = room(m.tmp);
    const gh = calls(m).filter((c) => c.tool === "gh");
    expect(gh.map((c) => c.args)).toEqual([["auth", "status"]]);
    expect(gh[0]?.GH_CONFIG_DIR).toBe(join(dir, "gh"));
    expect(r.out).toContain("gh: logged out");
    for (const c of calls(m)) {
      expect([c.GH_TOKEN, c.GITHUB_TOKEN, c.GH_ENTERPRISE_TOKEN]).toEqual(["", "", ""]);
    }
  });

  test("points XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME and XDG_CACHE_HOME into the room's HOME, away from the machine's", () => {
    const m = machine();
    const r = cleanroom(m, []);
    expect(r.status, r.err).toBe(0);
    const dir = room(m.tmp);
    const roomHome = join(dir, "home");
    for (const c of calls(m)) {
      for (const name of XDG) {
        expect(c[name], `${c.tool} ${name}`).toBe(
          (m.env[name] as string).replace(m.home, roomHome),
        );
      }
    }
  });

  test("returns the session's exit status, and still prints how to remove the room", () => {
    const m = machine();
    const r = cleanroom(m, [], { FAKE_CLAUDE_EXIT: "3" });
    expect(r.status).toBe(3);
    expect(r.out).toContain(`Remove it with: rm -rf '${room(m.tmp)}'`);
    const linux = machine();
    expect(cleanroom(linux, ["--linux"], { FAKE_DOCKER_RUN_EXIT: "4" }).status).toBe(4);
  });

  test("refuses when claude is not on PATH, before making a folder or starting anything", () => {
    const m = machine();
    without(m, "claude");
    const r = cleanroom(m, []);
    expect(r.status).toBe(1);
    expect(r.err).toContain("claude is not on PATH");
    expect(readdirSync(m.tmp)).toEqual([]);
    expect(calls(m)).toEqual([]);
  });

  test("prints what it isolated", () => {
    const m = machine();
    const r = cleanroom(m, []);
    for (const name of ["HOME", "CLAUDE_CONFIG_DIR", "GH_CONFIG_DIR", "clone", "unset"]) {
      expect(r.out).toMatch(new RegExp(`^ {2}${name} `, "m"));
    }
    expect(r.out).toContain("GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN");
  });

  test("--as <login> opens the session with the test line already said", () => {
    const m = machine();
    const r = cleanroom(m, ["--as", "newcomer"]);
    expect(r.status, r.err).toBe(0);
    expect(calls(m).find((c) => c.tool === "claude")?.args).toEqual(["test as newcomer"]);
    expect(r.out).toContain("test as newcomer");
  });

  test.each([
    [["--as"], "a missing login"],
    [["--as", "../x"], "a login that is not letters, digits and hyphens"],
    [["--as", "a b"], "a login with a space"],
    [["--other"], "an unknown flag"],
  ])("refuses %j (%s) before making a folder or starting anything", (args) => {
    const m = machine();
    const r = cleanroom(m, args);
    expect(r.status).toBe(2);
    expect(readdirSync(m.tmp)).toEqual([]);
    expect(calls(m)).toEqual([]);
  });

  test("passes ANTHROPIC_API_KEY through only when it is already set", () => {
    const with_ = machine();
    cleanroom(with_, [], { ANTHROPIC_API_KEY: "key-from-shell" });
    expect(calls(with_).find((c) => c.tool === "claude")?.ANTHROPIC_API_KEY).toBe("key-from-shell");
    const without = machine();
    const r = cleanroom(without, []);
    expect(calls(without).find((c) => c.tool === "claude")?.ANTHROPIC_API_KEY).toBe("");
    expect(r.out).toContain("log in to Claude Code inside the room");
  });

  test("--linux builds the image from its Dockerfile and runs claude in the container, with the room mounted and the key passed by name only", () => {
    const m = machine();
    const before = snapshot(m.home);
    const r = cleanroom(m, ["--linux", "--as", "newcomer"], {
      ANTHROPIC_API_KEY: "key-from-shell",
    });
    expect(r.status, r.err).toBe(0);
    const dir = room(m.tmp);
    expect(built(m)).toBe(readFileSync(DOCKERFILE, "utf8"));
    const docker = calls(m).filter((c) => c.tool === "docker");
    expect(docker.map((c) => c.args[0])).toEqual(["build", "run"]);
    expect(docker[0]?.args).toEqual(["build", "-q", "-t", "commons-cleanroom", "-"]);
    const run = docker[1]?.args ?? [];
    expect(calls(m).some((c) => c.tool === "claude")).toBe(false);
    expect(run.slice(-3)).toEqual(["commons-cleanroom", "claude", "test as newcomer"]);
    expect(run).toContain(`${dir}:${dir}`);
    expect(run).toContain(`${process.cwd()}:${process.cwd()}:ro`);
    expect(run[run.indexOf("-w") + 1]).toBe(join(dir, "commons"));
    for (const name of ["HOME", "CLAUDE_CONFIG_DIR", "GH_CONFIG_DIR", "ANTHROPIC_API_KEY"]) {
      expect(run[run.indexOf(name) - 1]).toBe("-e");
    }
    expect(run.join(" ")).not.toContain("key-from-shell");
    expect(docker[1]?.HOME).toBe(join(dir, "home"));
    expect(docker[1]?.CLAUDE_CONFIG_DIR).toBe(join(dir, "claude"));
    expect(docker[1]?.GH_CONFIG_DIR).toBe(join(dir, "gh"));
    expect(r.out).toContain(`Remove it with: rm -rf '${dir}' && docker image rm commons-cleanroom`);
    expect(snapshot(m.home)).toEqual(before);
  });

  test("--linux passes the room's XDG folders into the container", () => {
    const m = machine();
    const r = cleanroom(m, ["--linux"]);
    expect(r.status, r.err).toBe(0);
    const dir = room(m.tmp);
    const run = calls(m).find((c) => c.tool === "docker" && c.args[0] === "run");
    for (const name of XDG) {
      expect(run?.args[(run?.args.indexOf(name) ?? 0) - 1]).toBe("-e");
      expect(run?.[name]).toBe((m.env[name] as string).replace(m.home, join(dir, "home")));
    }
  });

  test("--linux refuses when docker is not on PATH, before making a folder or starting anything", () => {
    const m = machine();
    without(m, "docker");
    const r = cleanroom(m, ["--linux"]);
    expect(r.status).toBe(1);
    expect(r.err).toContain("--linux needs docker on PATH");
    expect(readdirSync(m.tmp)).toEqual([]);
    expect(calls(m)).toEqual([]);
  });

  test("--linux stops when the image fails to build, and runs no container", () => {
    const m = machine();
    const r = cleanroom(m, ["--linux"], { FAKE_DOCKER_BUILD_EXIT: "1" });
    expect(r.status).toBe(1);
    expect(calls(m).map((c) => `${c.tool} ${c.args[0] ?? ""}`)).not.toContain("docker run");
    expect(calls(m).some((c) => c.tool === "claude")).toBe(false);
  });

  test("--linux without ANTHROPIC_API_KEY passes no key into the container", () => {
    const m = machine();
    cleanroom(m, ["--linux"]);
    const run = calls(m).find((c) => c.tool === "docker" && c.args[0] === "run")?.args ?? [];
    expect(run).not.toContain("ANTHROPIC_API_KEY");
    expect(run.at(-1)).toBe("claude");
  });
});

describe("scripts/cleanroom.Dockerfile", () => {
  const text = readFileSync(DOCKERFILE, "utf8");
  const code = text
    .split("\n")
    .filter((l) => !l.startsWith("#"))
    .join("\n");

  test("starts from a slim Debian and installs git, gh and curl, which with Debian's sh are a member's tools", () => {
    expect(code).toMatch(/^FROM debian:[a-z]+-slim$/m);
    const install = code.match(/apt-get install -y --no-install-recommends ([^\n\\]+)/)?.[1] ?? "";
    expect(install.trim().split(/\s+/)).toEqual(["git", "gh", "curl", "ca-certificates"]);
  });

  test("installs no Node or Python, and gets Claude Code from its native installer", () => {
    // Everything before the final check, which names them only to refuse them.
    const install = code.slice(0, code.lastIndexOf("RUN "));
    expect(install).not.toMatch(/\b(node|nodejs|npm|npx|python|python3|pip|pip3)\b/);
    expect(code).toContain("curl -fsSL https://claude.ai/install.sh | bash");
    expect(code).not.toMatch(/npm (i|install)/);
  });

  test("fails its own build when git, gh, sh, curl or claude is missing, or node or python3 is on PATH", () => {
    const check = code.slice(code.lastIndexOf("RUN "));
    for (const tool of ["git", "gh", "sh", "curl", "claude"]) {
      expect(check).toMatch(new RegExp(`(^|&& |RUN )command -v ${tool}( |$)`, "m"));
    }
    for (const tool of ["node", "nodejs", "npm", "npx", "python", "python3"]) {
      expect(check).toContain(`! command -v ${tool}`);
    }
  });
});
