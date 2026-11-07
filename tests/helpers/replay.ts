import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface Exchange {
  method: string;
  /** Origin, path and query, for example https://api.github.com/repos/Towheads/commons/pulls. */
  url: string;
  status: number;
  /** The name of a file under tests/bot/fixtures/. */
  fixture: string;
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

/** A fetch that answers from recorded exchanges and throws on any call they do not cover: no network. */
export function replay(exchanges: Exchange[]) {
  const calls: Call[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ method, url: `${url.origin}${url.pathname}${url.search}`, body });
    const full = `${url.origin}${url.pathname}${url.search}`;
    const hit = exchanges.find((e) => e.method === method && e.url === full);
    if (hit === undefined) throw new Error(`no recorded exchange for ${method} ${url}`);
    return new Response(fixture(hit.fixture), { status: hit.status });
  }) as typeof fetch;
  return { fetchFn, calls };
}
