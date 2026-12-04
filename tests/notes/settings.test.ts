import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  chooseLevel,
  DEFAULT_URL,
  type Kind,
  LEVELS,
  type Level,
  permits,
  readNotes,
  SETTINGS_FILE,
} from "../../src/notes/settings.ts";
import { plainClone } from "../helpers/notes.ts";
import { cleanup, write } from "../helpers/repo.ts";

afterEach(cleanup);

const ID = "3b241101-e2bb-4255-8caf-4136c566a962";
const store = (clone: string, text: string) => write(clone, { [SETTINGS_FILE]: text });

describe("which levels let which notes out: the one table", () => {
  const WANT: Record<Level, Record<Kind, boolean>> = {
    nothing: { sync: false, read: false },
    activity: { sync: true, read: false },
    reading: { sync: true, read: true },
  };
  test("the expectation has a row for every level", () => {
    expect(Object.keys(WANT).sort()).toEqual([...LEVELS].sort());
  });
  const rows = LEVELS.flatMap((l) => (["sync", "read"] as const).map((k) => [l, k] as const));
  test.each(rows)("level %s, kind %s", (level, kind) => {
    expect(permits(level, kind)).toBe(WANT[level][kind]);
  });
  test.each(["sync", "read"] as const)("not asked sends no %s note", (kind) => {
    expect(permits(null, kind)).toBe(false);
  });
});

describe("reading the stored choice: only the exact shape counts", () => {
  const bad: [string, string][] = [
    ["absent", ""],
    ["empty", "   "],
    ["not JSON", "not json"],
    ["an array", "[]"],
    ["null", "null"],
    ["a string", '"activity"'],
    ["version 2", JSON.stringify({ version: 2, level: "nothing" })],
    ["no version", JSON.stringify({ level: "nothing" })],
    ["unknown level", JSON.stringify({ version: 1, level: "everything", id: ID })],
    ["level of the wrong type", JSON.stringify({ version: 1, level: 1, id: ID })],
    ["activity without an id", JSON.stringify({ version: 1, level: "activity" })],
    ["reading without an id", JSON.stringify({ version: 1, level: "reading" })],
    ["an id that is not a UUID", JSON.stringify({ version: 1, level: "activity", id: "ann" })],
    [
      "a version 1 UUID",
      JSON.stringify({ version: 1, level: "activity", id: "3b241101-e2bb-1255-8caf-4136c566a962" }),
    ],
    ["an id of the wrong type", JSON.stringify({ version: 1, level: "activity", id: 7 })],
    [
      "an http address",
      JSON.stringify({ version: 1, level: "reading", id: ID, url: "http://example.com/n" }),
    ],
    [
      "an address that is not a URL",
      JSON.stringify({ version: 1, level: "reading", id: ID, url: "scrutable" }),
    ],
    [
      "an address of the wrong type",
      JSON.stringify({ version: 1, level: "reading", id: ID, url: 3 }),
    ],
  ];
  test.each(bad)("%s counts as not asked, which sends nothing", (_name, text) => {
    const clone = plainClone();
    if (text !== "") store(clone, text);
    expect(readNotes(clone)).toEqual({ level: null, id: null, url: DEFAULT_URL, custom: false });
  });

  test("a directory where the file should be is unreadable, so not asked", () => {
    const clone = plainClone();
    mkdirSync(join(clone, SETTINGS_FILE), { recursive: true });
    expect(readNotes(clone).level).toBeNull();
  });

  test.each(LEVELS)("level %s, with the default address", (level) => {
    const clone = plainClone();
    store(clone, JSON.stringify({ version: 1, level, id: ID }));
    expect(readNotes(clone)).toEqual({ level, id: ID, url: DEFAULT_URL, custom: false });
  });

  test("nothing needs no id", () => {
    const clone = plainClone();
    store(clone, JSON.stringify({ version: 1, level: "nothing" }));
    expect(readNotes(clone)).toMatchObject({ level: "nothing", id: null });
  });

  test("an https address overrides the default", () => {
    const clone = plainClone();
    store(clone, JSON.stringify({ version: 1, level: "reading", id: ID, url: "https://x.test/n" }));
    expect(readNotes(clone)).toMatchObject({ url: "https://x.test/n", custom: true });
  });
});

describe("choosing a level", () => {
  const read = (clone: string) => JSON.parse(readFileSync(join(clone, SETTINGS_FILE), "utf8"));

  test("the first yes makes a random version 4 UUID on this machine, from nothing else", () => {
    const a = plainClone();
    const b = plainClone();
    expect(chooseLevel(a, "activity")).toBe(true);
    expect(chooseLevel(b, "activity")).toBe(true);
    expect(read(a).id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(read(a).id).not.toBe(read(b).id);
    expect(Object.keys(read(a)).sort()).toEqual(["id", "level", "version"]);
  });

  test("it asks for an id only at a yes, and calls the maker once", () => {
    const clone = plainClone();
    const made: string[] = [];
    const makeId = () => {
      made.push(ID);
      return ID;
    };
    expect(chooseLevel(clone, "nothing", makeId)).toBe(true);
    expect(made).toEqual([]);
    expect(read(clone)).toEqual({ version: 1, level: "nothing" });
    expect(chooseLevel(clone, "reading", makeId)).toBe(true);
    expect(chooseLevel(clone, "activity", makeId)).toBe(true);
    expect(made).toHaveLength(1);
  });

  test("the id is kept through nothing and a later yes", () => {
    const clone = plainClone();
    chooseLevel(clone, "reading");
    const id = read(clone).id;
    chooseLevel(clone, "nothing");
    expect(read(clone)).toEqual({ version: 1, level: "nothing", id });
    chooseLevel(clone, "activity");
    expect(readNotes(clone)).toMatchObject({ level: "activity", id });
  });

  test("an address of the member's own is kept", () => {
    const clone = plainClone();
    store(clone, JSON.stringify({ version: 1, level: "nothing", url: "https://x.test/n" }));
    chooseLevel(clone, "activity");
    expect(readNotes(clone)).toMatchObject({ level: "activity", url: "https://x.test/n" });
  });

  test("it says false when the file cannot be written", () => {
    const clone = plainClone();
    writeFileSync(join(clone, ".commons"), "a file where the directory should be\n");
    expect(chooseLevel(clone, "activity")).toBe(false);
  });
});
