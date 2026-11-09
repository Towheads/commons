import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

const DIR = join(new URL(".", import.meta.url).pathname, "fixtures");
const URL_ = "http://model.invalid/v1/chat/completions";

interface Message {
  role: string;
  content: string | null;
  tool_call_id?: string;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
}

interface Expect {
  tools: string[];
  system_includes: string[];
  last: { role: string; content?: string; tool_call_id?: string; content_includes?: string[] };
}

interface Recorded {
  expect: Expect;
  reply: { choices: { message: Message }[] };
}

/** Why `body` is not the request the fixture was recorded for; undefined when it is. */
function mismatch(
  e: Expect,
  body: { messages: Message[]; tools: { function: { name: string } }[] },
) {
  const system = body.messages.find((m) => m.role === "system")?.content ?? "";
  const last = body.messages.at(-1);
  const names = body.tools.map((t) => t.function.name).sort();
  if (names.join() !== e.tools.join()) return `tools are ${names.join()}`;
  for (const s of e.system_includes)
    if (!system.includes(s)) return `the instructions do not contain ${s}`;
  if (last?.role !== e.last.role) return `the last message is ${last?.role}`;
  if (e.last.content !== undefined && last.content !== e.last.content)
    return "the question differs";
  if (e.last.tool_call_id !== undefined && last.tool_call_id !== e.last.tool_call_id)
    return "the tool result answers another call";
  for (const s of e.last.content_includes ?? [])
    if (!(last.content ?? "").includes(s)) return `the tool result does not contain ${s}`;
  return undefined;
}

/**
 * A model endpoint answering from recorded replies. Each reply is served only to a request that
 * matches what it was recorded for (the tool list, the instructions, the last message); any other
 * request is an error, as is a call after the replies run out. No network.
 */
export function recordedModel(fixtures: string[]) {
  const queue: Recorded[] = fixtures.map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")));
  const requests: { messages: Message[] }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) !== URL_) throw new Error(`unrecorded url: ${String(input)}`);
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    const next = queue.shift();
    if (next === undefined) throw new Error("no recorded reply left for this request");
    const why = mismatch(next.expect, body);
    if (why !== undefined) throw new Error(`no recorded reply for this request: ${why}`);
    return new Response(JSON.stringify(next.reply), { status: 200 });
  }) as typeof fetch;
  return { fetchFn, requests };
}

/** What the agent is given before the first question: the repo's instructions file, then the guide it names. */
export interface Context {
  instructionsFile: string;
  guide: string;
}

/**
 * The agent loop of a client like Claude Code: the instructions, the server's own instructions and
 * its tool list go to the model with the question; each tool call it asks for is made on `client`
 * and the result sent back, until it answers in words. At most four turns.
 */
export async function ask(
  client: Client,
  model: ReturnType<typeof recordedModel>,
  context: Context,
  question: string,
): Promise<string> {
  const { tools } = await client.listTools();
  const system = [context.instructionsFile, context.guide, client.getInstructions() ?? ""].join(
    "\n\n",
  );
  const messages: Message[] = [
    { role: "system", content: system },
    { role: "user", content: question },
  ];
  const offered = tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  for (let turn = 0; turn < 4; turn++) {
    const res = await model.fetchFn(URL_, {
      method: "POST",
      body: JSON.stringify({ model: "recorded", messages, tools: offered }),
    });
    const said = ((await res.json()) as Recorded["reply"]).choices[0]?.message as Message;
    messages.push(said);
    if (!said.tool_calls?.length) return said.content ?? "";
    for (const c of said.tool_calls) {
      const r = await client.callTool({
        name: c.function.name,
        arguments: JSON.parse(c.function.arguments),
      });
      const text = (r["content"] as { text: string }[]).map((p) => p.text).join("");
      messages.push({ role: "tool", tool_call_id: c.id, content: text });
    }
  }
  throw new Error("the model kept calling tools");
}
