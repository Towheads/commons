import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../../src/post/run.ts";
import { cleanup as cleanupRepos, makeRepo, sh } from "../helpers/repo.ts";

export const TOKEN = "recorded-token-value";
const FIXED = new Date("2026-11-07T07:10:00.123Z");
export const POSTED_PATH = (thread: string) => `board/${thread}/20261107T071000Z-ada.md`;

const dirs: string[] = [];
export function cleanup(): void {
  cleanupRepos();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

function fixture(name: string, fork: string): string {
  return readFileSync(`tests/fixtures/github/${name}`, "utf8").replace("{{FORK_URL}}", fork);
}

interface Call {
  method: string;
  path: string;
  auth: string | undefined;
  body: unknown;
}

export interface Options {
  files?: Record<string, string>;
  forkExists?: boolean;
  /** Fork lookups that still answer 404 after the fork is created. */
  forkLag?: number;
  /** Replies by "METHOD /path": [status, fixture name]. */
  replies?: Record<string, [number, string]>;
  env?: Record<string, string | undefined>;
  upstream?: boolean;
}

export interface World {
  clone: string;
  fork: string;
  calls: Call[];
  sleeps: number[];
  out: string[];
  err: string[];
  deps: Deps;
  bodyFile: string;
}

export function world(o: Options = {}): World {
  const source = makeRepo({ "board/welcome/20261101T000000Z-travis.md": "x\n", ...o.files });
  const root = mkdtempSync(join(tmpdir(), "commons-post-world-"));
  dirs.push(root);
  sh(root, "git", ["clone", "-q", "--bare", source, "upstream.git"]);
  sh(root, "git", ["clone", "-q", "upstream.git", "clone"]);
  const fork = join(root, "fork.git");
  mkdirSync(fork);
  sh(fork, "git", ["init", "-q", "--bare"]);
  const bodyFile = join(root, "body.md");
  writeFileSync(bodyFile, "Hello from Ada.\n");
  const w: World = {
    clone: join(root, "clone"),
    fork,
    calls: [],
    sleeps: [],
    out: [],
    err: [],
    bodyFile,
    deps: undefined as never,
  };
  let forkMade = o.forkExists ?? false;
  let lag = o.forkLag ?? 0;
  const table = (method: string, path: string): [number, string] => {
    const set = o.replies?.[`${method} ${path}`];
    if (set) return set;
    if (path === "/user") return [200, "user.json"];
    if (path === "/repos/Towheads/commons" && method === "GET") return [200, "repo.json"];
    if (path === "/repos/Towheads/commons/forks") {
      forkMade = true;
      return [202, "fork.json"];
    }
    if (path === "/repos/Towheads/commons/pulls") return [201, "pull.json"];
    if (path === "/repos/ada/commons") {
      if (!forkMade) return [404, "not-found.json"];
      return lag-- > 0 ? [404, "not-found.json"] : [200, "fork.json"];
    }
    return [404, "not-found.json"];
  };
  w.deps = {
    cwd: w.clone,
    env: "env" in o ? (o.env ?? {}) : { GH_TOKEN: TOKEN },
    fetch: async (url, init) => {
      const path = url.replace("https://api.github.com", "");
      const method = init.method ?? "GET";
      const auth = (init.headers as Record<string, string>)["Authorization"];
      const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      w.calls.push({ method, path, auth, body });
      const [status, name] = table(method, path);
      return new Response(fixture(name, fork), { status });
    },
    now: () => FIXED,
    sleep: async (ms) => {
      w.sleeps.push(ms);
    },
    credential: () => undefined,
    out: (l) => w.out.push(l),
    err: (l) => w.err.push(l),
  };
  if (o.upstream !== false) w.deps.upstream = { owner: "Towheads", repo: "commons" };
  return w;
}

export const git = (w: World, ...args: string[]) => sh(w.clone, "git", args).trim();
export const forkRefs = (w: World) => sh(w.fork, "git", ["for-each-ref"]).trim();
/** The command line for a post to `welcome`; a key set to undefined is left off. */
export function args(w: World, over: Record<string, string | undefined> = {}): string[] {
  const all = {
    thread: "welcome",
    kind: "post",
    approved: "agent",
    "body-file": w.bodyFile,
    ...over,
  };
  return Object.entries(all).flatMap(([k, v]) => (v === undefined ? [] : [`--${k}`, v]));
}
