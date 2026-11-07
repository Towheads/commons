import type { PullSummary } from "./types.ts";

/** Reading GitHub's JSON replies strictly: a missing or mistyped field throws. */
export type Json = Record<string, unknown>;

export function rec(v: unknown): Json {
  if (typeof v !== "object" || v === null) throw new Error("GitHub reply: expected an object");
  return v as Json;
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

export function text(o: Json, key: string): string {
  const v = o[key];
  if (typeof v !== "string") throw new Error(`GitHub reply: ${key} is not a string`);
  return v;
}

/** A login that may be null in GitHub's reply (a deleted account). */
export function login(v: unknown): string {
  return typeof v === "object" && v !== null && typeof (v as Json)["login"] === "string"
    ? ((v as Json)["login"] as string)
    : "";
}
