import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  type Note,
  readNote,
  scriptVersion,
  syncNote,
  type Topic,
  toolFromClient,
  toolFromEnv,
  utcDate,
} from "./note.ts";
import { sendNote } from "./send.ts";
import { type Kind, permits, readNotes } from "./settings.ts";
import { httpsTransport, type Transport } from "./transport.ts";

/** Hands one note to a detached process that sends and logs it; the tests replace it. */
type Spawner = (clone: string, note: Note) => void;

export interface NoteDeps {
  now?: () => Date;
  env?: Record<string, string | undefined>;
  isTTY?: boolean;
  spawn?: Spawner;
  transport?: Transport;
}

const DELIVER = fileURLToPath(new URL("./deliver.ts", import.meta.url));

/** The real spawner: a child that lives at most three seconds and outlives the sync command. */
const spawnDeliver: Spawner = (clone, note) => {
  const child = spawn(process.execPath, [DELIVER, clone, JSON.stringify(note)], {
    detached: true,
    stdio: "ignore",
  });
  child.on("error", () => {});
  child.unref();
};

/** The note the member's choice allows now, or null: not asked, "nothing", or too little to fill it. */
function allowed(clone: string, kind: Kind, now: Date) {
  const s = readNotes(clone);
  const script = scriptVersion();
  if (!permits(s.level, kind) || s.id === null || script === null) return null;
  return { url: s.url, parts: { id: s.id, date: utcDate(now), script } };
}

const printed = (url: string, note: Note) =>
  `Sending this anonymous usage note to ${url} (stop it with: npm run notes -- set nothing): ${JSON.stringify(note)}`;

/**
 * Told once for each completed sync. At "activity" or above it prints one `sync` note through
 * `print`, then hands it to a detached process, so the sync never waits. It never throws.
 */
export function noteSync(clone: string, print: (line: string) => void, deps: NoteDeps = {}): void {
  try {
    const found = allowed(clone, "sync", (deps.now ?? (() => new Date()))());
    if (found === null) return;
    const env = deps.env ?? process.env;
    const tool = toolFromEnv(env, deps.isTTY ?? process.stdout.isTTY === true);
    const note = syncNote({ ...found.parts, tool });
    print(printed(found.url, note));
    (deps.spawn ?? spawnDeliver)(clone, note);
  } catch {
    // A note that cannot be made or handed off never fails a sync.
  }
}

/**
 * Told of the topics one MCP answer served. At "reading" it prints one `read` note per topic through
 * `print`, then sends each without the answer waiting for it. It never throws or rejects.
 */
export async function noteReads(
  clone: string,
  topics: readonly Topic[],
  client: string | undefined,
  print: (line: string) => void,
  deps: NoteDeps = {},
): Promise<void> {
  try {
    const found = allowed(clone, "read", (deps.now ?? (() => new Date()))());
    if (found === null) return;
    const tool = toolFromClient(client);
    const transport = deps.transport ?? httpsTransport;
    await Promise.all(
      topics.map((t) => {
        const note = readNote({ ...found.parts, tool }, t);
        print(printed(found.url, note));
        return sendNote(clone, note, transport);
      }),
    );
  } catch {
    // A note that cannot be made or sent never fails a read.
  }
}
