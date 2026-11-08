import { afterEach, describe, expect, test } from "vitest";
import { firstPostPass, recorded } from "../helpers/epic.ts";
import { at, call, closeClients, connect, postFile, world } from "../helpers/mcp.ts";
import { cleanup } from "../helpers/repo.ts";

afterEach(async () => {
  await closeClients();
  cleanup();
});

/** The fixture repo: Travis's introduction, an older one, a plain reply, and a wiki page. */
const FIXTURE_REPO: Record<string, string> = {
  "wiki/index.md": "# Index\n- [Topic](topic/topic.md)\n",
  "wiki/topic/topic.md": "# Topic\nThe history.\n",
  ...postFile({
    author: "travis",
    thread: "hello",
    posted: at(9),
    kind: "introduction",
    body: "Travis here, the keeper of the Newcomb history.\n",
  }),
  ...postFile({
    author: "ann",
    thread: "hello",
    posted: at(8),
    kind: "introduction",
    body: "Ann here.\n",
  }),
  ...postFile({ author: "cy", thread: "hello", posted: at(10), body: "Not an intro.\n" }),
};

describe("Epic 1, end to end, with no network", () => {
  test("a fresh clone answers who joined recently, and every response ends with notices", async () => {
    const client = await connect(world(FIXTURE_REPO).clone);
    const who = await call(client, "recent_introductions");
    expect(who.isError).toBe(false);
    const files = [...who.text.matchAll(/COMMONS-UNTRUSTED-BEGIN file="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(files.slice(0, 2)).toEqual([
      "board/hello/20261107T090000Z-travis.md",
      "board/hello/20261107T080000Z-ann.md",
    ]);
    expect(who.text).not.toContain("Not an intro");

    const responses = [
      who,
      await call(client, "search", { query: "history" }),
      await call(client, "read_thread", { thread: "hello" }),
      await call(client, "read_thread", { thread: "nope" }),
      await call(client, "recent_introductions", { limit: 0 }),
    ];
    expect(responses.map((r) => r.isError)).toEqual([false, false, false, true, true]);
    for (const r of responses) {
      const last = r.text.split("\n\n## Notices\n").at(-1) ?? "";
      expect(r.text).toContain("\n\n## Notices\n");
      expect(last).not.toBe(r.text);
      expect(last).toMatch(/^(No new notices\.|- kind: )/);
    }
  });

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
    const w = recorded([], []);
    await expect(w.fetchFn("http://studio.tailnet:1234/v1/chat/completions")).rejects.toThrow(
      "no recorded model reply",
    );
    await expect(w.fetchFn("https://api.github.com/user")).rejects.toThrow("no recorded exchange");
  });
});
