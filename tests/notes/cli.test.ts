import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { run } from "../../src/notes/cli.ts";
import { readNotes } from "../../src/notes/settings.ts";
import { cleanup, sh } from "../helpers/repo.ts";
import { seeded } from "../sync/helpers.ts";

afterEach(cleanup);

function notes(clone: string, args: string[]) {
  const lines: string[] = [];
  const code = run(args, { clone, out: (l) => lines.push(l) });
  return { text: lines.join("\n"), code };
}

describe("npm run notes", () => {
  test("is registered as a script", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["notes"]).toBe("node src/notes/cli.ts");
  });

  test("runs from the script path: an unknown command is a usage error", () => {
    const r = spawnSync("node", ["src/notes/cli.ts", "bogus"], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("usage: npm run notes");
  });

  test("status before any choice says none is recorded, so nothing is sent", () => {
    const { text, code } = notes(seeded().clone, ["status"]);
    expect(code).toBe(0);
    expect(text).toContain("No choice recorded yet, so no note is sent.");
    expect(text).toContain("https://scrutable.net/notes");
    expect(text).toContain(".commons/notes.log");
  });

  const levels: [string, string][] = [
    ["nothing", "Nothing"],
    ["activity", "Anonymous activity: one note per sync."],
    ["reading", "Anonymous activity and reading"],
  ];
  test.each(levels)("set %s stores it, and status then says so", (level, words) => {
    const clone = seeded().clone;
    const set = notes(clone, ["set", level]);
    expect(set.code).toBe(0);
    expect(set.text).toContain(words);
    expect(readNotes(clone).level).toBe(level);
    const status = notes(clone, ["status"]).text;
    expect(status).toContain(`Your choice: ${words}`);
    expect(status).not.toContain("No choice recorded");
  });

  test("the choice is in a file Git ignores", () => {
    const clone = seeded().clone;
    notes(clone, ["set", "activity"]);
    expect(sh(clone, "git", ["check-ignore", ".commons/notes.json"]).trim()).toBe(
      ".commons/notes.json",
    );
    expect(sh(clone, "git", ["status", "--porcelain"])).toBe("");
  });

  test("one command changes it, and nothing stops notes at once", () => {
    const clone = seeded().clone;
    notes(clone, ["set", "reading"]);
    expect(readNotes(clone).level).toBe("reading");
    notes(clone, ["set", "nothing"]);
    expect(readNotes(clone).level).toBe("nothing");
  });

  const usage: string[][] = [
    [],
    ["bogus"],
    ["set"],
    ["set", "everything"],
    ["set", "activity", "x"],
    ["status", "x"],
    ["Set", "nothing"],
  ];
  test.each(usage)("%j is a usage error and changes nothing", (...args) => {
    const clone = seeded().clone;
    const { text, code } = notes(clone, args);
    expect(code).toBe(2);
    expect(text).toContain("usage: npm run notes");
    expect(existsSync(join(clone, ".commons/notes.json"))).toBe(false);
  });

  test("says so, and exits 1, when it cannot store the choice", () => {
    const clone = seeded().clone;
    writeFileSync(join(clone, ".commons"), "a file where the directory should be\n");
    const { text, code } = notes(clone, ["set", "nothing"]);
    expect(code).toBe(1);
    expect(text).toContain("could not write");
    expect(text).not.toContain("Stored");
  });
});
