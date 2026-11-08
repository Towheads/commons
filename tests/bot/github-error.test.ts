import { describe, expect, test } from "vitest";
import { createGithub } from "../../src/bot/github.ts";

describe("a failed GitHub call", () => {
  test.each([
    ["a short body", "x".repeat(200), "x".repeat(200)],
    ["a long body", "y".repeat(500), `${"y".repeat(200)}… (+300 chars)`],
    ["no body", "", ""],
  ])("with %s: the message marks any cut, the log keeps the whole", async (_n, body, shown) => {
    const logged: string[] = [];
    const fetchFn = (async () => new Response(body, { status: 422 })) as unknown as typeof fetch;
    const g = createGithub("Towheads/commons", "t", fetchFn, (m) => logged.push(m));
    await expect(g.comment(7, "hi")).rejects.toThrow(`HTTP 422 ${shown}`);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(`HTTP 422, whole body: ${body}`);
  });
  test("without a log callback it still throws", async () => {
    const fetchFn = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    await expect(createGithub("Towheads/commons", "t", fetchFn).comment(7, "hi")).rejects.toThrow(
      "HTTP 500 no",
    );
  });
});
