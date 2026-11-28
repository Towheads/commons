import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { startBot } from "../../src/bot/main.ts";
import {
  checkForUpdate,
  createSelfUpdate,
  type Git,
  headCommit,
} from "../../src/bot/self-update.ts";
import { botDirs, sampleConfig } from "../helpers/bot.ts";
import { cleanup, commit, sh, write } from "../helpers/repo.ts";
import { fleet, head } from "../helpers/self-update.ts";

afterEach(cleanup);

describe("checkForUpdate with origin/main one commit ahead of the commit the bot started from", () => {
  test("fast-forwards the clone to that commit", () => {
    const f = fleet();
    const next = f.advance();
    expect(checkForUpdate(f.clone, f.started)).toEqual({
      kind: "updated",
      from: f.started,
      to: next,
    });
    expect(head(f.clone)).toBe(next);
    expect(readFileSync(join(f.clone, "src/bot/a.ts"), "utf8")).toBe("change 1\n");
  });

  test("is not stopped by an untracked file such as .commons/bot.log", () => {
    const f = fleet();
    write(f.clone, { ".commons/bot.log": "log\n" });
    const next = f.advance();
    expect(checkForUpdate(f.clone, f.started).kind).toBe("updated");
    expect(head(f.clone)).toBe(next);
  });

  test("restarts without a merge when the clone was already pulled by hand", () => {
    const f = fleet();
    const next = f.advance();
    sh(f.clone, "git", ["pull", "-q", "--ff-only"]);
    expect(checkForUpdate(f.clone, f.started)).toEqual({
      kind: "updated",
      from: f.started,
      to: next,
    });
  });
});

describe("checkForUpdate with a clone that cannot fast-forward", () => {
  const skipped = (r: ReturnType<typeof checkForUpdate>) => (r.kind === "skipped" ? r.reason : r);

  test("a local commit made after start leaves the clone untouched", () => {
    const f = fleet();
    write(f.clone, { "local.txt": "mine\n" });
    commit(f.clone, "local");
    const local = head(f.clone);
    f.advance();
    expect(skipped(checkForUpdate(f.clone, f.started))).toContain("local commits");
    expect(head(f.clone)).toBe(local);
  });

  test("a local commit the bot started on leaves the clone untouched", () => {
    const f = fleet();
    write(f.clone, { "local.txt": "mine\n" });
    commit(f.clone, "local");
    const local = head(f.clone);
    f.advance();
    expect(skipped(checkForUpdate(f.clone, local))).toContain("local commits");
    expect(head(f.clone)).toBe(local);
  });

  test("an uncommitted change to a tracked file is kept", () => {
    const f = fleet();
    writeFileSync(join(f.clone, "src/bot/a.ts"), "hand edit\n");
    f.advance("other.txt");
    expect(skipped(checkForUpdate(f.clone, f.started))).toContain("uncommitted changes");
    expect(head(f.clone)).toBe(f.started);
    expect(readFileSync(join(f.clone, "src/bot/a.ts"), "utf8")).toBe("hand edit\n");
  });

  test("a clone not on main is left alone", () => {
    const f = fleet();
    sh(f.clone, "git", ["checkout", "-q", "-b", "other"]);
    f.advance();
    expect(skipped(checkForUpdate(f.clone, f.started))).toContain("not on main");
    expect(head(f.clone)).toBe(f.started);
  });

  test("a fetch that fails says so", () => {
    const f = fleet();
    sh(f.clone, "git", ["remote", "set-url", "origin", join(f.clone, "nowhere")]);
    expect(skipped(checkForUpdate(f.clone, f.started))).toContain("git fetch origin main failed");
  });

  test("git that cannot be run says so", () => {
    const f = fleet();
    const broken = () => ({ status: null, out: "", error: "Error: spawn git ENOENT" });
    expect(skipped(checkForUpdate(f.clone, f.started, broken))).toContain("ENOENT");
  });
});

describe("checkForUpdate when origin/main is not ahead", () => {
  test("changes nothing and reports nothing to do", () => {
    const f = fleet();
    writeFileSync(join(f.clone, "src/bot/a.ts"), "hand edit\n");
    expect(checkForUpdate(f.clone, f.started)).toEqual({ kind: "current" });
    expect(head(f.clone)).toBe(f.started);
    expect(readFileSync(join(f.clone, "src/bot/a.ts"), "utf8")).toBe("hand edit\n");
  });

  test("a bot started on a local commit ahead of origin does not restart", () => {
    const f = fleet();
    write(f.clone, { "local.txt": "mine\n" });
    commit(f.clone, "local");
    expect(checkForUpdate(f.clone, head(f.clone))).toEqual({ kind: "current" });
  });
});

