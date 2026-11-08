import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, write } from "../helpers/repo.ts";
import { freshSetup } from "./fresh-clone.ts";
import { ask, type Context, recordedModel } from "./recorded-model.ts";

const QUESTION = "who joined recently?";
const FIXTURES = ["who-joined-pick-tool.json", "who-joined-answer.json"];
const clients: Client[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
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
    expect(answer).toContain("Newcomb Commons");
    expect(model.requests).toHaveLength(2);
    const result = model.requests[1]?.messages.at(-1);
    expect(result?.role).toBe("tool");
    expect(result?.content).toContain("board/introductions/20261107T120000Z-travis.md");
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
