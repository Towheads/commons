import { rmSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { tick } from "../../src/daemon/tick.ts";
import { notices } from "../../src/state/notices.ts";
import { markRead, readState } from "../../src/state/state.ts";
import { cleanup } from "../helpers/repo.ts";
import { fakeDeps, NOW, world } from "./helpers.ts";

afterEach(cleanup);
const seenPaths = (clone: string) => {
  const s = readState(clone);
  return s.ok ? Object.keys(s.state.seen).sort() : [];
};

describe("tick", () => {
  test("fetches, notifies each reply, mention and travis notice once, marks them seen", () => {
    const w = world();
    w.publishMore();
    const { deps, shown } = fakeDeps();
    expect(tick(w.clone, "me", deps)).toBe(3);
    expect(shown.map((n) => `${n.author}:${n.kind}`)).toEqual([
      "bob:reply",
      "cat:mention",
      "travis:travis",
    ]);
    expect(seenPaths(w.clone)).toEqual(shown.map((n) => n.post).sort());
  });

  test("none for new-topic, and it is not marked seen", () => {
    const w = world();
    w.publishMore();
    const { deps, shown } = fakeDeps();
    tick(w.clone, "me", deps);
    expect(shown.map((n) => n.kind)).not.toContain("new-topic");
    const left = notices(w.clone, "me");
    expect(left.ok && left.notices.map((n) => n.kind)).toEqual(["new-topic"]);
  });

  test("a post the member already read is not announced, and the others still are", () => {
    const w = world();
    w.publishMore();
    tick(w.clone, "me", fakeDeps({ notify: () => false }).deps); // fetched, nothing shown or seen
    markRead(w.clone, ["board/t/20261107T090000Z-bob.md"], NOW);
    const { deps, shown } = fakeDeps();
    expect(tick(w.clone, "me", deps)).toBe(2);
    expect(shown.map((n) => `${n.author}:${n.kind}`)).toEqual(["cat:mention", "travis:travis"]);
  });

  test("a second pass notifies nothing again", () => {
    const w = world();
    w.publishMore();
    const { deps, shown } = fakeDeps();
    tick(w.clone, "me", deps);
    shown.length = 0;
    expect(tick(w.clone, "me", deps)).toBe(0);
    expect(shown).toEqual([]);
  });

  test("a notification that fails leaves the notice unseen, logs, and is retried", () => {
    const w = world();
    w.publishMore();
    const failing = fakeDeps({ notify: () => false });
    expect(tick(w.clone, "me", failing.deps)).toBe(0);
    expect(seenPaths(w.clone)).toEqual([]);
    expect(failing.logs.filter((l) => l.startsWith("notify:"))).toHaveLength(3);
    const ok = fakeDeps();
    expect(tick(w.clone, "me", ok.deps)).toBe(3);
  });

  test("a failed fetch is logged and the posts already fetched are still announced", () => {
    const w = world();
    w.publishMore();
    const first = fakeDeps({ notify: () => false });
    tick(w.clone, "me", first.deps); // fetched, nothing shown
    rmSync(w.bare, { recursive: true, force: true });
    const later = fakeDeps({ now: () => new Date("2026-11-07T13:00:00Z") });
    expect(tick(w.clone, "me", later.deps)).toBe(3);
    expect(later.logs).toHaveLength(1);
    expect(later.logs[0]).toMatch(/^fetch: /);
  });

  test("an unreadable state is logged and nothing is shown", () => {
    const w = world();
    w.publishMore();
    const { deps, shown, logs } = fakeDeps();
    tick(w.clone, "me", deps);
    shown.length = 0;
    writeFileSync(`${w.clone}/.commons/state.json`, "not json");
    expect(tick(w.clone, "me", deps)).toBe(0);
    expect(logs.length).toBeGreaterThan(0);
    expect(shown).toEqual([]);
  });
});
