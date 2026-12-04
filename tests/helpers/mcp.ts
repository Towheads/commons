import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../src/mcp/server.ts";
import type { NoteDeps } from "../../src/notes/notify.ts";
import { fetchIfDue } from "../../src/state/fetch.ts";
import { makeRemote, type Remote } from "./remote.ts";

const NOW = new Date("2026-11-07T12:00:00Z");

interface Spec {
  author: string;
  thread: string;
  posted: string;
  kind?: string;
  body?: string;
}

/** A post file `{ [path]: text }` in the documented format, with a kind. */
export function postFile(p: Spec): Record<string, string> {
  const path = `board/${p.thread}/${p.posted.replace(/[-:]/g, "")}-${p.author.toLowerCase()}.md`;
  const head = `author: ${p.author}\nthread: ${p.thread}\nposted: ${p.posted}\napproved: human\n`;
  const kind = p.kind ? `kind: ${p.kind}\n` : "";
  return { [path]: `---\n${head}${kind}---\n${p.body ?? "Hello.\n"}` };
}

export const at = (h: number, m = 0): string =>
  `2026-11-07T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;

export interface Called {
  text: string;
  isError: boolean;
}

const clients: Client[] = [];

/** A client wired to the server over `clone`, in memory; `notes` are the usage note's test seams. */
export async function connect(
  clone: string,
  login = "me",
  opts: { notes?: NoteDeps; client?: string } = {},
): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const env = { clone, login, now: () => NOW, ...(opts.notes ? { notes: opts.notes } : {}) };
  await createServer(env).connect(b);
  const client = new Client({ name: opts.client ?? "test", version: "0" });
  await client.connect(a);
  clients.push(client);
  return client;
}

export async function closeClients(): Promise<void> {
  for (const c of clients.splice(0)) await c.close();
}

export async function call(
  c: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Called> {
  const r = await c.callTool({ name, arguments: args });
  const parts = r["content"] as { type: string; text: string }[];
  return { text: parts.map((p) => p.text).join(""), isError: r["isError"] === true };
}

/** A remote holding `files`, fetched into a clone; `later` is merged on the remote after. */
export function world(files: Record<string, string>, later: Record<string, string> = {}): Remote {
  const r = makeRemote(files);
  fetchIfDue(r.clone, new Date("2026-11-07T00:00:00Z"));
  if (Object.keys(later).length > 0) r.publish(later);
  return r;
}
