import { PostError } from "./args.ts";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface Repo {
  owner: string;
  repo: string;
}

export interface Gh {
  fetch: Fetch;
  token: string;
  sleep: (ms: number) => Promise<void>;
}

const API = "https://api.github.com";
const FORK_TRIES = 10;
const FORK_WAIT_MS = 3000;

interface Reply {
  status: number;
  json: Record<string, unknown>;
}

async function call(gh: Gh, method: string, path: string, body?: unknown): Promise<Reply> {
  const init: RequestInit = {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${gh.token}`,
      "User-Agent": "commons-post",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await gh.fetch(`${API}${path}`, init);
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

function fail(what: string, r: Reply): PostError {
  const m = typeof r.json["message"] === "string" ? `: ${r.json["message"]}` : "";
  return new PostError(`GitHub refused ${what} (${r.status})${m}`);
}

/** The token's owner: the login every post is written under. */
export async function whoami(gh: Gh): Promise<{ login: string; id: number }> {
  const r = await call(gh, "GET", "/user");
  if (r.status === 401) throw new PostError("GitHub did not accept the token; set GH_TOKEN");
  const { login, id } = r.json;
  if (r.status !== 200 || typeof login !== "string" || typeof id !== "number") {
    throw fail("the login lookup", r);
  }
  return { login, id };
}

export async function defaultBranch(gh: Gh, up: Repo): Promise<string> {
  const r = await call(gh, "GET", `/repos/${up.owner}/${up.repo}`);
  const b = r.json["default_branch"];
  if (r.status !== 200 || typeof b !== "string")
    throw fail(`the repository ${up.owner}/${up.repo}`, r);
  return b;
}

function isForkOf(r: Reply, up: Repo): string | undefined {
  const parent = r.json["parent"] as { full_name?: string } | undefined;
  const url = r.json["clone_url"];
  const same = parent?.full_name?.toLowerCase() === `${up.owner}/${up.repo}`.toLowerCase();
  return r.json["fork"] === true && same && typeof url === "string" ? url : undefined;
}

/** The push address of the poster's fork; creates the fork when absent and waits for it. */
export async function ensureFork(gh: Gh, up: Repo, login: string): Promise<string> {
  const path = `/repos/${login}/${up.repo}`;
  const first = await call(gh, "GET", path);
  if (first.status === 200) {
    const url = isForkOf(first, up);
    if (url === undefined)
      throw new PostError(`${login}/${up.repo} exists and is not a fork of ${up.owner}/${up.repo}`);
    return url;
  }
  if (first.status !== 404) throw fail("the fork lookup", first);
  const made = await call(gh, "POST", `/repos/${up.owner}/${up.repo}/forks`, {});
  if (made.status !== 202 && made.status !== 200) throw fail("creating the fork", made);
  for (let i = 0; i < FORK_TRIES; i++) {
    await gh.sleep(FORK_WAIT_MS);
    const r = await call(gh, "GET", path);
    const url = r.status === 200 ? isForkOf(r, up) : undefined;
    if (url !== undefined) return url;
  }
  throw new PostError(
    `the fork ${login}/${up.repo} is not ready yet; run the command again shortly`,
  );
}

export interface Pull {
  title: string;
  head: string;
  base: string;
  body: string;
}

/** Opens the pull request on the upstream and returns its address. */
export async function openPull(gh: Gh, up: Repo, pull: Pull): Promise<string> {
  const r = await call(gh, "POST", `/repos/${up.owner}/${up.repo}/pulls`, pull);
  const url = r.json["html_url"];
  if (r.status !== 201 || typeof url !== "string") throw fail("the pull request", r);
  return url;
}
