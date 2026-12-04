import { rmSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { cleanup } from "../helpers/repo.ts";
import { aPost, head, seeded, sync } from "./helpers.ts";

afterEach(cleanup);

describe("sync check: how far behind", () => {
  test("counts commits, those that add a post and those that change the wiki; thread.md is neither", () => {
    const r = seeded();
    r.publish(aPost(1));
    r.publish(aPost(2));
    r.publish({ "wiki/b.md": "b\n" });
    r.publish({ "board/intro/thread.md": "bot\n" });
    r.publish({ "README.md": "x\n" });
    const { text } = sync(r.clone, ["check"]);
    expect(text).toContain("5 commits behind: 2 add a post, 1 changes the wiki.");
    expect(text).toContain('Shall I bring it up to date? You can say yes, no, or "always."');
  });

  test("a commit that edits a post or a wiki page counts as a wiki change only for the wiki", () => {
    const r = seeded();
    r.publish({ "wiki/a.md": "changed\n" });
    const { text } = sync(r.clone, ["check"]);
    expect(text).toContain("1 commit behind: 0 add a post, 1 changes the wiki.");
  });

  test("a commit that only edits a post already in the clone is no added post", () => {
    const r = seeded();
    const [path, text] = Object.entries(aPost(1))[0] as [string, string];
    r.publish({ [path]: text });
    sync(r.clone, ["check"]);
    expect(sync(r.clone, ["pull"]).code).toBe(0);
    r.publish({ [path]: `${text}Edited.\n` });
    expect(sync(r.clone, ["check"]).text).toContain(
      "1 commit behind: 0 add a post, 0 change the wiki.",
    );
  });

  test("a commit that adds several posts counts once", () => {
    const r = seeded();
    r.publish({ ...aPost(1), ...aPost(2), ...aPost(3) });
    expect(sync(r.clone, ["check"]).text).toContain(
      "1 commit behind: 1 adds a post, 0 change the wiki.",
    );
  });

  test("a current clone is told so and offered nothing", () => {
    const r = seeded();
    const { text, code } = sync(r.clone, ["check"]);
    expect(code).toBe(0);
    expect(text).toContain("up to date");
    expect(text).not.toContain("Shall I");
  });

  test("the first run says it contacted GitHub as it will each time; later runs say it briefly", () => {
    const r = seeded();
    r.publish(aPost(1));
    expect(sync(r.clone, ["check"]).text).toContain(
      "Checking that contacted GitHub, as it will each time.",
    );
    const again = sync(r.clone, ["check"]).text;
    expect(again).not.toContain("as it will each time");
    expect(again).toContain("(That check contacted GitHub.)");
  });

  test("with no network it says it could not reach GitHub, changes nothing and exits 0", () => {
    const r = seeded();
    const before = head(r.clone);
    rmSync(r.bare, { recursive: true, force: true });
    const { text, code } = sync(r.clone, ["check"]);
    expect(code).toBe(0);
    expect(text).toContain("could not reach GitHub");
    expect(text).not.toContain("Shall I");
    expect(head(r.clone)).toBe(before);
  });

  test("checking alone, and then a no, leaves the clone unchanged", () => {
    const r = seeded();
    const before = head(r.clone);
    r.publish(aPost(1));
    const { reports } = sync(r.clone, ["check"]);
    expect(head(r.clone)).toBe(before);
    expect(reports).toEqual([]);
  });
});
