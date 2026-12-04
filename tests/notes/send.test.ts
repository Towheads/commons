import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { readNote, syncNote } from "../../src/notes/note.ts";
import { sendNote } from "../../src/notes/send.ts";
import { chooseLevel, LEVELS, LOG_FILE, permits, readNotes } from "../../src/notes/settings.ts";
import { fakeTransport, logOf } from "../helpers/notes.ts";
import { cleanup, sh } from "../helpers/repo.ts";
import { seeded } from "../sync/helpers.ts";

afterEach(cleanup);

const when = { date: "2026-12-04", tool: "other", script: "0.1.0" } as const;
const kinds = ["sync", "read"] as const;
const rows = [null, ...LEVELS].flatMap((l) => kinds.map((k) => [l, k] as const));

/** A clone whose choice is `level`; the returned note carries its id. */
function chosen(level: (typeof LEVELS)[number] | null, kind: (typeof kinds)[number]) {
  const clone = seeded().clone;
  if (level !== null) chooseLevel(clone, level);
  const id = readNotes(clone).id ?? "3b241101-e2bb-4255-8caf-4136c566a962";
  const note =
    kind === "sync"
      ? syncNote({ id, ...when })
      : readNote({ id, ...when }, { where: "wiki", topic: "a" });
  return { clone, note };
}

describe("sendNote sends only what the choice allows", () => {
  test.each(rows)("level %s, a %s note", async (level, kind) => {
    const { clone, note } = chosen(level, kind);
    const t = fakeTransport(true);
    const sent = await sendNote(clone, note, t.transport);
    const allowed = permits(level, kind);
    expect(sent).toBe(allowed);
    expect(t.calls).toHaveLength(allowed ? 1 : 0);
    expect(logOf(clone)).toHaveLength(allowed ? 1 : 0);
  });

  test("a note with an id other than the stored one is not sent", async () => {
    const { clone } = chosen("reading", "sync");
    const t = fakeTransport(true);
    const other = syncNote({ id: "3b241101-e2bb-4255-8caf-4136c566a962", ...when });
    expect(await sendNote(clone, other, t.transport)).toBe(false);
    expect(t.calls).toEqual([]);
  });

  test("a choice changed to nothing stops the next send at once", async () => {
    const { clone, note } = chosen("reading", "read");
    const t = fakeTransport(true);
    expect(await sendNote(clone, note, t.transport)).toBe(true);
    chooseLevel(clone, "nothing");
    expect(await sendNote(clone, note, t.transport)).toBe(false);
    expect(t.calls).toHaveLength(1);
  });
});

describe("what is sent, and what is kept", () => {
  test("one POST body, the note as JSON, to the default address", async () => {
    const { clone, note } = chosen("activity", "sync");
    const t = fakeTransport(true);
    await sendNote(clone, note, t.transport);
    expect(t.calls).toEqual([{ url: "https://scrutable.net/notes", body: JSON.stringify(note) }]);
  });

  test("the member's own https address is used", async () => {
    const { clone, note } = chosen("activity", "sync");
    const id = (note as { id: string }).id;
    const file = join(clone, ".commons/notes.json");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    stored.url = "https://x.test/n";
    writeFileSync(file, JSON.stringify(stored));
    const t = fakeTransport(true);
    await sendNote(clone, syncNote({ id, ...when }), t.transport);
    expect(t.calls[0]?.url).toBe("https://x.test/n");
  });

  const outcomes: [string, boolean | "throws", boolean][] = [
    ["a 2xx reply", true, true],
    ["a refusal, a timeout or an error", false, false],
    ["a transport that throws", "throws", false],
  ];
  test.each(outcomes)(
    "%s is logged with whether it was delivered, and never retried",
    async (_n, answer, delivered) => {
      const { clone, note } = chosen("activity", "sync");
      const t = fakeTransport(answer);
      expect(await sendNote(clone, note, t.transport)).toBe(delivered);
      expect(t.calls).toHaveLength(1);
      expect(logOf(clone)).toEqual([{ note, delivered }]);
    },
  );

  test("each note is one more line in a log that Git ignores", async () => {
    const { clone, note } = chosen("reading", "sync");
    const t = fakeTransport(true);
    await sendNote(clone, note, t.transport);
    await sendNote(clone, note, fakeTransport(false).transport);
    expect(logOf(clone).map((l) => l.delivered)).toEqual([true, false]);
    expect(sh(clone, "git", ["check-ignore", LOG_FILE]).trim()).toBe(LOG_FILE);
    expect(sh(clone, "git", ["status", "--porcelain"])).toBe("");
  });
});
