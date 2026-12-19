import { afterEach, describe, expect, test } from "vitest";
import { firstPostPass, recorded } from "../helpers/epic.ts";
import { cleanup } from "../helpers/repo.ts";

afterEach(() => {
  cleanup();
});

describe("Epic 1, end to end, with no network", () => {
  test("a never-seen account's post passes friction and scan, then waits for approval", async () => {
    const r = await firstPostPass();
    expect(r.log.map((l) => [l.stage, l.outcome])).toEqual([
      ["friction", "pass"],
      ["scan", "pass"],
      ["hold", "hold"],
      ["queue", "hold"],
    ]);
    expect(r.log[2]?.reason).toBe("first-post");
    expect(r.github.filter((c) => c.url.includes("/merge"))).toEqual([]);
    expect(r.model).toHaveLength(2);
    const posted = r.github.filter((c) => c.method === "POST").map((c) => c.body ?? "");
    expect(posted.some((b) => b.includes("Rank 1 in the queue"))).toBe(true);
    expect(posted).toContain(JSON.stringify({ labels: ["first-post-today"] }));
  });

  test("a call nobody recorded fails loudly", async () => {
    const w = recorded([], [], { allowMisses: true });
    await expect(w.fetchFn("http://studio.tailnet:1234/v1/chat/completions")).rejects.toThrow(
      "no recorded model reply",
    );
    await expect(w.fetchFn("https://api.github.com/user")).rejects.toThrow("no recorded exchange");
  });
});
