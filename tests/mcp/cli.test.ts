import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, test } from "vitest";
import { closeClients, world } from "../helpers/mcp.ts";
import { cleanup } from "../helpers/repo.ts";
import { FILES } from "./fixture.ts";

afterEach(async () => {
  await closeClients();
  cleanup();
});

const CLI = "src/mcp/cli.ts";
const env = (extra: Record<string, string> = {}) => {
  const { COMMONS_LOGIN: _drop, ...rest } = process.env;
  return { ...rest, ...extra } as Record<string, string>;
};

describe("npm run mcp", () => {
  test("is registered as a script that runs the cli", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts.mcp).toBe(`node ${CLI}`);
  });

  test("will not start without a login, and says so", () => {
    const r = spawnSync("node", [CLI, "--clone", "."], { encoding: "utf8", env: env() });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("no login");
  });

  test.each([
    ["the --login flag", ["--login", "me"], {}],
    ["COMMONS_LOGIN", [], { COMMONS_LOGIN: "me" }],
  ])("serves over stdio with %s", async (_n, flags, extra) => {
    const r0 = world(FILES);
    const transport = new StdioClientTransport({
      command: "node",
      args: [CLI, "--clone", r0.clone, ...flags],
      env: env(extra),
    });
    const client = new Client({ name: "test", version: "0" });
    await client.connect(transport);
    try {
      const r = await client.callTool({ name: "recent_introductions", arguments: {} });
      const text = (r["content"] as { text: string }[])[0]?.text ?? "";
      expect(text).toContain("| Bob here.");
      expect(text).toContain("## Notices");
    } finally {
      await client.close();
    }
  });

  test("the login flag wins over COMMONS_LOGIN", async () => {
    const r0 = world(FILES);
    const transport = new StdioClientTransport({
      command: "node",
      args: [CLI, "--clone", r0.clone, "--login", "ann"],
      env: env({ COMMONS_LOGIN: "bob" }),
    });
    const client = new Client({ name: "test", version: "0" });
    await client.connect(transport);
    try {
      const r = await client.callTool({ name: "recent_introductions", arguments: {} });
      const text = (r["content"] as { text: string }[])[0]?.text ?? "";
      const tail = text.split("\n## Notices")[1] ?? "";
      expect(tail).toContain('author="bob"');
      expect(tail).not.toContain('author="ann"');
    } finally {
      await client.close();
    }
  });
});
