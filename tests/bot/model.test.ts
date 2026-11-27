import { describe, expect, test } from "vitest";
import { createModelClient } from "../../src/bot/model.ts";
import { fixture, replay } from "../helpers/replay.ts";

const config = { baseUrl: "http://studio.tailnet:1234/", name: "qwen-moderation", timeoutMs: 50 };
const host = "http://studio.tailnet:1234";
const chat = {
  method: "POST",
  url: `${host}/v1/chat/completions`,
  status: 200,
  fixture: "chat-ok.json",
};

describe("the model client", () => {
  test("posts the configured model and messages to /v1/chat/completions at the configured base URL", async () => {
    const { fetchFn, calls } = replay([chat]);
    const reply = await createModelClient(config, fetchFn).chat([{ role: "user", content: "hi" }]);
    expect(reply).toBe("fine");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${host}/v1/chat/completions`);
    expect(JSON.parse(calls[0]?.body ?? "")).toEqual({
      model: "qwen-moderation",
      messages: [{ role: "user", content: "hi" }],
      stream: false,
    });
  });
  test("another base URL and model name come from config alone", async () => {
    // decision #8: the model is the Studio's, reached over the tailnet at the configured address; the address and name are config, never code.
    const other = { ...config, baseUrl: "http://other:9", name: "llama" };
    const { fetchFn, calls } = replay([{ ...chat, url: "http://other:9/v1/chat/completions" }]);
    await createModelClient(other, fetchFn).chat([]);
    expect(calls[0]?.url).toBe("http://other:9/v1/chat/completions");
    expect(JSON.parse(calls[0]?.body ?? "").model).toBe("llama");
  });
  test("an HTTP error fails", async () => {
    const { fetchFn } = replay([{ ...chat, status: 503 }]);
    await expect(createModelClient(config, fetchFn).chat([])).rejects.toThrow("HTTP 503");
  });
  test("a reply with no message fails", async () => {
    const { fetchFn } = replay([{ ...chat, fixture: "comments-empty.json" }]);
    await expect(createModelClient(config, fetchFn).chat([])).rejects.toThrow(/no message/);
  });
  test("an unreachable endpoint fails", async () => {
    const { fetchFn } = replay([], { allowMisses: true });
    await expect(createModelClient(config, fetchFn).chat([])).rejects.toThrow(/model call failed/);
  });
  test("a call that outlasts timeoutMs fails as a timeout", async () => {
    const hangs = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as unknown as typeof fetch;
    await expect(createModelClient(config, hangs).chat([])).rejects.toThrow(
      "timed out after 50 ms",
    );
  });
  test("the recorded reply is the one the client parses", () => {
    expect(JSON.parse(fixture("chat-ok.json")).choices[0].message.content).toBe("fine");
  });
});
