import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, test } from "vitest";
import { firstPostPass, recorded } from "../helpers/epic.ts";
import { at, call, closeClients, connect, postFile, world } from "../helpers/mcp.ts";
import { cleanup, write } from "../helpers/repo.ts";
import { freshSetup } from "./fresh-clone.ts";
import { ask, type Context, recordedModel } from "./recorded-model.ts";

const QUESTION = "who joined recently?";
const FIXTURES = ["who-joined-pick-tool.json", "who-joined-answer.json"];
const clients: Client[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await closeClients();
  cleanup();
});

/** The server as setup registered it, started the way an AI client starts it. */
async function connectRegistered(registered: { command: string; args: string[] }) {
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(new StdioClientTransport(registered));
  clients.push(client);
  return client;
}

/** The instructions a client reads in the clone: the repo's file, then the guide it names. */
const contextOf = (clone: string): Context => ({
  instructionsFile: readFileSync(join(clone, "CLAUDE.md"), "utf8"),
  guide: readFileSync(join(clone, "onboarding/start.md"), "utf8"),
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
    const w = recorded([], [], { allowMisses: true });
    await expect(w.fetchFn("http://studio.tailnet:1234/v1/chat/completions")).rejects.toThrow(
      "no recorded model reply",
    );
    await expect(w.fetchFn("https://api.github.com/user")).rejects.toThrow("no recorded exchange");
  });
});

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
