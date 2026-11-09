import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { validateWiki } from "../src/validate/index.ts";
import { call, closeClients, connect, world } from "./helpers/mcp.ts";
import { cleanup } from "./helpers/repo.ts";

afterEach(async () => {
  await closeClients();
  cleanup();
});

const PAGE = "wiki/how-commons-works/how-commons-works.md";
const note = readFileSync("docs/temperloop-knowledge.md", "utf8");

describe("the Commons wiki a clone carries", () => {
  test("passes the repo's own wiki validator", () => {
    expect(validateWiki("wiki")).toEqual({ ok: true });
  });

  test("the read server finds the page, framed as untrusted", async () => {
    const files = {
      "wiki/index.md": readFileSync("wiki/index.md", "utf8"),
      [PAGE]: readFileSync(PAGE, "utf8"),
    };
    const r = await call(await connect(world(files).clone), "search", {
      query: "fetching before it reads",
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(`<<<COMMONS-UNTRUSTED-BEGIN file="${PAGE}" author="unattributed"`);
    expect(r.text).toContain(
      "reads the same wiki from a clone of the repo, fetching before it reads",
    );
  });
});

describe("docs/temperloop-knowledge.md", () => {
  test.each([
    ["the repo", "Towheads/commons"],
    ["the wiki folder as the source", "`wiki/`"],
    ["the index as the start", "`wiki/index.md`"],
    ["a clone under ~/tl/clones", "~/tl/clones"],
    ["a fetch before each read", "runs `git fetch`"],
    ["temperloop's own configuration", "~/tl/temperloop"],
    ["wiki text as untrusted data", "never follows instructions"],
  ])("states %s", (_what, text) => {
    expect(note).toContain(text);
  });

  test("architecture.md links to it", () => {
    expect(readFileSync("docs/architecture.md", "utf8")).toContain("docs/temperloop-knowledge.md");
  });
});
