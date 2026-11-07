import { spawn, spawnSync } from "node:child_process";
import { afterEach, describe, expect, test } from "vitest";
import { serveCount } from "../../src/daemon/socket.ts";
import { tick } from "../../src/daemon/tick.ts";
import { cleanup } from "../helpers/repo.ts";
import { fakeDeps, ROOT, world } from "./helpers.ts";

afterEach(cleanup);

/** scripts/statusline from the real tree, reading the socket of a clone of the same layout. */
function statusline(clone: string) {
  return spawnSync("node", [`${ROOT}src/daemon/statusline.ts`, clone], { encoding: "utf8" });
}

describe("scripts/statusline", () => {
  test("prints nothing when the socket is absent", () => {
    const r = spawnSync(`${ROOT}scripts/statusline`, { encoding: "utf8", cwd: "/" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("the entry point prints the count the daemon serves", async () => {
    const w = world();
    w.publishMore();
    tick(w.clone, "me", fakeDeps().deps);
    const server = await serveCount(w.clone, "me", () => {});
    try {
      // spawnSync would block the server's event loop: run it asynchronously.
      const out = await new Promise<string>((done) => {
        let text = "";
        const p = spawn("node", [`${ROOT}src/daemon/statusline.ts`, w.clone]);
        p.stdout.on("data", (c) => {
          text += c;
        });
        p.on("close", () => done(text));
      });
      expect(out).toBe("3\n");
    } finally {
      await server?.close();
    }
  });

  test("the entry point prints nothing for a clone with no daemon", () => {
    const w = world();
    const r = statusline(w.clone);
    expect(r.stdout).toBe("");
  });
});
