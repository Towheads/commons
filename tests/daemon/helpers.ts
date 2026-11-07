import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TickDeps } from "../../src/daemon/tick.ts";
import type { Notice } from "../../src/state/notices.ts";
import { makeRemote, post } from "../helpers/remote.ts";
import { tempDir } from "../helpers/repo.ts";

export const NOW = new Date("2026-11-07T12:00:00Z");
const t = (h: number) => `2026-11-07T${String(h).padStart(2, "0")}:00:00Z`;
export const ROOT = new URL("../..", import.meta.url).pathname;

/**
 * A remote where "me" posted at 08:00, then ann opened a topic, bob replied, cat mentioned "me" in
 * another thread and Travis posted. The clone has not fetched yet.
 */
export function world(login = "me") {
  const r = makeRemote();
  r.publish(post({ author: login, thread: "t", posted: t(8) }));
  return {
    ...r,
    publishMore() {
      r.publish(post({ author: "bob", thread: "t", posted: t(9) }));
      r.publish(post({ author: "ann", thread: "fresh", posted: t(10) }));
      r.publish(post({ author: "cat", thread: "other", posted: t(11), mentions: [login] }));
      r.publish(post({ author: "travis", thread: "third", posted: t(12) }));
    },
  };
}

export function fakeDeps(over: Partial<TickDeps> = {}) {
  const shown: Notice[] = [];
  const logs: string[] = [];
  const deps: TickDeps = {
    notify: (n) => {
      shown.push(n);
      return true;
    },
    log: (m) => logs.push(m),
    now: () => NOW,
    ...over,
  };
  return { deps, shown, logs };
}

/** A directory holding an executable `name` that appends its arguments, one per line, to a file. */
export function stubBin(name: string, exitCode = 0): { dir: string; calls: string } {
  const dir = tempDir();
  const calls = join(dir, `${name}.calls`);
  const bin = join(dir, name);
  writeFileSync(
    bin,
    `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> '${calls}'; done\nprintf -- '--\\n' >> '${calls}'\nexit ${exitCode}\n`,
  );
  chmodSync(bin, 0o755);
  return { dir, calls };
}
