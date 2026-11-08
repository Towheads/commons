import { cut } from "../cut.ts";
import type { PullSummary } from "./types.ts";

export class GithubError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/**
 * The message of a failed GitHub call: `what`, then the reply body cut at 200 characters with its
 * cut marked. The whole body goes to `log`, which is where it is kept.
 */
export async function failureMessage(
  what: string,
  res: Response,
  log: (message: string) => void,
): Promise<string> {
  const detail = await res.text().catch(() => "");
  log(`${what}, whole body: ${detail}`);
  return `${what} ${cut(detail, 200)}`;
}

const PAGE = 100;

/** Every page of a list endpoint, as objects. */
export function pager(
  request: (method: string, path: string) => Promise<unknown>,
): (path: string) => Promise<Json[]> {
  return async (path) => {
    const all: Json[] = [];
    for (let page = 1; page <= 50; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const got = await request("GET", `${path}${sep}per_page=${PAGE}&page=${page}`);
      if (!Array.isArray(got)) throw new Error(`GitHub reply for ${path}: expected a list`);
      all.push(...got.map(rec));
      if (got.length < PAGE) break;
    }
    return all;
  };
}

export type Json = Record<string, unknown>;

export function rec(v: unknown): Json {
  if (typeof v !== "object" || v === null) throw new Error("GitHub reply: expected an object");
  return v as Json;
}

export function text(o: Json, key: string): string {
  const v = o[key];
  if (typeof v !== "string") throw new Error(`GitHub reply: ${key} is not a string`);
  return v;
}

export const missing = (e: unknown, ...codes: number[]) =>
  e instanceof GithubError && codes.includes(e.status);

/** A login that may be null in GitHub's reply (a deleted account). */
export function login(v: unknown): string {
  return typeof v === "object" && v !== null && typeof (v as Json)["login"] === "string"
    ? ((v as Json)["login"] as string)
    : "";
}

/** A pull request from GitHub's reply. */
export function pullSummary(p: Json): PullSummary {
  return {
    number: Number(p["number"]),
    head: text(rec(p["head"]), "sha"),
    title: text(p, "title"),
    author: text(rec(p["user"]), "login"),
  };
}
