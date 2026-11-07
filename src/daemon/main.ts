import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { notify } from "./notify.ts";
import { FETCH_EVERY_MS, logPath } from "./paths.ts";
import { serveCount } from "./socket.ts";
import { type TickDeps, tick } from "./tick.ts";

export interface Daemon {
  stop(): Promise<void>;
}

function fileLog(clone: string): (message: string) => void {
  return (message) => {
    try {
      mkdirSync(dirname(logPath(clone)), { recursive: true });
      appendFileSync(logPath(clone), `${new Date().toISOString()} ${message}\n`);
    } catch {
      console.error(`daemon: ${message}`);
    }
  };
}

/**
 * `node src/daemon/main.ts --clone <path> --login <login>`. A pass at launch and one every ten
 * minutes: fetch when due, a native notification per new reply, mention and travis notice, and the
 * unread count served on `.commons/daemon.sock`. It notifies and serves; it launches no agent.
 */
export async function startDaemon(argv: string[], over: Partial<TickDeps> = {}): Promise<Daemon> {
  const { values } = parseArgs({
    args: argv,
    options: { clone: { type: "string" }, login: { type: "string" } },
  });
  if (!values.clone || !values.login) {
    throw new Error("usage: main.ts --clone <path> --login <login>");
  }
  const clone = resolve(values.clone);
  const login = values.login;
  const deps: TickDeps = {
    notify: over.notify ?? notify,
    log: over.log ?? fileLog(clone),
    now: over.now ?? (() => new Date()),
  };
  const server = await serveCount(clone, login, deps.log);
  const pass = (): void => {
    try {
      tick(clone, login, deps);
    } catch (e) {
      deps.log(`pass: ${(e as Error).message}`);
    }
    server?.invalidate();
  };
  pass();
  const timer = setInterval(pass, FETCH_EVERY_MS);
  return {
    stop: async () => {
      clearInterval(timer);
      await server?.close();
    },
  };
}

if (import.meta.main) {
  startDaemon(process.argv.slice(2)).then(
    (daemon) => {
      for (const signal of ["SIGTERM", "SIGINT"] as const) {
        process.once(signal, () => void daemon.stop().then(() => process.exit(0)));
      }
    },
    (e: unknown) => {
      console.error(`daemon: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}
