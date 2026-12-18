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
<<<<<<< HEAD
=======

describe("epic 1, criterion 1: a fresh clone with setup run answers who joined recently", () => {
  test("setup registers a server that starts from the clone, and the answer comes from the board", async () => {
    const fresh = freshSetup();
    expect(fresh.registered.args).toEqual([
      join(fresh.clone, "src/mcp/cli.ts"),
      "--login",
      "newcomer",
      "--clone",
      fresh.clone,
    ]);
    const client = await connectRegistered(fresh.registered);
    const model = recordedModel(FIXTURES);
    const answer = await ask(client, model, contextOf(fresh.clone), QUESTION);

    expect(answer).toContain("Travis");
    expect(answer).toContain("commons");
    expect(answer).not.toMatch(/newcomb\s+commons/i);
    expect(model.requests).toHaveLength(2);
    const result = model.requests[1]?.messages.at(-1);
    expect(result?.role).toBe("tool");
    expect(result?.content).toContain("board/introductions/20261107T120000Z-travis.md");
    // The tool result is read from the board's own files, so this holds the board's name there.
    expect(result?.content).toContain("This board is commons");
    expect(result?.content).not.toMatch(/newcomb\s+commons/i);
  });

  test("the model picks the tool only when the instructions point to it", async () => {
    const fresh = freshSetup();
    write(fresh.clone, { "onboarding/start.md": "# Welcome\n\nNothing here.\n" });
    const client = await connectRegistered(fresh.registered);
    const model = recordedModel(FIXTURES);
    await expect(ask(client, model, contextOf(fresh.clone), QUESTION)).rejects.toThrow(
      /no recorded reply for this request: the instructions do not contain/,
    );
  });

  test("the model answers only from a real tool result, not from an empty board", async () => {
    const fresh = freshSetup();
    const client = await connectRegistered(fresh.registered);
    const model = recordedModel(FIXTURES);
    const empty = {
      ...model,
      fetchFn: ((_u: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        const last = body.messages.at(-1);
        if (last.role === "tool")
          last.content = "0 introduction(s).\n\n## Notices\nNo new notices.";
        return model.fetchFn(_u as string, { ...init, body: JSON.stringify(body) });
      }) as typeof fetch,
    };
    await expect(ask(client, empty, contextOf(fresh.clone), QUESTION)).rejects.toThrow(
      /the tool result does not contain/,
    );
  });

  test("the model has no reply for a question it was not recorded for", async () => {
    const fresh = freshSetup();
    const client = await connectRegistered(fresh.registered);
    await expect(
      ask(client, recordedModel(FIXTURES), contextOf(fresh.clone), "what is the weather?"),
    ).rejects.toThrow(/the instructions do not contain|the question differs/);
  });
});
>>>>>>> origin/main
