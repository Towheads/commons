import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  EVERY_NOTE_FIELDS,
  parseNote,
  READ_NOTE_FIELDS,
  readNote,
  scriptVersion,
  syncNote,
  toolFromClient,
  toolFromEnv,
  topicOf,
  topicsOf,
  utcDate,
} from "../../src/notes/note.ts";

const ID = "3b241101-e2bb-4255-8caf-4136c566a962";
const parts = { id: ID, date: "2026-12-04", tool: "codex", script: "0.1.0" } as const;

describe("the note is exactly its fields", () => {
  test("a sync note holds the six every-note fields and nothing else", () => {
    expect(Object.keys(syncNote(parts)).sort()).toEqual([...EVERY_NOTE_FIELDS].sort());
    expect(syncNote(parts)).toEqual({ v: 1, kind: "sync", ...parts });
  });
  test("a read note adds where and topic and nothing else", () => {
    const n = readNote(parts, { where: "wiki", topic: "how-commons-works" });
    expect(Object.keys(n).sort()).toEqual([...EVERY_NOTE_FIELDS, ...READ_NOTE_FIELDS].sort());
  });
  test("parseNote takes a note it built, and returns it unchanged", () => {
    const s = syncNote(parts);
    const r = readNote(parts, { where: "board", topic: "intro" });
    expect(parseNote(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseNote(JSON.parse(JSON.stringify(r)))).toEqual(r);
  });

  const s = { ...syncNote(parts) } as Record<string, unknown>;
  const r = { ...readNote(parts, { where: "wiki", topic: "a-b" }) } as Record<string, unknown>;
  const without = (o: Record<string, unknown>, k: string) => {
    const { [k]: _, ...rest } = o;
    return rest;
  };
  const refused: [string, unknown][] = [
    ["null", null],
    ["a string", "sync"],
    ["an array", []],
    ["no kind", without(s, "kind")],
    ["an unknown kind", { ...s, kind: "ping" }],
    ["version 2", { ...s, v: 2 }],
    ["an id that is not a UUID", { ...s, id: "ann" }],
    ["a date with a time of day", { ...s, date: "2026-12-04T10:00:00Z" }],
    ["an unknown tool", { ...s, tool: "vim" }],
    ["a script that is a path", { ...s, script: "/home/ann/commons" }],
    ["a sync note with an extra field", { ...s, login: "ann" }],
    ["a sync note with where", { ...s, where: "wiki" }],
    ["a sync note missing script", without(s, "script")],
    ["a read note missing topic", without(r, "topic")],
    ["a read note missing where", without(r, "where")],
    ["a read note with an extra field", { ...r, query: "what is x" }],
    ["a read note with a topic that is a path", { ...r, topic: "../../etc/passwd" }],
    ["a read note with a topic with a capital", { ...r, topic: "Ann" }],
    ["a read note with an unknown where", { ...r, where: "file" }],
    ["a read note with a topic of the wrong type", { ...r, topic: 3 }],
  ];
  test.each(refused)("parseNote refuses %s", (_name, value) => {
    expect(parseNote(value)).toBeNull();
  });
});

describe("which topic a served file belongs to", () => {
  const rows: [string, { where: string; topic: string } | null][] = [
    ["wiki/how-commons-works/how-commons-works.md", { where: "wiki", topic: "how-commons-works" }],
    ["wiki/topic/data.md", { where: "wiki", topic: "topic" }],
    ["board/introductions/20261107T120000Z-travis.md", { where: "board", topic: "introductions" }],
    ["board/compiled/thread.md", { where: "board", topic: "compiled" }],
    ["wiki/index.md", null],
    ["wiki/Topic/a.md", null],
    ["wiki/has space/a.md", null],
    ["wiki/under_score/a.md", null],
    ["wiki/topic/deep/a.md", null],
    ["wiki/topic/a.png", null],
    ["board/x.md", null],
    ["README.md", null],
    ["src/mcp/a/b.md", null],
    ["", null],
  ];
  test.each(rows)("%s", (path, want) => {
    expect(topicOf(path)).toEqual(want);
  });
  test("distinct topics, in the order first served", () => {
    expect(
      topicsOf(["board/b/1.md", "wiki/a/a.md", "board/b/2.md", "wiki/index.md", "wiki/a/x.md"]),
    ).toEqual([
      { where: "board", topic: "b" },
      { where: "wiki", topic: "a" },
    ]);
  });
});

describe("the other fields", () => {
  test("script is the version in package.json", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    expect(scriptVersion()).toBe(pkg.version);
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as {
      version: string;
      packages: Record<string, { version?: string }>;
    };
    expect(lock.version).toBe(pkg.version);
    expect(lock.packages[""]?.version).toBe(pkg.version);
  });
  test("date is the UTC date with no time of day", () => {
    expect(utcDate(new Date("2026-12-04T23:59:59Z"))).toBe("2026-12-04");
    expect(utcDate(new Date("2026-12-05T00:00:00Z"))).toBe("2026-12-05");
    expect(utcDate(new Date("2026-12-05T01:30:00+05:00"))).toBe("2026-12-04");
  });
  const envRows: [string, Record<string, string | undefined>, boolean, string][] = [
    ["Claude Code's variable", { CLAUDECODE: "1" }, false, "claude-code"],
    ["Claude Code wins over a terminal", { CLAUDECODE: "1" }, true, "claude-code"],
    ["an empty Claude Code variable is not a hint", { CLAUDECODE: "" }, false, "other"],
    ["a Codex variable", { CODEX_HOME: "/x" }, false, "codex"],
    ["a terminal with no hint", {}, true, "cli"],
    ["no hint and no terminal", { PATH: "/bin" }, false, "other"],
  ];
  test.each(envRows)("tool of a sync: %s", (_n, env, tty, want) => {
    expect(toolFromEnv(env, tty)).toBe(want);
  });
  const clients: [string | undefined, string][] = [
    ["claude-code", "claude-code"],
    ["Claude Desktop", "claude-code"],
    ["codex-mcp-client", "codex"],
    ["gemini-cli", "other"],
    ["", "other"],
    [undefined, "other"],
  ];
  test.each(clients)("tool of a read from client %s", (name, want) => {
    expect(toolFromClient(name)).toBe(want);
  });
});
