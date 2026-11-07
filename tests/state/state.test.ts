import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { markRead, markSeen, readState, STATE_FILE } from "../../src/state/state.ts";
import { cleanup, makeRepo, write } from "../helpers/repo.ts";

afterEach(cleanup);
const at = (s: string) => new Date(s);

describe("the state file", () => {
  test("a clone without one has an empty state and gains no file by reading", () => {
    const clone = makeRepo();
    expect(readState(clone)).toEqual({
      ok: true,
      state: { version: 1, lastFetch: null, seen: {}, read: {} },
    });
    expect(existsSync(join(clone, STATE_FILE))).toBe(false);
  });

  test("markSeen and markRead set separate per-post marks", () => {
    const clone = makeRepo();
    markSeen(clone, ["board/a/1.md", "board/a/2.md"], at("2026-11-07T10:00:00Z"));
    markRead(clone, ["board/a/2.md"], at("2026-11-07T11:00:00Z"));
    const r = readState(clone);
    expect(r.ok && r.state.seen).toEqual({
      "board/a/1.md": "2026-11-07T10:00:00.000Z",
      "board/a/2.md": "2026-11-07T10:00:00.000Z",
    });
    expect(r.ok && r.state.read).toEqual({ "board/a/2.md": "2026-11-07T11:00:00.000Z" });
  });
});

describe("a state file that does not parse is an error naming it", () => {
  const bad: Record<string, string> = {
    "empty file": "",
    "not JSON": "{oops",
    "not an object": "[]",
    "wrong version": '{"version":2,"lastFetch":null,"seen":{},"read":{}}',
    "bad lastFetch": '{"version":1,"lastFetch":"soon","seen":{},"read":{}}',
    "lastFetch of the wrong type": '{"version":1,"lastFetch":5,"seen":{},"read":{}}',
    "seen missing": '{"version":1,"lastFetch":null,"read":{}}',
    "read of the wrong type": '{"version":1,"lastFetch":null,"seen":{},"read":[]}',
    "mark of the wrong type": '{"version":1,"lastFetch":null,"seen":{"a":1},"read":{}}',
  };
  test.each(Object.entries(bad))("%s", (_name, text) => {
    const clone = makeRepo();
    write(clone, { [STATE_FILE]: text });
    const r = readState(clone);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain(".commons/state.json");
    const m = markSeen(clone, ["board/a/1.md"], at("2026-11-07T10:00:00Z"));
    expect(m.ok).toBe(false);
    expect(readFileSync(join(clone, STATE_FILE), "utf8")).toBe(text);
  });

  test("a state path that cannot be read is an error naming it", () => {
    const clone = makeRepo();
    write(clone, { [`${STATE_FILE}/x`]: "" });
    const r = readState(clone);
    expect(!r.ok && r.error).toContain(".commons/state.json");
  });

  test("a valid file written by hand reads back", () => {
    const clone = makeRepo();
    const text = '{"version":1,"lastFetch":"2026-11-07T10:00:00Z","seen":{},"read":{}}';
    write(clone, { [STATE_FILE]: text });
    expect(readState(clone).ok).toBe(true);
  });
});
