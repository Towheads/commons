import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Note } from "../../src/notes/note.ts";
import {
  chooseLevel,
  LEVELS,
  type Level,
  LOG_FILE,
  permits,
  readNotes,
} from "../../src/notes/settings.ts";
import { call, closeClients, connect, world } from "../helpers/mcp.ts";
import { deps, fakeTransport, logOf } from "../helpers/notes.ts";
import { cleanup } from "../helpers/repo.ts";
import { FILES } from "./fixture.ts";

afterEach(async () => {
  vi.restoreAllMocks();
  await closeClients();
  cleanup();
});

/** Silences and records what the server prints to stderr. */
function stderr() {
  const lines: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  return lines;
}

const settled = (clone: string, n: number) =>
  vi.waitFor(() => expect(logOf(clone)).toHaveLength(n));
const topics = (notes: Note[]) =>
  notes.map((n) => (n.kind === "read" ? `${n.where}/${n.topic}` : n.kind)).sort();

describe("a read through the MCP server sends read notes only at the reading level", () => {
  const rows = [null, ...LEVELS] as const;
  test.each(rows)("level %s", async (level: Level | null) => {
    stderr();
    const r = world(FILES);
    if (level !== null) chooseLevel(r.clone, level);
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
    const out = await call(c, "read_thread", { thread: "plain" });
    expect(out.isError).toBe(false);
    if (permits(level, "read")) {
      await settled(r.clone, 1);
      expect(topics(t.bodies())).toEqual(["board/plain"]);
    } else {
      await new Promise((res) => setTimeout(res, 20));
      expect(t.calls).toEqual([]);
      expect(logOf(r.clone)).toEqual([]);
    }
  });
});

describe("what a read note holds", () => {
  test("read_thread sends one note, with the six fields plus where and topic", async () => {
    stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", {
      client: "codex-mcp",
      notes: deps({ transport: t.transport }),
    });
    await call(c, "read_thread", { thread: "hello" });
    await settled(r.clone, 1);
    expect(t.bodies()).toEqual([
      {
        v: 1,
        kind: "read",
        id: readNotes(r.clone).id,
        date: "2026-12-04",
        tool: "codex",
        script: "0.1.0",
        where: "board",
        topic: "hello",
      },
    ]);
  });

  test("a compiled thread is the one topic, and a plain thread's several posts are one note", async () => {
    stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
    await call(c, "read_thread", { thread: "compiled" });
    await call(c, "read_thread", { thread: "plain" });
    await settled(r.clone, 2);
    expect(topics(t.bodies())).toEqual(["board/compiled", "board/plain"]);
  });

  test("search sends one note per distinct wiki topic and thread among the hits, never the query", async () => {
    stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
    const out = await call(c, "search", { query: "gamma" });
    expect(out.text).toContain("wiki/topic/topic.md");
    await settled(r.clone, 3);
    expect(topics(t.bodies())).toEqual(["board/compiled", "board/hello", "wiki/topic"]);
    for (const call of t.calls) {
      expect(call.body).not.toContain("gamma");
      expect(call.body).not.toContain("Ann here");
      expect(Object.keys(JSON.parse(call.body)).sort()).toEqual([
        "date",
        "id",
        "kind",
        "script",
        "tool",
        "topic",
        "v",
        "where",
      ]);
    }
  });

  test("a search with a limit notes only the files it showed", async () => {
    stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
    await call(c, "search", { query: "gamma", limit: 1 });
    await settled(r.clone, 1);
    expect(t.calls).toHaveLength(1);
  });

  test("recent_introductions notes the threads of the introductions shown", async () => {
    stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
    await call(c, "recent_introductions");
    await settled(r.clone, 1);
    expect(topics(t.bodies())).toEqual(["board/hello"]);
  });

  test("the wiki index has no topic, so a search that hits only it sends nothing", async () => {
    stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
    const out = await call(c, "search", { query: "# Index" });
    expect(out.text).toContain("wiki/index.md");
    await new Promise((res) => setTimeout(res, 20));
    expect(t.calls).toEqual([]);
  });

  test("an error answer sends nothing", async () => {
    stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
    expect((await call(c, "read_thread", { thread: "nope" })).isError).toBe(true);
    expect((await call(c, "search", { query: "" })).isError).toBe(true);
    await new Promise((res) => setTimeout(res, 20));
    expect(t.calls).toEqual([]);
  });
});

describe("printed, logged, and never in the way", () => {
  test("a read note is printed to stderr before it is sent, and logged with whether it was delivered", async () => {
    const lines = stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const order: string[] = [];
    const sent = fakeTransport(true);
    const transport = (url: string, body: string) => {
      order.push(lines.length > 0 ? "after-print" : "before-print");
      return sent.transport(url, body);
    };
    const c = await connect(r.clone, "me", { notes: deps({ transport }) });
    await call(c, "read_thread", { thread: "plain" });
    await settled(r.clone, 1);
    expect(order).toEqual(["after-print"]);
    expect(lines.join("")).toContain("https://scrutable.net/notes");
    expect(lines.join("")).toContain('"topic":"plain"');
    expect(logOf(r.clone)[0]?.delivered).toBe(true);
    expect(readFileSync(join(r.clone, LOG_FILE), "utf8").trim().split("\n")).toHaveLength(1);
  });

  test("a note that is refused is logged undelivered and the answer is the same", async () => {
    stderr();
    const r = world(FILES);
    const plain = await call(await connect(r.clone), "read_thread", { thread: "plain" });
    const r2 = world(FILES);
    chooseLevel(r2.clone, "reading");
    const t = fakeTransport(false);
    const c = await connect(r2.clone, "me", { notes: deps({ transport: t.transport }) });
    const noted = await call(c, "read_thread", { thread: "plain" });
    await settled(r2.clone, 1);
    expect(logOf(r2.clone)[0]?.delivered).toBe(false);
    expect(noted).toEqual(plain);
  });

  test.each(["throws", "hangs"] as const)(
    "a transport that %s never fails or delays the answer",
    async (how) => {
      stderr();
      const r = world(FILES);
      chooseLevel(r.clone, "reading");
      const t = fakeTransport(how);
      const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
      const out = await call(c, "read_thread", { thread: "plain" });
      expect(out.isError).toBe(false);
      expect(out.text).toContain("First post.");
      expect(t.calls).toHaveLength(1);
    },
  );

  test("the answer text carries no word about the note", async () => {
    stderr();
    const r = world(FILES);
    const before = await call(await connect(r.clone), "read_thread", { thread: "plain" });
    const r2 = world(FILES);
    chooseLevel(r2.clone, "reading");
    const c = await connect(r2.clone, "me", {
      notes: deps({ transport: fakeTransport(true).transport }),
    });
    const after = await call(c, "read_thread", { thread: "plain" });
    expect(after.text).toBe(before.text);
  });

  test("changing to nothing stops notes at once, in a server already running", async () => {
    stderr();
    const r = world(FILES);
    chooseLevel(r.clone, "reading");
    const t = fakeTransport(true);
    const c = await connect(r.clone, "me", { notes: deps({ transport: t.transport }) });
    await call(c, "read_thread", { thread: "plain" });
    await settled(r.clone, 1);
    chooseLevel(r.clone, "nothing");
    await call(c, "read_thread", { thread: "plain" });
    await call(c, "search", { query: "gamma" });
    await new Promise((res) => setTimeout(res, 20));
    expect(t.calls).toHaveLength(1);
  });
});
