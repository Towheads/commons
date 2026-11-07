import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { startDaemon } from "../../src/daemon/main.ts";
import { FETCH_EVERY_MS, socketPath } from "../../src/daemon/paths.ts";
import { readCount } from "../../src/daemon/statusline.ts";
import { cleanup } from "../helpers/repo.ts";
import { fakeDeps, ROOT, stubBin, world } from "./helpers.ts";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("startDaemon", () => {
  test("refuses to start without --clone and --login", async () => {
    await expect(startDaemon(["--login", "me"])).rejects.toThrow(/usage/);
    await expect(startDaemon(["--clone", "/tmp"])).rejects.toThrow(/usage/);
  });

  test("runs a pass at launch and calls fetchIfDue again every ten minutes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const w = world();
    const { deps, shown } = fakeDeps();
    const args = ["--clone", w.clone, "--login", "me"];
    const daemon = await startDaemon(args, { notify: deps.notify, log: deps.log });
    try {
      expect(shown).toEqual([]);
      w.publishMore();
      vi.advanceTimersByTime(FETCH_EVERY_MS - 1000);
      expect(shown).toEqual([]);
      vi.advanceTimersByTime(1000);
      expect(shown.map((n) => n.kind)).toEqual(["reply", "mention", "travis"]);
      expect(await readCount(w.clone)).toBe("3");
    } finally {
      await daemon.stop();
    }
  });

  test("a pass that throws is logged and the next one still runs", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const w = world();
    const { deps, logs } = fakeDeps();
    let calls = 0;
    const notify = () => {
      calls += 1;
      throw new Error("boom");
    };
    const daemon = await startDaemon(["--clone", w.clone, "--login", "me"], {
      log: deps.log,
      notify,
    });
    try {
      w.publishMore();
      vi.advanceTimersByTime(FETCH_EVERY_MS);
      vi.advanceTimersByTime(FETCH_EVERY_MS);
      expect(calls).toBeGreaterThanOrEqual(2);
      expect(logs.filter((l) => l.startsWith("pass: boom")).length).toBe(calls);
    } finally {
      await daemon.stop();
    }
  });
});

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

describe("the daemon as launchd runs it", () => {
  test("node src/daemon/main.ts notifies through osascript, serves the count, stops on SIGTERM", async () => {
    const w = world();
    w.publishMore();
    const osa = stubBin("osascript");
    const env = { ...process.env, PATH: `${osa.dir}:${process.env["PATH"]}` };
    const main = join(ROOT, "src/daemon/main.ts");
    const child: ChildProcess = spawn("node", [main, "--clone", w.clone, "--login", "me"], { env });
    const exited = new Promise<number | null>((r) => child.once("exit", (code) => r(code)));
    try {
      await until(async () => (await readCount(w.clone)) === "3");
      await until(
        () => existsSync(osa.calls) && readFileSync(osa.calls, "utf8").includes("Post by"),
      );
      const calls = readFileSync(osa.calls, "utf8");
      expect(calls).toContain("Reply: bob in t");
      expect(calls).toContain("Mention: cat in other");
      expect(calls).toContain("Post by Travis: travis in third");
      expect(calls).not.toMatch(/new topic|fresh|ann/i);
      expect(calls.match(/^Commons$/gm)).toHaveLength(3);
    } finally {
      child.kill("SIGTERM");
    }
    expect(await exited).toBe(0);
    expect(existsSync(socketPath(w.clone))).toBe(false);
  });
});