describe("createSelfUpdate", () => {
  test("logs a skip once per distinct reason, then the update", () => {
    const f = fleet();
    const lines: string[] = [];
    const update = createSelfUpdate(f.clone, f.started, (l) => lines.push(l));
    writeFileSync(join(f.clone, "src/bot/a.ts"), "hand edit\n");
    f.advance("other.txt");
    expect([update(), update(), update()]).toEqual([false, false, false]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("uncommitted changes");
    sh(f.clone, "git", ["checkout", "-q", "--", "."]);
    expect(update()).toBe(true);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(head(f.clone));
  });

  test("logs the same skip reason again after a look that finds nothing to skip", () => {
    const sha = "a".repeat(40);
    let fetchOk = false;
    const git: Git = (_cwd, args) => {
      if (args[0] === "fetch") {
        return fetchOk
          ? { status: 0, out: "", error: "" }
          : { status: 1, out: "", error: "offline" };
      }
      if (args[0] === "rev-parse") return { status: 0, out: sha, error: "" };
      return { status: 0, out: "", error: "" }; // merge-base --is-ancestor: origin/main is not ahead
    };
    const lines: string[] = [];
    const update = createSelfUpdate("/unused", sha, (l) => lines.push(l), git);
    expect([update(), update()]).toEqual([false, false]);
    expect(lines).toHaveLength(1);
    fetchOk = true;
    expect(update()).toBe(false);
    expect(lines).toHaveLength(1);
    fetchOk = false;
    expect(update()).toBe(false);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(lines[0]);
    expect(lines[1]).toContain("offline");
  });

  test("logs nothing and returns false when origin/main is not ahead", () => {
    const f = fleet();
    const lines: string[] = [];
    const update = createSelfUpdate(f.clone, f.started, (l) => lines.push(l));
    expect([update(), update()]).toEqual([false, false]);
    expect(lines).toEqual([]);
    expect(head(f.clone)).toBe(f.started);
  });
});

describe("headCommit", () => {
  test("is the full 40-character hash of a clone's HEAD", () => {
    const f = fleet();
    expect(headCommit(f.clone)).toBe(f.started);
    expect(f.started).toHaveLength(40);
  });
  test("is null for a directory that is not a git clone", () => {
    expect(headCommit("/nonexistent-dir-for-test")).toBeNull();
  });
});

describe("startBot", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Starts the bot on `clone` with a config file; `exits` collects the statuses it ends with. */
  async function start(clone: string, extra: string[]) {
    const dirs = botDirs();
    const cfg = join(dirs.root, "bot.json");
    writeFileSync(
      cfg,
      JSON.stringify({ ...sampleConfig(dirs.clone, dirs.logPath), stages: ["first"] }),
    );
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const exits: number[] = [];
    const noFetch = (async () => {
      throw new Error("no network in this test");
    }) as unknown as typeof fetch;
    const first = async () => ({ outcome: "pass" as const, reason: "ok" });
    // A --once pass reaches the absent network and fails; what the tests read happens before or around it.
    await startBot(["--config", cfg, ...extra], { COMMONS_BOT_TOKEN: "t" }, { first }, noFetch, {
      clone,
      exit: (n) => exits.push(n),
    }).catch(() => {});
    return { exits, lines: err.mock.calls.map((c) => String(c[0])) };
  }

  test("writes a line naming the full commit it runs, at start", async () => {
    const f = fleet();
    const r = await start(f.clone, ["--once"]);
    expect(r.lines).toContain(`bot: running commit ${f.started}`);
    expect(f.started).toHaveLength(40);
  });

  test("a clone whose HEAD cannot be read logs that the running commit is unknown and starts anyway", async () => {
    const notGit = mkdtempSync(join(tmpdir(), "not-a-clone-"));
    try {
      const r = await start(notGit, ["--once"]);
      expect(r.lines).toContain("bot: running commit unknown: the clone's HEAD cannot be read");
      expect(r.lines).not.toContain("bot: running commit null");
      expect(r.exits).toEqual([]);
    } finally {
      rmSync(notGit, { recursive: true, force: true });
    }
  });

  test("polling with origin/main one commit ahead, fast-forwards the clone and ends with status 0 before any pass", async () => {
    const f = fleet();
    const next = f.advance();
    const r = await start(f.clone, []);
    expect(r.exits).toEqual([0]);
    expect(head(f.clone)).toBe(next);
    expect(r.lines.some((l) => l.includes(`updated to ${next}`))).toBe(true);
  });

  test("--once never updates", async () => {
    const f = fleet();
    f.advance();
    const r = await start(f.clone, ["--once"]);
    expect(r.exits).toEqual([]);
    expect(head(f.clone)).toBe(f.started);
  });
});
