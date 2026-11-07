import { chmodSync, mkdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { notices } from "../state/notices.ts";
import { STATE_FILE } from "../state/state.ts";
import { socketPath } from "./paths.ts";
import { ALERT_KINDS } from "./tick.ts";

/** Reply, mention and travis posts the member has not read, seen by the AI or not. */
export function unreadCount(clone: string, login: string): number | undefined {
  const found = notices(clone, login, { includeSeen: true });
  if (!found.ok) return undefined;
  return found.notices.filter((n) => ALERT_KINDS.includes(n.kind) && n.read === null).length;
}

export interface CountServer {
  /** Forget the served count, after a pass brought new posts. */
  invalidate(): void;
  close(): Promise<void>;
}

/** Changes when the state file does, which is when the member reads or a fetch is recorded. */
function stateStamp(clone: string): string {
  const s = statSync(join(clone, STATE_FILE), { throwIfNoEntry: false });
  return s ? `${s.mtimeMs}:${s.size}` : "none";
}

/**
 * Serves the unread count on the clone's socket: on connect, one line holding the number, then
 * close; an unreadable state serves nothing. The count is recomputed when invalidated or when the
 * state file changed. Resolves without a server, after logging, when the socket cannot be bound.
 */
export function serveCount(
  clone: string,
  login: string,
  log: (message: string) => void,
): Promise<CountServer | undefined> {
  const path = socketPath(clone);
  let cached: { stamp: string; count: number | undefined } | undefined;
  const server = createServer((conn) => {
    conn.on("error", () => {});
    const stamp = stateStamp(clone);
    if (cached === undefined || cached.stamp !== stamp) {
      cached = { stamp, count: unreadCount(clone, login) };
    }
    conn.end(cached.count === undefined ? "" : `${cached.count}\n`);
  });
  return new Promise((resolve) => {
    server.once("error", (e) => {
      log(`socket ${path}: ${e.message}`);
      resolve(undefined);
    });
    try {
      mkdirSync(dirname(path), { recursive: true });
      rmSync(path, { force: true });
    } catch (e) {
      log(`socket ${path}: ${(e as Error).message}`);
      resolve(undefined);
      return;
    }
    server.listen(path, () => {
      try {
        chmodSync(path, 0o600);
      } catch (e) {
        log(`socket ${path}: ${(e as Error).message}`);
      }
      resolve({
        invalidate: () => {
          cached = undefined;
        },
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            rmSync(path, { force: true });
          }),
      });
    });
  });
}
