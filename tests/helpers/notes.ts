import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Note } from "../../src/notes/note.ts";
import type { NoteDeps } from "../../src/notes/notify.ts";
import { LOG_FILE } from "../../src/notes/settings.ts";
import type { Transport } from "../../src/notes/transport.ts";
import { makeRepo } from "./repo.ts";

/** A transport double: the requests it was given, and what it answers (`false` is a refusal). */
export function fakeTransport(answer: boolean | "throws" | "hangs" = true) {
  const calls: { url: string; body: string }[] = [];
  const transport: Transport = (url, body) => {
    calls.push({ url, body });
    if (answer === "throws") return Promise.reject(new Error("no route"));
    if (answer === "hangs") return new Promise<boolean>(() => {});
    return Promise.resolve(answer);
  };
  return { transport, calls, bodies: () => calls.map((c) => JSON.parse(c.body) as Note) };
}

/** A spawner double: the notes it was handed, each of which a real run gives to a detached process. */
export function fakeSpawner() {
  const spawned: Note[] = [];
  return { spawn: (_clone: string, note: Note) => void spawned.push(note), spawned };
}

const FIXED_NOW = new Date("2026-12-04T23:59:59Z");

/** The usage note's seams, with the clock and environment fixed. */
export function deps(extra: NoteDeps = {}): NoteDeps {
  return { now: () => FIXED_NOW, env: {}, isTTY: false, ...extra };
}

/** An empty directory to stand for a clone, for tests that need no Git. */
export const plainClone = (): string => makeRepo({ "a.md": "a\n" });

/** The lines of the clone's local note log, parsed; none when no log exists. */
export function logOf(clone: string): { note: Note; delivered: boolean }[] {
  const file = join(clone, LOG_FILE);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l));
}
