import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";

export interface Exchange {
  method: string;
  /** Origin, path and query, for example https://api.github.com/repos/Towheads/commons/pulls. */
  url: string;
  status: number;
  /** The name of a file under tests/bot/fixtures/. */
  fixture?: string;
  /** Or the reply inline, for a case too small to deserve a file. */
  json?: unknown;
}

export interface Call {
  method: string;
  url: string;
  body: string | undefined;
}

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "bot", "fixtures");

export function fixture(name: string): string {
  return readFileSync(join(dir, name), "utf8");
}

export interface ReplayOptions {
  /** The test means a request nobody recorded: it still throws inside the fetch, but the test is not failed for it. */
  allowMisses?: boolean;
  /** Fail the test for each recorded exchange no request used. Off by default: many honest tests record more than they use. */
  failOnUnused?: boolean;
}

const keyOf = (method: string, url: string) => `${method} ${url}`;

/**
 * What is wrong with a finished replay, or undefined. A miss is named by method and URL, an unused
 * exchange the same way, so the failure points at the request or recording to fix.
 */
export function unmet(
  misses: Call[],
  unused: Exchange[],
  options: ReplayOptions = {},
): string | undefined {
  const lines: string[] = [];
  if (options.allowMisses !== true) {
    for (const m of misses) lines.push(`no recorded exchange for ${m.method} ${m.url}`);
  }
  if (options.failOnUnused === true) {
    for (const e of unused) lines.push(`recorded exchange never used: ${e.method} ${e.url}`);
  }
  return lines.length === 0 ? undefined : lines.join("\n");
}

/**
 * A fetch that answers from recorded exchanges and throws on any call they do not cover: no network.
 *
 * Exchanges for one method and URL are served in the order recorded, and the last one again once
 * they run out, so one recorded exchange answers every repeat. A request nobody recorded throws an
 * ordinary Error inside the fetch and is also remembered: when the running test ends, it fails
 * naming each such request, whoever caught the throw. Call it inside a test.
 */
export function replay(exchanges: Exchange[], options: ReplayOptions = {}) {
  const calls: Call[] = [];
  const misses: Call[] = [];
  const queues = new Map<string, Exchange[]>();
  for (const e of exchanges) {
    const key = keyOf(e.method, e.url);
    queues.set(key, [...(queues.get(key) ?? []), e]);
  }
  const served = new Map<string, number>();
  const used = new Set<Exchange>();
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    const full = `${url.origin}${url.pathname}${url.search}`;
    calls.push({ method, url: full, body });
    const key = keyOf(method, full);
    const queue = queues.get(key);
    if (queue === undefined) {
      misses.push({ method, url: full, body });
      throw new Error(`no recorded exchange for ${method} ${url}`);
    }
    const n = served.get(key) ?? 0;
    served.set(key, n + 1);
    const hit = queue[Math.min(n, queue.length - 1)] as Exchange;
    used.add(hit);
    if (hit.status === 204) return new Response(null, { status: 204 });
    const reply = hit.json !== undefined ? JSON.stringify(hit.json) : fixture(hit.fixture ?? "");
    return new Response(reply, { status: hit.status });
  }) as typeof fetch;
  onTestFinished(() => {
    const problem = unmet(
      misses,
      exchanges.filter((e) => !used.has(e)),
      options,
    );
    if (problem !== undefined) throw new Error(problem);
  });
  return { fetchFn, calls, misses };
}
