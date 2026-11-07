import type { ChatMessage, ModelClient, ModelConfig } from "./types.ts";

/** An OpenAI-compatible chat client (LM Studio's shape). Any failure or timeout throws. */
export function createModelClient(config: ModelConfig, fetchFn: typeof fetch): ModelClient {
  const url = `${config.baseUrl.replace(/\/+$/, "")}/v1/chat/completions`;
  return {
    name: config.name,
    async chat(messages: ChatMessage[]): Promise<string> {
      let res: Response;
      try {
        res = await fetchFn(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: config.name, messages, stream: false }),
          signal: AbortSignal.timeout(config.timeoutMs),
        });
      } catch (e) {
        const timedOut = e instanceof Error && e.name === "TimeoutError";
        throw new Error(
          timedOut
            ? `model call timed out after ${config.timeoutMs} ms`
            : `model call failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      if (!res.ok) throw new Error(`model call failed: HTTP ${res.status}`);
      const body = (await res.json().catch(() => undefined)) as
        | { choices?: { message?: { content?: unknown } }[] }
        | undefined;
      const content = body?.choices?.[0]?.message?.content;
      if (typeof content !== "string")
        throw new Error("model call failed: no message in the reply");
      return content;
    },
  };
}
