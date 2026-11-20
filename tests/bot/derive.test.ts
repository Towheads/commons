import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { derive } from "../../src/bot/derive.ts";
import { compileThread } from "../../src/bot/thread.ts";
import { fakeGithub, post, postPath } from "../helpers/derive.ts";

// While a test sets a root, derive's tmpdir() is that folder: other files' folders cannot reach it.
const temp = vi.hoisted(() => ({ root: undefined as string | undefined, asked: 0, real: "" }));
vi.mock("node:os", async (original) => {
  const os = await original<typeof import("node:os")>();
  temp.real = os.tmpdir();
  const tmpdir = () => {
    if (temp.root === undefined) return os.tmpdir();
    temp.asked += 1;
    return temp.root;
  };
  return { ...os, default: { ...os, tmpdir }, tmpdir };
});

const P1 = postPath("ada", "2026-11-07T07:10:00Z");
const P2 = postPath("bo", "2026-11-07T08:00:00Z");
const T = "board/hello/thread.md";
const files: Record<string, string> = {
  [P1]: post("ada", "2026-11-07T07:10:00Z", "First."),
  [P2]: post("bo", "2026-11-07T08:00:00Z", "Second."),
};
const compiled = compileThread("hello", [
  { path: P1, text: files[P1] ?? "" },
  { path: P2, text: files[P2] ?? "" },
]);

describe("derive, the thread files", () => {
  test("opens a pull request that writes thread.md from every post, and logs it", async () => {
    const f = fakeGithub(files);
    await derive(f.deps, [], "commons-bot");
    expect(f.writes).toEqual([
      "branch bot/thread-hello",
      `put bot/thread-hello ${T}`,
      "pull bot/thread-hello",
    ]);
    expect(f.put.get(T)).toBe(compiled);
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0]).toMatchObject({ pr: 0, stage: "thread", outcome: "pass", model: null });
    expect(f.warnings).toEqual([]);
  });
  test("rewrites a thread.md that no longer matches the posts", async () => {
    const f = fakeGithub({ ...files, [T]: "stale\n" });
    await derive(f.deps, [], "commons-bot");
    expect(f.put.get(T)).toBe(compiled);
  });
  test("writes nothing when thread.md already is what the posts compile to", async () => {
    const f = fakeGithub({ ...files, [T]: compiled });
    await derive(f.deps, [], "commons-bot");
    expect(f.writes).toEqual([]);
    expect(f.rows).toEqual([]);
  });
  test("does not open the same pull request again on the next pass", async () => {
    const f = fakeGithub(files);
    await derive(f.deps, [], "commons-bot");
    const again = fakeGithub(files);
    await derive(again.deps, f.rows, "commons-bot");
    expect(again.writes).toEqual([]);
  });
  test("leaves thread.md unchanged and logs an error row naming the file when a post fails validation", async () => {
    const bad = { ...files, [P2]: "no front matter here\n", [T]: "stale\n" };
    const f = fakeGithub(bad);
    await derive(f.deps, [], "commons-bot");
    expect(f.writes).toEqual([]);
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0]).toMatchObject({ pr: 0, stage: "thread", outcome: "reject" });
    expect(f.rows[0]?.reason).toContain(P2);
  });
  test("names every failing file, one row each, and logs them once", async () => {
    const bad = { ...files, [P1]: "x\n", [P2]: "y\n" };
    const f = fakeGithub(bad);
    await derive(f.deps, [], "commons-bot");
    expect(f.rows.map((r) => r.reason.split(":")[0])).toEqual([P1, P2]);
    const again = fakeGithub(bad);
    await derive(again.deps, f.rows, "commons-bot");
    expect(again.rows).toEqual([]);
  });
  test("a bad post in one thread does not stop another thread's file", async () => {
    const other = postPath("cy", "2026-11-07T09:00:00Z", "dune");
    const f = fakeGithub({
      ...files,
      [P2]: "bad\n",
      [other]: post("cy", "2026-11-07T09:00:00Z", "Dune post.", {}, "dune"),
    });
    await derive(f.deps, [], "commons-bot");
    expect(f.writes).toContain("put bot/thread-dune board/dune/thread.md");
    expect(f.writes.some((w) => w.includes("thread-hello"))).toBe(false);
  });
  test("a fixed post is built afresh, because the thread's tree changed", async () => {
    const bad = fakeGithub({ ...files, [P2]: "bad\n" });
    await derive(bad.deps, [], "commons-bot");
    const fixed = fakeGithub(files);
    await derive(fixed.deps, bad.rows, "commons-bot");
    expect(fixed.put.get(T)).toBe(compiled);
  });
  test("a post that duplicates another thread's filename is a bad post", async () => {
    const dup = "board/dune/20261107T071000Z-ada.md";
    const f = fakeGithub({
      ...files,
      [dup]: post("ada", "2026-11-07T07:10:00Z", "Same second.", {}, "dune"),
    });
    await derive(f.deps, [], "commons-bot");
    expect(f.rows.some((r) => r.outcome === "reject" && r.reason.includes("same filename"))).toBe(
      true,
    );
  });
  describe("its scratch folder", () => {
    let root = "";
    beforeEach(() => {
      root = mkdtempSync(join(temp.real, "commons-derive-test-"));
      temp.root = root;
      temp.asked = 0;
    });
    afterEach(() => {
      temp.root = undefined;
      rmSync(root, { recursive: true, force: true });
    });
    test("is removed after a pass", async () => {
      await derive(fakeGithub(files).deps, [], "commons-bot");
      expect(temp.asked).toBe(1);
      expect(readdirSync(root)).toEqual([]);
    });
    test("is removed after a failing run", async () => {
      const broken = fakeGithub(files);
      broken.github.openBranchPull = async () => {
        throw new Error("GitHub is down");
      };
      await derive(broken.deps, [], "commons-bot");
      expect(broken.warnings[0]).toContain("GitHub is down");
      expect(temp.asked).toBe(1);
      expect(readdirSync(root)).toEqual([]);
    });
    test("is judged on its own folder, whatever another file's derive makes and removes meanwhile", async () => {
      // Another test file's derive, in another worker, makes and removes commons-derive-* folders in
      // the shared system temp folder. Here each readFile, which derive awaits after it made its
      // scratch folder and before it removes it, hands the event loop a turn and does the same.
      const shared = () => readdirSync(temp.real).filter((n) => n.startsWith("commons-derive-"));
      const foreign = [mkdtempSync(join(temp.real, "commons-derive-"))];
      let steps = 0;
      let moved = 0;
      try {
        for (let i = 0; i < 20; i++) {
          const f = fakeGithub(files);
          const read = f.github.readFile;
          f.github.readFile = async (...args) => {
            const text = await read(...args);
            await new Promise((r) => setImmediate(r));
            foreign.push(mkdtempSync(join(temp.real, "commons-derive-")));
            rmSync(foreign.shift() ?? "", { recursive: true, force: true });
            steps += 1;
            return text;
          };
          const before = shared().sort();
          await derive(f.deps, [], "commons-bot");
          // The listing the old check compared did change while derive ran, and still must not matter.
          if (shared().sort().join() !== before.join()) moved += 1;
          expect(readdirSync(root)).toEqual([]);
        }
        expect(temp.asked).toBe(20);
        expect(steps).toBe(40);
        expect(moved).toBe(20);
      } finally {
        for (const d of foreign) rmSync(d, { recursive: true, force: true });
      }
    });
  });
});
