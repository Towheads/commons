import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { cleanup } from "../helpers/repo.ts";
import { aPost, commit, head, seeded, sh, sync, write } from "./helpers.ts";

afterEach(cleanup);

describe("sync pull: only on the member's word", () => {
  test("yes pulls once, with no second fetch, and reports exactly once", () => {
    const r = seeded();
    r.publish(aPost(1));
    r.publish(aPost(2));
    sync(r.clone, ["check"]);
    const out = sync(r.clone, ["pull"]);
    expect(out.text).toContain("2 commits added");
    expect(out.reports).toHaveLength(1);
    expect(out.reports[0]).toMatchObject({ commits: 2, to: head(r.clone) });
    expect(sync(r.clone, ["check"]).text).toContain("up to date");
    expect(sync(r.clone, ["pull"]).reports).toEqual([]);
  });

  test("pull makes no network call of its own: without a check it brings nothing new", () => {
    const r = seeded();
    r.publish(aPost(1));
    const before = head(r.clone);
    const out = sync(r.clone, ["pull"]);
    expect(out.text).toContain("already up to date");
    expect(out.reports).toEqual([]);
    expect(head(r.clone)).toBe(before);
  });

  test("an unknown command or an extra argument is a usage error", () => {
    const r = seeded();
    expect(sync(r.clone, ["bogus"]).code).toBe(2);
    expect(sync(r.clone, []).code).toBe(2);
    expect(sync(r.clone, ["check", "x"]).code).toBe(2);
  });
});

describe("sync always", () => {
  test("is stored in a file Git ignores, pulls now, and later checks pull without asking", () => {
    const r = seeded();
    r.publish(aPost(1));
    sync(r.clone, ["check"]);
    const out = sync(r.clone, ["always"]);
    expect(out.reports).toHaveLength(1);
    const file = join(r.clone, ".commons/sync.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      version: 1,
      always: true,
    });
    expect(sh(r.clone, "git", ["check-ignore", ".commons/sync.json"]).trim()).toBe(
      ".commons/sync.json",
    );
    expect(sh(r.clone, "git", ["status", "--porcelain"])).toBe("");
    r.publish(aPost(2));
    const next = sync(r.clone, ["check"]);
    expect(next.text).toContain('You said "always"');
    expect(next.text).not.toContain("Shall I");
    expect(next.reports).toHaveLength(1);
  });

  test("withdraw takes it back, so the next check asks again", () => {
    const r = seeded();
    sync(r.clone, ["always"]);
    expect(sync(r.clone, ["withdraw"]).text).toContain("Withdrew");
    r.publish(aPost(1));
    const next = sync(r.clone, ["check"]);
    expect(next.text).toContain("Shall I");
    expect(next.reports).toEqual([]);
  });

  test("withdraw says so when it cannot write the settings file, and does not claim success", () => {
    const r = seeded();
    write(r.clone, { ".commons": "a file where the directory should be\n" });
    const out = sync(r.clone, ["withdraw"]);
    expect(out.text).toContain("could not write");
    expect(out.text).not.toContain("Withdrew");
    writeFileSync(join(r.clone, ".commons"), "");
  });

  test("withdraw with nothing stored still succeeds", () => {
    const r = seeded();
    expect(sync(r.clone, ["withdraw"]).code).toBe(0);
    expect(existsSync(join(r.clone, ".commons/sync.json"))).toBe(true);
  });
});

describe("a clone that cannot be pulled is left alone, even with always", () => {
  const cases: [string, (clone: string) => void, RegExp][] = [
    ["a changed tracked file", (c) => write(c, { "wiki/a.md": "mine\n" }), /unsaved changes/],
    [
      "a local commit",
      (c) => {
        write(c, { "mine.md": "m\n" });
        commit(c, "mine");
      },
      /changes of its own/,
    ],
    [
      "a branch other than main",
      (c) => sh(c, "git", ["checkout", "-q", "-b", "feature"]),
      /not on the main branch \(feature\)/,
    ],
    [
      "a detached head",
      (c) => sh(c, "git", ["checkout", "-q", "--detach"]),
      /not on the main branch \(it is detached\)/,
    ],
  ];

  test.each(cases)("%s", (_name, setup, why) => {
    const r = seeded();
    r.publish(aPost(1));
    writeSettings(r.clone);
    setup(r.clone);
    const before = head(r.clone);
    const check = sync(r.clone, ["check"]);
    expect(check.text).toMatch(why);
    expect(check.text).not.toContain("Shall I");
    const pull = sync(r.clone, ["pull"]);
    expect(pull.text).toMatch(why);
    expect(head(r.clone)).toBe(before);
    expect(check.reports.length + pull.reports.length).toBe(0);
  });

  test("an untracked file does not block", () => {
    const r = seeded();
    r.publish(aPost(1));
    write(r.clone, { "scratch.txt": "s\n" });
    sync(r.clone, ["check"]);
    expect(sync(r.clone, ["pull"]).reports).toHaveLength(1);
  });

  test("a change that conflicts with the pull is refused as unsaved changes", () => {
    const r = seeded();
    r.publish({ "wiki/a.md": "theirs\n" });
    write(r.clone, { "wiki/a.md": "mine\n" });
    sync(r.clone, ["check"]);
    expect(sync(r.clone, ["pull"]).text).toContain("unsaved changes");
    expect(readFileSync(join(r.clone, "wiki/a.md"), "utf8")).toBe("mine\n");
  });
});

function writeSettings(clone: string): void {
  write(clone, {
    ".commons/sync.json": '{"version":1,"always":true,"told":true}\n',
  });
}

describe("the reporting function never fails or undoes a sync", () => {
  test.each([
    [
      "throws",
      () => {
        throw new Error("boom");
      },
    ],
    ["rejects", () => Promise.reject(new Error("boom"))],
    ["returns a promise that never settles", () => new Promise(() => {})],
  ])("when it %s", (_name, report) => {
    const r = seeded();
    r.publish(aPost(1));
    sync(r.clone, ["check"]);
    const out = sync(r.clone, ["pull"], report);
    expect(out.reports).toHaveLength(1);
    expect(out.text).toContain("1 commit added");
    expect(head(r.clone)).toBe(sh(r.clone, "git", ["rev-parse", "origin/main"]).trim());
  });
});

describe("a stored settings file that is not exactly version 1 counts as nothing stored", () => {
  const bad: [string, string][] = [
    ["empty", ""],
    ["not json", "{"],
    ["an array", "[]"],
    ["null", "null"],
    ["wrong version", '{"version":2,"always":true,"told":true}'],
    ["always of the wrong type", '{"version":1,"always":"yes","told":true}'],
    ["told missing", '{"version":1,"always":true}'],
  ];
  test.each(bad)("%s", (_name, text) => {
    const r = seeded();
    r.publish(aPost(1));
    const before = head(r.clone);
    write(r.clone, { ".commons/sync.json": text });
    const out = sync(r.clone, ["check"]);
    expect(out.text).toContain("Shall I");
    expect(head(r.clone)).toBe(before);
  });

  test("an unwritable settings file is told, and nothing is pulled", () => {
    const r = seeded();
    r.publish(aPost(1));
    write(r.clone, { ".commons": "a file where the directory should be\n" });
    const before = head(r.clone);
    const out = sync(r.clone, ["always"]);
    expect(out.text).toContain("could not store");
    expect(head(r.clone)).toBe(before);
    writeFileSync(join(r.clone, ".commons"), "");
  });
});
