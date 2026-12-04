import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import type { request as httpsRequest } from "node:https";
import { describe, expect, test } from "vitest";
import { makeTransport, TIMEOUT_MS } from "../../src/notes/transport.ts";

type Req = typeof httpsRequest;

/** A request double: records what it was asked, and plays one reply, error or throw. */
function double(play: "reply" | "error" | "throw", status = 200) {
  const seen: { url: string; options: Record<string, unknown>; body: string }[] = [];
  const request = ((
    url: string,
    options: Record<string, unknown>,
    cb: (r: IncomingMessage) => void,
  ) => {
    if (play === "throw") throw new Error("boom");
    const req = new EventEmitter() as EventEmitter & { end: (b: string) => void };
    req.end = (body: string) => {
      seen.push({ url, options, body });
      if (play === "reply")
        cb({ statusCode: status, resume: () => {} } as unknown as IncomingMessage);
      else req.emit("error", new Error("refused"));
    };
    return req as unknown as ClientRequest;
  }) as unknown as Req;
  return { send: makeTransport(request), seen };
}

describe("the transport: one HTTPS POST", () => {
  test("a POST of the body with no header but Content-Type, and a three-second limit", async () => {
    const d = double("reply");
    expect(await d.send("https://scrutable.net/notes", '{"v":1}')).toBe(true);
    expect(d.seen).toHaveLength(1);
    const { url, options, body } = d.seen[0] ?? { url: "", options: {}, body: "" };
    expect(url).toBe("https://scrutable.net/notes");
    expect(body).toBe('{"v":1}');
    expect(options["method"]).toBe("POST");
    expect(options["headers"]).toEqual({ "Content-Type": "application/json" });
    expect(options["signal"]).toBeInstanceOf(AbortSignal);
    expect(TIMEOUT_MS).toBe(3000);
  });

  const statuses: [number, boolean][] = [
    [200, true],
    [201, true],
    [204, true],
    [299, true],
    [199, false],
    [301, false],
    [400, false],
    [404, false],
    [500, false],
  ];
  test.each(statuses)("reply %i is delivered: %s", async (status, delivered) => {
    expect(await double("reply", status).send("https://x.test/n", "{}")).toBe(delivered);
  });

  test("a request error is not delivered", async () => {
    expect(await double("error").send("https://x.test/n", "{}")).toBe(false);
  });

  test("a request that gets no reply is dropped after three seconds", async () => {
    // Like node's https: when the signal aborts, the request emits an error and never replies.
    const request = ((_url: string, options: { signal?: AbortSignal }) => {
      const req = new EventEmitter() as EventEmitter & { end: (b: string) => void };
      req.end = () =>
        options.signal?.addEventListener("abort", () => req.emit("error", new Error("aborted")));
      return req as unknown as ClientRequest;
    }) as unknown as Req;
    const started = Date.now();
    expect(await makeTransport(request)("https://x.test/n", "{}")).toBe(false);
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(TIMEOUT_MS - 100);
    expect(waited).toBeLessThan(TIMEOUT_MS + 2000);
  }, 10_000);

  test("a request that throws is not delivered, and does not throw", async () => {
    expect(await double("throw").send("https://x.test/n", "{}")).toBe(false);
  });

  test.each(["http://x.test/n", "ftp://x.test/n", "not a url", ""])(
    "%s is never requested",
    async (url) => {
      const d = double("reply");
      expect(await d.send(url, "{}")).toBe(false);
      expect(d.seen).toEqual([]);
    },
  );
});
