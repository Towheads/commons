export class GithubError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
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
