import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { STALE_LINE } from "../../src/mcp/answer.ts";
import { STATE_FILE } from "../../src/state/state.ts";
import { at, call, closeClients, connect, postFile, world } from "../helpers/mcp.ts";
import { cleanup, commit, sh } from "../helpers/repo.ts";
import { FILES } from "./fixture.ts";

afterEach(async () => {
  await closeClients();
  cleanup();
});

const tools: [string, Record<string, unknown>][] = [
  ["search", { query: "gamma" }],
  ["read_thread", { thread: "hello" }],
  ["recent_introductions", {}],
];
const notice = (text: string) => text.split("\n## Notices")[1] ?? "";

describe("the notices", () => {
  test.each(tools)("%s ends with them: kind, thread, context", async (name, args) => {
    const c = await connect(world(FILES).clone);
    const r = await call(c, name, args);
    expect(r.text).toMatch(/\n## Notices\n- kind: new-topic, thread: "compiled"\n/);
    const tail = notice(r.text);
    expect(tail).toContain('- kind: new-topic, thread: "hello"');
    expect(tail).toContain("| Ann here, gamma fan.");
    expect(r.text.trimEnd().endsWith(">>>")).toBe(true);
  });

  test("a notice told once is marked seen and not listed again", async () => {
    const r0 = world(FILES);
    const c = await connect(r0.clone);
    const first = await call(c, "recent_introductions");
    expect(notice(first.text)).toContain("new-topic");
    const state = JSON.parse(readFileSync(join(r0.clone, STATE_FILE), "utf8"));
    expect(Object.keys(state.seen)).toContain("board/hello/20261107T080000Z-ann.md");
    const second = await call(c, "recent_introductions");
    expect(notice(second.text)).toBe("\nNo new notices.");
  });

  test("an error result still ends with the notices and marks them seen", async () => {
    const r0 = world(FILES);
    const c = await connect(r0.clone);
    const r = await call(c, "read_thread", { thread: "nope" });
    expect(r.isError).toBe(true);
    expect(notice(r.text)).toContain("new-topic");
    const state = JSON.parse(readFileSync(join(r0.clone, STATE_FILE), "utf8"));
    expect(Object.keys(state.seen).length).toBeGreaterThan(0);
  });

  test("notices that cannot be read are said so, and nothing is marked seen", async () => {
    const r0 = world(FILES);
    writeFileSync(join(r0.clone, STATE_FILE), "not json");
    const r = await call(await connect(r0.clone), "recent_introductions");
    expect(notice(r.text)).toContain("The notices could not be read, so none were marked seen.");
    expect(readFileSync(join(r0.clone, STATE_FILE), "utf8")).toBe("not json");
  });

  test("notices that cannot be marked seen are still listed, and the failure is said", async () => {
    const r0 = world(FILES);
    // The state library writes through `state.json.<pid>.tmp`; a directory there fails every write.
    mkdirSync(join(r0.clone, `${STATE_FILE}.${process.pid}.tmp`), { recursive: true });
    const r = await call(await connect(r0.clone), "recent_introductions");
    const tail = notice(r.text);
    expect(tail).toContain('- kind: new-topic, thread: "hello"');
    expect(tail).toContain("These could not be marked seen:");
    expect(tail).toContain('file="state" author="git"');
    expect(tail).toContain("cannot be written");
  });
});

describe("fetchIfDue first", () => {
  const later = postFile({
    author: "zed",
    thread: "hello",
    posted: at(11),
    kind: "introduction",
    body: "Zed arrives.\n",
  });

  test.each(tools)("%s sees a post merged since the clone's last fetch", async (name, args) => {
    const r0 = world(FILES, later);
    const c = await connect(r0.clone);
    const r = await call(c, name, name === "search" ? { query: "zed" } : args);
    expect(r.text).toContain("Zed arrives.");
    expect(r.text).not.toContain(STALE_LINE);
  });

  test("the checkout is not changed by reading", async () => {
    const r0 = world(FILES, later);
    await call(await connect(r0.clone), "recent_introductions");
    expect(sh(r0.clone, "git", ["status", "--porcelain", "--untracked-files=no"]).trim()).toBe("");
    expect(sh(r0.clone, "git", ["log", "-1", "--format=%s"]).trim()).toBe("base");
  });

  test("a failed fetch answers from the last fetch and says so, git's message framed", async () => {
    const r0 = world(FILES);
    sh(r0.clone, "git", ["remote", "set-url", "origin", "/nonexistent/remote.git"]);
    const r = await call(await connect(r0.clone), "recent_introductions");
    expect(r.isError).toBe(false);
    expect(r.text.startsWith(STALE_LINE)).toBe(true);
    expect(r.text).toContain('file="git fetch" author="git"');
    expect(r.text).toContain("Bob here.");
  });
});

describe("a file that fails the validator", () => {
  const BAD = "board/hello/20261107T081500Z-bad.md";
  const bad = {
    [BAD]:
      "---\nauthor: bad\nthread: hello\nposted: yesterday\napproved: human\n---\nSecret <b>.\n",
  };

  test.each(tools)("%s is an error naming it, with no content", async (name, args) => {
    const c = await connect(world({ ...FILES, ...bad }).clone);
    const r = await call(c, name, args);
    expect(r.isError).toBe(true);
    expect(r.text).toContain(`file="${BAD}"`);
    expect(r.text).toContain("posted: format");
    expect(r.text).not.toContain("Ann here");
    expect(r.text).not.toContain("Bob here");
  });

  test("every failing file is named", async () => {
    const two = { ...bad, "board/hello/oops.md": "no front matter\n" };
    const r = await call(await connect(world({ ...FILES, ...two }).clone), "recent_introductions");
    expect(r.text).toContain(`file="${BAD}"`);
    expect(r.text).toContain('file="board/hello/oops.md"');
    expect(r.text).toContain("2 file(s) fail");
  });

  test("a bad file in another thread does not fail read_thread of a good one", async () => {
    const c = await connect(world({ ...FILES, ...bad, "board/other/oops.md": "x\n" }).clone);
    const r = await call(c, "read_thread", { thread: "plain" });
    expect(r.isError).toBe(false);
  });

  test("a symlinked post is an error, never followed", async () => {
    const r0 = world(FILES);
    const link = "board/hello/20261107T083000Z-eve.md";
    symlinkSync("/etc/hostname", join(r0.clone, link));
    commit(r0.clone, "link");
    sh(r0.clone, "git", ["push", "-q", "origin", "main"]);
    const r = await call(await connect(r0.clone), "recent_introductions");
    expect(r.isError).toBe(true);
    expect(r.text).toContain(`file="${link}"`);
    expect(r.text).toContain("is a symlink");
  });

  test("a missing wiki/ at the tip is empty; an unreadable tip is an error", async () => {
    const onlyBoard = Object.fromEntries(
      Object.entries(FILES).filter(([k]) => !k.startsWith("wiki/")),
    );
    const ok = await call(await connect(world(onlyBoard).clone), "search", { query: "gamma" });
    expect(ok.isError).toBe(false);
    const r0 = world(FILES);
    rmSync(join(r0.clone, ".git", "refs"), { recursive: true });
    rmSync(join(r0.clone, ".git", "packed-refs"), { force: true });
    const r = await call(await connect(r0.clone), "search", { query: "gamma" });
    expect(r.isError).toBe(true);
  });
});
