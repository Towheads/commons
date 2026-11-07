import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.ts";

const USAGE = "usage: npm run mcp -- --login <github login> [--clone <path>]  (or COMMONS_LOGIN)";

const { values } = parseArgs({
  options: { clone: { type: "string" }, login: { type: "string" } },
  strict: true,
});
const login = values.login ?? process.env["COMMONS_LOGIN"] ?? "";
if (login.trim() === "") {
  console.error(`commons: no login. The notices are for one member. ${USAGE}`);
  process.exit(2);
}
const clone = resolve(values.clone ?? resolve(import.meta.dirname, "..", ".."));
await createServer({ clone, login: login.trim(), now: () => new Date() }).connect(
  new StdioServerTransport(),
);
