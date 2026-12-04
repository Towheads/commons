import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { deliverMain } from "../../src/notes/deliver.ts";
import { type Note, syncNote } from "../../src/notes/note.ts";
import {
  chooseLevel,
  LEVELS,
  type Level,
  LOG_FILE,
  permits,
  readNotes,
} from "../../src/notes/settings.ts";
import { runGit } from "../../src/sync/git.ts";
import { run } from "../../src/sync/run.ts";
import { deps, fakeSpawner, fakeTransport, logOf } from "../helpers/notes.ts";
import { cleanup } from "../helpers/repo.ts";
import { aPost, seeded, sync } from "../sync/helpers.ts";

afterEach(cleanup);

/** Runs `npm run sync -- <args>` with the real reporter, and the notes' seams replaced. */
function syncWithNotes(clone: string, args: string[], seams: ReturnType<typeof deps>) {
  const lines: string[] = [];
  const code = run(args, { clone, git: runGit, out: (l) => lines.push(l), notes: seams });
  return { text: lines.join("\n"), lines, code };
}

const rows = [null, ...LEVELS] as const;

describe("a completed sync sends one sync note, only as far as the choice allows", () => {
  test.each(rows)("level %s", (level: Level | null) => {
    const r = seeded();
    if (level !== null) chooseLevel(r.clone, level);
    r.publish(aPost(1));
    sync(r.clone, ["check"]);
    const spawner = fakeSpawner();
    const out = syncWithNotes(r.clone, ["pull"], deps({ spawn: spawner.spawn }));
    expect(out.text).toContain("1 commit added");
    expect(spawner.spawned).toHaveLength(permits(level, "sync") ? 1 : 0);
    const printed = out.lines.filter((l) => l.includes("anonymous usage note"));
    expect(printed).toHaveLength(spawner.spawned.length);
  });

  test("the note holds exactly the six fields, with the choice's id, the UTC date and the script version", () => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    r.publish(aPost(1));
    sync(r.clone, ["check"]);
    const spawner = fakeSpawner();
    syncWithNotes(r.clone, ["pull"], deps({ spawn: spawner.spawn, env: { CODEX_HOME: "/x" } }));
    expect(spawner.spawned).toEqual([
      {
        v: 1,
        kind: "sync",
        id: readNotes(r.clone).id,
        date: "2026-12-04",
        tool: "codex",
        script: "0.1.0",
      },
    ]);
  });

  test("it is printed before it is handed off, and nothing in it names the member or the machine", () => {
    const r = seeded();
    chooseLevel(r.clone, "reading");
    r.publish(aPost(1));
    sync(r.clone, ["check"]);
    const order: string[] = [];
    const lines: string[] = [];
    run(["pull"], {
      clone: r.clone,
      git: runGit,
      out: (l) => {
        order.push("print");
        lines.push(l);
      },
      notes: deps({ spawn: () => void order.push("send") }),
    });
    expect(order.slice(0, 2)).toEqual(["print", "send"]);
    const line = lines[0] ?? "";
    expect(line).toContain("https://scrutable.net/notes");
    expect(line).toContain("npm run notes -- set nothing");
    expect(line).not.toContain(r.clone);
    expect(line).not.toMatch(/@|\/home|\/Users|\/tmp/);
  });

  test("a check that finds the clone current sends nothing", () => {
    const r = seeded();
    chooseLevel(r.clone, "reading");
    const spawner = fakeSpawner();
    syncWithNotes(r.clone, ["check"], deps({ spawn: spawner.spawn }));
    syncWithNotes(r.clone, ["pull"], deps({ spawn: spawner.spawn }));
    expect(spawner.spawned).toEqual([]);
  });

  test("a sync by 'always' at a check sends one note", () => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    sync(r.clone, ["always"]);
    r.publish(aPost(1));
    const spawner = fakeSpawner();
    const out = syncWithNotes(r.clone, ["check"], deps({ spawn: spawner.spawn }));
    expect(out.text).toContain('You said "always"');
    expect(spawner.spawned).toHaveLength(1);
  });

  test("a refused pull sends nothing", () => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    const spawner = fakeSpawner();
    expect(syncWithNotes(r.clone, ["pull"], deps({ spawn: spawner.spawn })).text).toContain(
      "up to date",
    );
    expect(spawner.spawned).toEqual([]);
  });

  test("a spawner that throws changes nothing about the sync", () => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    r.publish(aPost(1));
    sync(r.clone, ["check"]);
    const out = syncWithNotes(
      r.clone,
      ["pull"],
      deps({
        spawn: () => {
          throw new Error("no process");
        },
      }),
    );
    expect(out.code).toBe(0);
    expect(out.text).toContain("1 commit added");
  });
});

describe("the detached process", () => {
  const note = (clone: string): Note =>
    syncNote({ id: readNotes(clone).id ?? "", date: "2026-12-04", tool: "other", script: "0.1.0" });

  test("sends the note it is given and logs whether it was delivered", async () => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    const n = note(r.clone);
    const t = fakeTransport(false);
    await deliverMain([r.clone, JSON.stringify(n)], t.transport);
    expect(t.bodies()).toEqual([n]);
    expect(logOf(r.clone)).toEqual([{ note: n, delivered: false }]);
  });

  test("sends nothing when the member has since said nothing", async () => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    const n = note(r.clone);
    chooseLevel(r.clone, "nothing");
    const t = fakeTransport(true);
    await deliverMain([r.clone, JSON.stringify(n)], t.transport);
    expect(t.calls).toEqual([]);
    expect(logOf(r.clone)).toEqual([]);
  });

  test.each([
    ["not JSON", "{"],
    [
      "a note with another field",
      JSON.stringify({
        ...syncNote({ id: "x", date: "d", tool: "other", script: "s" }),
        login: "ann",
      }),
    ],
    ["a number", "7"],
  ])("drops %s", async (_n, json) => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    const t = fakeTransport(true);
    await deliverMain([r.clone, json], t.transport);
    expect(t.calls).toEqual([]);
  });

  test("drops a call with the wrong number of arguments", async () => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    const t = fakeTransport(true);
    await deliverMain([r.clone], t.transport);
    await deliverMain([r.clone, JSON.stringify(note(r.clone)), "extra"], t.transport);
    expect(t.calls).toEqual([]);
  });

  test("the script runs from its path and, with the choice at nothing, sends and logs nothing", () => {
    const r = seeded();
    chooseLevel(r.clone, "activity");
    const json = JSON.stringify(note(r.clone));
    chooseLevel(r.clone, "nothing");
    const res = spawnSync("node", ["src/notes/deliver.ts", r.clone, json], { encoding: "utf8" });
    expect(res.status).toBe(0);
    expect(existsSync(join(r.clone, LOG_FILE))).toBe(false);
  });
});
