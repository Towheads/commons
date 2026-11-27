import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const json = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

/** Every file under `dir`, relative, skipping node_modules. */
const files = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(
    (f) => !f.split("/").includes("node_modules"),
  );

describe("the toolchain: TypeScript, strict, on Node 22", () => {
  test("the compiler is strict, and the repo declares Node 22 and no other", () => {
    // decision #5: TypeScript, strict, on Node 22, for the scripts, the daemon and the bot.
    const tsconfig = json("tsconfig.json");
    expect((tsconfig["compilerOptions"] as Record<string, unknown>)["strict"]).toBe(true);
    expect(json("package.json")["engines"]).toEqual({ node: ">=22.18.0 <23" });
  });

  test("the entry points of the scripts, the daemon and the bot are TypeScript run by node", () => {
    // decision #5: one language for the member's script, the daemon and the bot.
    const scripts = json("package.json")["scripts"] as Record<string, string>;
    expect(scripts["post"]).toBe("node src/post/cli.ts");
    expect(scripts["mcp"]).toBe("node src/mcp/cli.ts");
    expect(scripts["bot"]).toBe("node src/bot/main.ts");
    expect(readFileSync("scripts/daemon.plist.template", "utf8")).toContain("main.ts");
    expect(readFileSync("scripts/bot.plist.template", "utf8")).toContain("main.ts");
  });

  test("src holds TypeScript only: no Python or Go", () => {
    // decision #5: not Python with uv, not Go for the bot.
    const other = files("src").filter((f) => /\.(py|go|js|mjs|cjs)$/.test(f));
    expect(other).toEqual([]);
    expect(files("src").some((f) => f.endsWith(".ts"))).toBe(true);
    expect(["pyproject.toml", "uv.lock", "go.mod"].filter((f) => existsSync(f))).toEqual([]);
  });
});
