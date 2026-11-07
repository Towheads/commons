import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { admit, admittedToday } from "../../../src/bot/stages/friction-state.ts";

const clone = () => mkdtempSync(join(tmpdir(), "friction-state-"));
const file = (c: string) => join(c, "state", "friction.json");

describe("the friction state in the commons-private clone", () => {
  test("a missing file is an empty state", async () => {
    expect(await admittedToday(clone(), "2026-11-07", "ada")).toEqual([]);
  });
  test("an admission is written to state/friction.json under the lowercase login", async () => {
    const c = clone();
    await admit(c, "2026-11-07", "Ada", 7);
    await admit(c, "2026-11-07", "ada", 9);
    expect(JSON.parse(readFileSync(file(c), "utf8"))).toEqual({
      day: "2026-11-07",
      logins: { ada: [7, 9] },
    });
    expect(await admittedToday(c, "2026-11-07", "ADA")).toEqual([7, 9]);
  });
  test("a new day starts empty and the write drops the earlier day", async () => {
    const c = clone();
    await admit(c, "2026-11-07", "ada", 7);
    expect(await admittedToday(c, "2026-11-08", "ada")).toEqual([]);
    await admit(c, "2026-11-08", "ben", 8);
    expect(JSON.parse(readFileSync(file(c), "utf8"))).toEqual({
      day: "2026-11-08",
      logins: { ben: [8] },
    });
  });
  test.each([
    ["not JSON", "{"],
    ["not an object", "[]"],
    ["no day", '{"logins":{}}'],
    ["a count that is not a list", '{"day":"2026-11-07","logins":{"ada":3}}'],
    ["a non-integer entry", '{"day":"2026-11-07","logins":{"ada":["x"]}}'],
  ])("a corrupt file (%s) throws on read and on write, and is left as it was", async (_n, text) => {
    const c = clone();
    mkdirSync(join(c, "state"));
    writeFileSync(file(c), text);
    await expect(admittedToday(c, "2026-11-07", "ada")).rejects.toThrow("friction state");
    await expect(admit(c, "2026-11-07", "ada", 1)).rejects.toThrow("friction state");
    expect(readFileSync(file(c), "utf8")).toBe(text);
  });
});
