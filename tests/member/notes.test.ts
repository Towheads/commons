import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { cleanup } from "../helpers/repo.ts";
import { freshClone, HAS_CURL, runIn, sandbox } from "../helpers/sandbox.ts";

const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((done) => s.close(done));
  }
  cleanup();
});

interface Seen {
  method: string;
  type: string | undefined;
  body: string;
  /** What the script had printed when the request arrived. */
  printed: string;
}

/** A local HTTP double: each request is recorded, then `answer` decides what to reply. */
async function double(
  answer: (res: ServerResponse) => void,
  printed: () => string,
): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
    });
    req.on("end", () => {
      seen.push({
        method: req.method ?? "",
        type: req.headers["content-type"],
        body,
        printed: printed(),
      });
      answer(res);
    });
  });
  servers.push(server);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/notes`, seen };
}

const ok = (res: ServerResponse) => res.end("ok");

/** A member's clone with no node on PATH; `notes(args)` runs the real scripts/notes there. */
function member() {
  const { clone } = freshClone();
  const sb = sandbox();
  let printed = "";
  const notes = (...args: string[]) =>
    new Promise<{ code: number | null; out: string; ms: number }>((done) => {
      const start = Date.now();
      printed = "";
      const child = spawn("/bin/sh", [join(clone, "scripts/notes"), ...args], {
        cwd: clone,
        env: sb.env,
      });
      let out = "";
      child.stdout.on("data", (d) => {
        out += d;
        printed = out;
      });
      child.on("close", (code) => done({ code, out, ms: Date.now() - start }));
    });
  const settings = () => JSON.parse(readFileSync(join(clone, ".commons/notes.json"), "utf8"));
  const log = () => {
    const file = join(clone, ".commons/notes.log");
    return existsSync(file)
      ? readFileSync(file, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];
  };
  /** Chooses `level`, then points the stored url at the double. */
  const choose = async (level: string, url: string) => {
    await notes("set", level);
    writeFileSync(join(clone, ".commons/notes.json"), JSON.stringify({ ...settings(), url }));
  };
  return { clone, sb, notes, settings, log, choose, printed: () => printed };
}

describe.skipIf(!HAS_CURL)("scripts/notes, with only git, gh, sh and curl on PATH", () => {
  test("status says no choice yet and the default address; nothing is sent or written", async () => {
    const m = member();
    const r = await m.notes("status");
    expect(r.out).toBe(
      "No choice recorded yet, so no note is sent.\nNotes go to https://scrutable.net/notes. Every note is kept in .commons/notes.log.\n",
    );
    expect((await m.notes("sync")).out).toBe("");
    expect(existsSync(join(m.clone, ".commons"))).toBe(false);
  });

  test.each([
    ["nothing", "Nothing: no note is sent."],
    ["activity", "Anonymous activity: one note per sync."],
    ["reading", "Anonymous activity and reading"],
  ])(
    "set %s stores the choice, with a random version 4 ID once the member says yes",
    async (level, said) => {
      const m = member();
      const r = await m.notes("set", level);
      expect(r.code).toBe(0);
      expect(r.out).toContain(said);
      const s = m.settings();
      expect(s.version).toBe(1);
      expect(s.level).toBe(level);
      if (level === "nothing") expect(s.id).toBeUndefined();
      else expect(s.id).toMatch(UUID4);
      expect((await m.notes("status")).out).toContain(`Your choice: ${said}`);
    },
  );

  test("the ID is kept across a later nothing and a later yes", async () => {
    const m = member();
    await m.notes("set", "activity");
    const id = m.settings().id;
    await m.notes("set", "nothing");
    expect(m.settings()).toEqual({ version: 1, level: "nothing", id });
    await m.notes("set", "reading");
    expect(m.settings().id).toBe(id);
  });

  test.each([
    [[]],
    [["bogus"]],
    [["set"]],
    [["set", "everything"]],
    [["status", "x"]],
    [["sync", "x"]],
    [["read"]],
  ])("a command that is not one prints the usage and exits 2: %j", async (args) => {
    const r = await member().notes(...args);
    expect(r.code).toBe(2);
    expect(r.out).toContain("usage: scripts/notes");
  });

  test("at level nothing, no request is made and nothing is logged", async () => {
    const m = member();
    const d = await double(ok, m.printed);
    await m.choose("nothing", d.url);
    expect((await m.notes("sync")).out).toBe("");
    expect((await m.notes("read", "wiki/how-commons-works")).out).toBe("");
    expect(d.seen).toEqual([]);
    expect(m.log()).toEqual([]);
  });

  test("at activity, a sync note is printed before it is sent, then logged as delivered", async () => {
    const m = member();
    const d = await double(ok, m.printed);
    await m.choose("activity", d.url);
    const r = await m.notes("sync");
    expect(r.code).toBe(0);
    expect(d.seen).toHaveLength(1);
    const got = d.seen[0] as Seen;
    expect(got.method).toBe("POST");
    expect(got.type).toBe("application/json");
    const note = JSON.parse(got.body);
    expect(Object.keys(note)).toEqual(["v", "kind", "id", "date", "tool", "script"]);
    expect(note).toEqual({
      v: 1,
      kind: "sync",
      id: m.settings().id,
      date: new Date().toISOString().slice(0, 10),
      tool: note.tool,
      script: "0.1.0",
    });
    expect(["claude-code", "codex", "cli", "other"]).toContain(note.tool);
    expect(got.printed).toContain(got.body);
    expect(got.printed).toContain(`Sending this anonymous usage note to ${d.url}`);
    expect(r.out).toContain(got.body);
    expect(m.log()).toEqual([{ note, delivered: true }]);
  });

  test("at activity a read note is not sent; at reading it carries the wiki or board topic", async () => {
    const m = member();
    const d = await double(ok, m.printed);
    await m.choose("activity", d.url);
    await m.notes("read", "wiki/how-commons-works");
    expect(d.seen).toEqual([]);
    await m.choose("reading", d.url);
    for (const arg of [
      "wiki/how-commons-works",
      "board/introductions/thread.md",
      "introductions",
      "how-commons-works",
    ]) {
      await m.notes("read", arg);
    }
    const notes = d.seen.map((s) => JSON.parse(s.body));
    expect(notes.map((n) => [n.kind, n.where, n.topic])).toEqual([
      ["read", "wiki", "how-commons-works"],
      ["read", "board", "introductions"],
      ["read", "board", "introductions"],
      ["read", "wiki", "how-commons-works"],
    ]);
    expect(Object.keys(notes[0])).toEqual([
      "v",
      "kind",
      "id",
      "date",
      "tool",
      "script",
      "where",
      "topic",
    ]);
    expect(m.log()).toHaveLength(4);
  });

  test.each([
    "wiki/index.md",
    "wiki/Bad_Name",
    "../x",
    "wiki/a/b/c",
    "wiki/a/",
    "nope",
    "board/",
    "a b",
  ])("a read of '%s' names no topic, so nothing is sent", async (arg) => {
    const m = member();
    const d = await double(ok, m.printed);
    await m.choose("reading", d.url);
    expect((await m.notes("read", arg)).code).toBe(0);
    expect(d.seen).toEqual([]);
  });

  test.each([
    ["no file", undefined],
    ["an empty file", ""],
    ["not JSON", "level=reading"],
    ["another version", { version: 2, level: "reading" }],
    ["an unknown level", { version: 1, level: "everything" }],
    ["activity with no id", { version: 1, level: "activity" }],
    ["an id that is not a version 4 UUID", { version: 1, level: "activity", id: "1234" }],
    [
      "a url that is plain http to another host",
      { version: 1, level: "activity", id: "ID", url: "http://example.com/n" },
    ],
    ["a url that is not a url", { version: 1, level: "activity", id: "ID", url: "x y" }],
  ])("a damaged choice (%s) counts as not asked and sends nothing", async (_n, content) => {
    const m = member();
    const d = await double(ok, m.printed);
    await m.notes("set", "activity");
    const id = m.settings().id;
    const file = join(m.clone, ".commons/notes.json");
    if (content === undefined) writeFileSync(file, "");
    else if (typeof content === "string") writeFileSync(file, content);
    else
      writeFileSync(
        file,
        JSON.stringify(
          JSON.parse(
            JSON.stringify(content)
              .replace("ID", id)
              .replace(
                "http://example.com/n",
                d.url.replace("http://127.0.0.1", "http://example.com"),
              ),
          ),
        ),
      );
    expect((await m.notes("status")).out).toContain("No choice recorded yet");
    expect((await m.notes("sync")).out).toBe("");
    expect(d.seen).toEqual([]);
    expect(m.log()).toEqual([]);
  });

  test("a reply that is not 2xx is logged as not delivered, and never retried", async () => {
    const m = member();
    const d = await double((res) => {
      res.statusCode = 500;
      res.end("no");
    }, m.printed);
    await m.choose("activity", d.url);
    const r = await m.notes("sync");
    expect(r.code).toBe(0);
    await new Promise((done) => setTimeout(done, 300));
    expect(d.seen).toHaveLength(1);
    expect(m.log().map((l) => l.delivered)).toEqual([false]);
  });

  test("with no reply it gives up after three seconds, exits 0, and sends once", async () => {
    const m = member();
    const d = await double(() => {}, m.printed);
    await m.choose("activity", d.url);
    const r = await m.notes("sync");
    expect(r.code).toBe(0);
    expect(r.ms).toBeGreaterThanOrEqual(2900);
    expect(r.ms).toBeLessThan(6000);
    await new Promise((done) => setTimeout(done, 500));
    expect(d.seen).toHaveLength(1);
    expect(m.log().map((l) => l.delivered)).toEqual([false]);
  }, 15000);

  test("an address nobody listens on is dropped quietly", async () => {
    const m = member();
    await m.choose("activity", "http://127.0.0.1:9/notes");
    const r = await m.notes("sync");
    expect(r.code).toBe(0);
    expect(m.log().map((l) => l.delivered)).toEqual([false]);
  });

  test("the sandbox PATH holds no node, so this ran with curl and sh alone", () => {
    const sb = sandbox();
    expect(runIn(sb, sb.bin, "command -v curl && ! command -v node").status).toBe(0);
  });
});
