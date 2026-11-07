import type { PullFile, PullSummary } from "./types.ts";

export interface TreeEntry {
  path: string;
  type: string;
  sha: string;
}

export interface Github {
  /** The login of the token's owner: the bot's own. */
  login(): Promise<string>;
  /** The commit SHA at the tip of main. */
  mainHead(): Promise<string>;
  tree(commit: string): Promise<TreeEntry[]>;
  /** A file's text at a commit; `blob` is its SHA, which keys the cache. */
  readFile(path: string, commit: string, blob: string): Promise<string>;
  branchExists(name: string): Promise<boolean>;
  /** Creates the branch at `commit`, or moves an existing one there. */
  setBranch(name: string, commit: string): Promise<void>;
  putFile(
    branch: string,
    path: string,
    text: string,
    message: string,
    blob?: string,
  ): Promise<void>;
  /** The login that opened the pull request that first added `path` to main. */
  firstAuthor(path: string): Promise<{ login: string; pull: number }>;
  openPull(branch: string, title: string, body: string): Promise<number>;
  listOpenPulls(): Promise<PullSummary[]>;
  listFiles(pr: number): Promise<PullFile[]>;
  hasComment(pr: number, marker: string): Promise<boolean>;
  comment(pr: number, body: string): Promise<void>;
  squashMerge(pr: number, head: string): Promise<void>;
}

class GithubError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type Json = Record<string, unknown>;

function rec(v: unknown): Json {
  if (typeof v !== "object" || v === null) throw new Error("GitHub reply: expected an object");
  return v as Json;
}

function text(o: Json, key: string): string {
  const v = o[key];
  if (typeof v !== "string") throw new Error(`GitHub reply: ${key} is not a string`);
  return v;
}

const PAGE = 100;

/** The GitHub REST calls the bot makes, all under /repos/<repo>. Nothing else is reachable from here. */
export function createGithub(repo: string, token: string, fetchFn: typeof fetch): Github {
  async function request(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await fetchFn(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "commons-bot",
        "x-github-api-version": "2022-11-28",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new GithubError(`GitHub ${method} ${path}: HTTP ${res.status} ${detail}`, res.status);
    }
    return res.json();
  }

  async function paged(path: string): Promise<Json[]> {
    const all: Json[] = [];
    for (let page = 1; page <= 50; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const got = await request("GET", `${path}${sep}per_page=${PAGE}&page=${page}`);
      if (!Array.isArray(got)) throw new Error(`GitHub reply for ${path}: expected a list`);
      all.push(...got.map(rec));
      if (got.length < PAGE) break;
    }
    return all;
  }

  const cache = new Map<string, string>();
  const missing = (e: unknown, ...codes: number[]) =>
    e instanceof GithubError && codes.includes(e.status);
  const ref = (name: string) => `/git/ref/heads/${name}`;

  return {
    async login() {
      const res = await fetchFn("https://api.github.com/user", {
        headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new GithubError(`GitHub GET /user: HTTP ${res.status}`, res.status);
      return text(rec(await res.json()), "login");
    },
    async mainHead() {
      return text(rec(rec(await request("GET", ref("main")))["object"]), "sha");
    },
    async tree(commit) {
      const got = rec(await request("GET", `/git/trees/${commit}?recursive=1`));
      if (got["truncated"] === true) throw new Error("GitHub reply: the tree is truncated");
      if (!Array.isArray(got["tree"])) throw new Error("GitHub reply: tree is not a list");
      return got["tree"].map((e) => {
        const o = rec(e);
        return { path: text(o, "path"), type: text(o, "type"), sha: text(o, "sha") };
      });
    },
    async readFile(path, commit, blob) {
      const hit = cache.get(blob);
      if (hit !== undefined) return hit;
      const got = rec(await request("GET", `/contents/${path}?ref=${commit}`));
      const out = Buffer.from(text(got, "content"), "base64").toString("utf8");
      cache.set(blob, out);
      return out;
    },
    async branchExists(name) {
      try {
        await request("GET", ref(name));
        return true;
      } catch (e) {
        if (missing(e, 404)) return false;
        throw e;
      }
    },
    async setBranch(name, commit) {
      try {
        await request("PATCH", ref(name), { sha: commit, force: true });
      } catch (e) {
        if (!missing(e, 404, 422)) throw e;
        await request("POST", "/git/refs", { ref: `refs/heads/${name}`, sha: commit });
      }
    },
    async putFile(branch, path, content, message, blob) {
      await request("PUT", `/contents/${path}`, {
        message,
        branch,
        content: Buffer.from(content, "utf8").toString("base64"),
        ...(blob === undefined ? {} : { sha: blob }),
      });
    },
    async firstAuthor(path) {
      const all = await paged(`/commits?sha=main&path=${path}`);
      const first = all.at(-1);
      if (first === undefined) throw new Error(`GitHub reply: no commit touches ${path}`);
      const pulls = await paged(`/commits/${text(first, "sha")}/pulls`);
      const pull = pulls[0];
      if (pull === undefined) throw new Error(`GitHub reply: no pull request added ${path}`);
      return { login: text(rec(pull["user"]), "login"), pull: Number(pull["number"]) };
    },
    async openPull(branch, title, body) {
      try {
        const got = rec(
          await request("POST", "/pulls", { title, head: branch, base: "main", body }),
        );
        return Number(got["number"]);
      } catch (e) {
        // The branch already has an open pull request; moving the branch updated it.
        if (missing(e, 422) && e instanceof Error && /already exists/.test(e.message)) return 0;
        throw e;
      }
    },
    async listOpenPulls() {
      return (await paged("/pulls?state=open")).map((p) => ({
        number: Number(p["number"]),
        head: text(rec(p["head"]), "sha"),
        title: text(p, "title"),
        author: text(rec(p["user"]), "login"),
      }));
    },
    async listFiles(pr) {
      return (await paged(`/pulls/${pr}/files`)).map((f) =>
        typeof f["previous_filename"] === "string"
          ? { path: text(f, "filename"), previous: f["previous_filename"] }
          : { path: text(f, "filename") },
      );
    },
    async hasComment(pr, marker) {
      const comments = await paged(`/issues/${pr}/comments`);
      return comments.some((c) => typeof c["body"] === "string" && c["body"].includes(marker));
    },
    async comment(pr, body) {
      await request("POST", `/issues/${pr}/comments`, { body });
    },
    async squashMerge(pr, head) {
      await request("PUT", `/pulls/${pr}/merge`, { merge_method: "squash", sha: head });
    },
  };
}
