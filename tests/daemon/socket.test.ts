import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { socketPath } from "../../src/daemon/paths.ts";
import { serveCount, unreadCount } from "../../src/daemon/socket.ts";
import { readCount } from "../../src/daemon/statusline.ts";
import { tick } from "../../src/daemon/tick.ts";
import { markRead } from "../../src/state/state.ts";
import { cleanup, tempDir } from "../helpers/repo.ts";
import { fakeDeps, NOW, world } from "./helpers.ts";

afterEach(cleanup);

describe("unreadCount", () => {
  test("counts reply, mention and travis, seen by the AI or not; not new-topic", () => {
    const w = world();
    w.publishMore();
    const { deps } = fakeDeps();
    tick(w.clone, "me", deps); // fetches and marks the three seen
    expect(unreadCount(w.clone, "me")).toBe(3);
  });

  test("drops a post the member has read", () => {
    const w = world();
    w.publishMore();
    tick(w.clone, "me", fakeDeps().deps);
    markRead(w.clone, ["board/t/20261107T090000Z-bob.md"], NOW);
    expect(unreadCount(w.clone, "me")).toBe(2);
  });

  test("is undefined when the state file is unreadable", () => {
    const w = world();
    tick(w.clone, "me", fakeDeps().deps);
    writeFileSync(`${w.clone}/.commons/state.json`, "{");
    expect(unreadCount(w.clone, "me")).toBeUndefined();
  });
});

describe("serveCount and readCount", () => {
  test("serves the count as one line, 0 included; the state change is picked up", async () => {
    const w = world();
    const server = await serveCount(w.clone, "me", () => {});
    try {
      expect(await readCount(w.clone)).toBe("0");
      w.publishMore();
      tick(w.clone, "me", fakeDeps().deps);
      expect(await readCount(w.clone)).toBe("3"); // the state file changed: no invalidate needed
      markRead(w.clone, ["board/t/20261107T090000Z-bob.md"], NOW);
      expect(await readCount(w.clone)).toBe("2");
    } finally {
      await server?.close();
    }
  });

  test("serves nothing when the state is unreadable", async () => {
    const w = world();
    tick(w.clone, "me", fakeDeps().deps);
    writeFileSync(`${w.clone}/.commons/state.json`, "{");
    const server = await serveCount(w.clone, "me", () => {});
    try {
      expect(await readCount(w.clone)).toBe("");
    } finally {
      await server?.close();
    }
  });

  test("removes a stale socket file first, and its own on close", async () => {
    const w = world();
    tick(w.clone, "me", fakeDeps().deps);
    writeFileSync(socketPath(w.clone), "stale");
    const server = await serveCount(w.clone, "me", () => {});
    expect(await readCount(w.clone)).toBe("0");
    await server?.close();
    expect(existsSync(socketPath(w.clone))).toBe(false);
  });

  test("a socket path that cannot be bound is logged and the daemon runs without one", async () => {
    const clone = tempDir();
    writeFileSync(`${clone}/.commons`, "a file where the directory belongs");
    const logs: string[] = [];
    expect(await serveCount(clone, "me", (m) => logs.push(m))).toBeUndefined();
    expect(logs).toHaveLength(1);
  });
});

describe("readCount with no daemon", () => {
  test("is empty when the socket is absent", async () => {
    expect(await readCount(tempDir())).toBe("");
  });

  test("is empty when the socket file is stale", async () => {
    const clone = tempDir();
    mkdirSync(`${clone}/.commons`);
    writeFileSync(socketPath(clone), "stale");
    expect(await readCount(clone)).toBe("");
  });
});
