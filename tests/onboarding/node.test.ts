import { afterEach, describe, expect, test } from "vitest";
import { cleanup } from "../helpers/repo.ts";
import { sandbox } from "./helpers.ts";

afterEach(cleanup);

const installs = (calls: string[]) => calls.filter((c) => c.startsWith("brew install"));

describe("scripts/setup and Node 22", () => {
  test.each([["v22.18.0"], ["v22.20.1"], ["v22.99.0"]])(
    "installs nothing when %s is found",
    (v) => {
      const s = sandbox({ nodeVersion: v });
      expect(s.run("--yes").status).toBe(0);
      expect(installs(s.calls())).toEqual([]);
    },
  );

  test.each([["v20.11.0"], ["v22.17.9"], ["v23.0.0"], ["v18.0.0"], ["nonsense"]])(
    "installs Node 22 with brew when only %s is found, and registers that node",
    (v) => {
      const s = sandbox({ nodeVersion: v, brewNode: "v22.20.0" });
      const r = s.run("--yes");
      expect(r.status, r.stderr).toBe(0);
      expect(installs(s.calls())).toEqual(["brew install node@22"]);
      expect(s.calls().join("\n")).toContain(`commons -- ${s.prefix}/bin/node `);
      expect(s.npmCalls()).toContain(`PATH=${s.prefix}/bin:`);
    },
  );

  test("installs when there is no node at all", () => {
    const s = sandbox({ have: ["git", "gh", "npm", "brew", "claude"] });
    expect(s.run("--yes").status).toBe(0);
    expect(installs(s.calls())).toEqual(["brew install node@22"]);
  });

  test("uses a brew Node 22 already installed without installing again", () => {
    const s = sandbox({ nodeVersion: "v20.0.0", brewNode: "v22.20.0" });
    s.run("--yes");
    s.run("--yes");
    expect(installs(s.calls())).toEqual(["brew install node@22"]);
  });

  test("with no Node 22 and no brew it stops, naming Node 22, and installs and registers nothing", () => {
    const s = sandbox({ nodeVersion: "v20.0.0", have: ["git", "gh", "node", "npm", "claude"] });
    const r = s.run("--yes");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Node 22");
    expect(s.calls().join("\n")).not.toMatch(/npm|claude/);
  });

  test("stops when brew installs a Node that is still not 22", () => {
    const s = sandbox({ nodeVersion: "v20.0.0", brewNode: "v20.1.0" });
    const r = s.run("--yes");
    expect(r.status).toBe(1);
    expect(s.calls().join("\n")).not.toMatch(/npm|claude/);
  });
});
