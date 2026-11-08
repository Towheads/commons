import { describe, expect, test } from "vitest";
import { admit } from "../../src/bot/queue.ts";
import type { ChatMessage } from "../../src/bot/types.ts";
import { heldRow, holdWorld } from "../helpers/bot.ts";

const NOW = "2026-11-07T10:00:00Z";
const pulls = [1, 2].map((number) => ({ number, posted: `2026-11-07T0${number}:00:00Z` }));
const rows = [1, 2].map((i) => heldRow(i, "2026-11-07T06:00:00Z"));
const comments = (calls: string[]) => calls.filter((c) => c.startsWith("comment "));
const ranking = JSON.stringify({
  ranking: [2, 1].map((pr) => ({ pr, reason: `r${pr}`, duplicateOf: null })),
});
/** Ends with a mark that a 1,500 character cut would drop. */
const long = (n: number) => `${"a".repeat(3000)} END-OF-${n}`;

describe("the ranking model reads each post whole", () => {
  test("a post over 1,500 characters reaches the model with every character", async () => {
    const sent: ChatMessage[][] = [];
    const chat = async (m: ChatMessage[]) => {
      sent.push(m);
      return ranking;
    };
    const w = holdWorld({ pulls, rows, now: NOW, chat, body: long });
    await admit(w.world);
    const user = sent[0]?.[1]?.content ?? "";
    expect(user).toContain(long(1));
    expect(user).toContain(long(2));
    expect(comments(w.calls).every((c) => c.includes("Reason:"))).toBe(true);
  });

  test("a request within maxInputChars is sent", async () => {
    let calls = 0;
    const chat = async () => {
      calls++;
      return ranking;
    };
    const w = holdWorld({ pulls, rows, now: NOW, chat, body: long, maxInputChars: 100_000 });
    await admit(w.world);
    expect(calls).toBe(1);
  });

  test("a request over maxInputChars makes no call, orders by posted and says so", async () => {
    let calls = 0;
    const chat = async () => {
      calls++;
      return ranking;
    };
    const w = holdWorld({ pulls, rows, now: NOW, chat, body: long, maxInputChars: 5000 });
    await admit(w.world);
    expect(calls).toBe(0);
    const sent = comments(w.calls);
    expect(sent.map((c) => Number(/^comment (\d+) /.exec(c)?.[1]))).toEqual([1, 2]);
    expect(sent.every((c) => c.includes("The model was unavailable"))).toBe(true);
    expect(w.calls.some((c) => c.startsWith("warn ") && c.includes("maxInputChars 5000"))).toBe(
      true,
    );
  });
});
