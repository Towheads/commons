import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { addApproved, approvedPath, readApproved } from "../../src/bot/approved.ts";
import { botDirs } from "../helpers/bot.ts";

describe("the approved logins file", () => {
  test("a missing file is empty", async () => {
    expect([...(await readApproved(botDirs().clone))]).toEqual([]);
  });
  test("adding lowercases the login, keeps the others and writes a JSON list", async () => {
    const { clone } = botDirs();
    await addApproved(clone, "Ada");
    await addApproved(clone, "bob");
    await addApproved(clone, "ADA");
    expect(JSON.parse(readFileSync(approvedPath(clone), "utf8"))).toEqual(["ada", "bob"]);
    expect([...(await readApproved(clone))].sort()).toEqual(["ada", "bob"]);
  });
  test.each([
    ["text that is not JSON", "{"],
    ["JSON that is not a list", '{"ada":true}'],
    ["a list with a non-string", '["ada", 3]'],
  ])("%s is refused, and adding to it does not overwrite it", async (_name, body) => {
    const { clone } = botDirs();
    mkdirSync(join(clone, "approved"));
    writeFileSync(approvedPath(clone), body);
    await expect(readApproved(clone)).rejects.toThrow(/approved logins/);
    await expect(addApproved(clone, "ada")).rejects.toThrow(/approved logins/);
    expect(readFileSync(approvedPath(clone), "utf8")).toBe(body);
  });
});
