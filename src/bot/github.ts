import type { IssueComment, PullFile, PullInfo, PullSummary, RepoReader } from "./types.ts";

export interface Github extends RepoReader {
  listOpenPulls(): Promise<PullSummary[]>;
  listFiles(pr: number): Promise<PullFile[]>;
  hasComment(pr: number, marker: string): Promise<boolean>;
  comment(pr: number, body: string): Promise<void>;
  squashMerge(pr: number, head: string): Promise<void>;
  /** Comments on issues and pull requests updated at or after `since` (UTC ISO 8601). */
  listCommentsSince(since: string): Promise<IssueComment[]>;
  getPull(pr: number): Promise<PullInfo>;
  branchHead(branch: string): Promise<string>;
  createBranch(name: string, sha: string): Promise<void>;
  deleteBranch(name: string): Promise<void>;
  /** Deletes one file on a branch as one commit. */
  deleteFile(path: string, branch: string, message: string): Promise<void>;
  openPull(args: { title: string; head: string; base: string; body: string }): Promise<PullSummary>;
  closePull(pr: number): Promise<void>;
}

type Json = Record<string, unknown>;

function rec(v: unknown): Json {
  if (typeof v !== "object" || v === null) throw new Error("GitHub reply: expected an object");
  return v as Json;
}

function pullSummary(p: Json): PullSummary {
  return {
    number: Number(p["number"]),
    head: text(rec(p["head"]), "sha"),
    title: text(p, "title"),
    author: text(rec(p["user"]), "login"),
  };
}

function text(o: Json, key: string): string {
  const v = o[key];
  if (typeof v !== "string") throw new Error(`GitHub reply: ${key} is not a string`);
  return v;
}

const PAGE = 100;

class HttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const contentsPath = (path: string) =>
  `/contents/${path.split("/").map(encodeURIComponent).join("/")}`;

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
      throw new HttpError(`GitHub ${method} ${path}: HTTP ${res.status} ${detail}`, res.status);
    }
    return res.status === 204 ? undefined : res.json();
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

  const blobs = new Map<string, string>();

  return {
    async blob(sha) {
      const known = blobs.get(sha);
      if (known !== undefined) return known;
      const got = rec(await request("GET", `/git/blobs/${encodeURIComponent(sha)}`));
      if (text(got, "encoding") !== "base64") throw new Error("GitHub reply: blob is not base64");
      const content = Buffer.from(text(got, "content"), "base64").toString("utf8");
      blobs.set(sha, content);
      return content;
    },
    async mainBoard() {
      const got = rec(await request("GET", "/git/trees/main?recursive=1"));
      if (got["truncated"] !== false) throw new Error("GitHub reply: main's tree is truncated");
      if (!Array.isArray(got["tree"])) throw new Error("GitHub reply: tree is not a list");
      return got["tree"]
        .map(rec)
        .filter((e) => e["type"] === "blob" && text(e, "path").startsWith("board/"))
        .map((e) => ({ path: text(e, "path"), sha: text(e, "sha") }));
    },
    async listOpenPulls() {
      return (await paged("/pulls?state=open")).map(pullSummary);
    },
    async listFiles(pr) {
      return (await paged(`/pulls/${pr}/files`)).map((f) => {
        const file = { path: text(f, "filename"), status: text(f, "status"), sha: text(f, "sha") };
        return typeof f["previous_filename"] === "string"
          ? { ...file, previous: f["previous_filename"] }
          : file;
      });
    },
    async hasComment(pr, marker) {
      const comments = await paged(`/issues/${pr}/comments`);
      return comments.some((c) => typeof c["body"] === "string" && c["body"].includes(marker));
    },
    async comment(pr, body) {
      await request("POST", `/issues/${pr}/comments`, { body });
    },
    async listDir(path) {
      let got: unknown;
      try {
        got = await request("GET", contentsPath(path));
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return [];
        throw e;
      }
      if (!Array.isArray(got)) throw new Error(`GitHub reply for ${path}: expected a list`);
      return got.map((entry) => text(rec(entry), "name"));
    },
    async readFile(path, ref) {
      const query = ref === undefined ? "" : `?ref=${encodeURIComponent(ref)}`;
      const file = rec(await request("GET", `${contentsPath(path)}${query}`));
      if (file["encoding"] !== "base64")
        throw new Error(`GitHub reply for ${path}: expected a base64 file`);
      return Buffer.from(text(file, "content"), "base64").toString("utf8");
    },
    async squashMerge(pr, head) {
      await request("PUT", `/pulls/${pr}/merge`, { merge_method: "squash", sha: head });
    },
    async listCommentsSince(since) {
      return (await paged(`/issues/comments?since=${since}`)).map((c) => ({
        id: Number(c["id"]),
        pr: Number(text(c, "issue_url").split("/").at(-1)),
        author: text(rec(c["user"]), "login"),
        body: text(c, "body"),
        updated: text(c, "updated_at"),
      }));
    },
    async getPull(pr) {
      const p = rec(await request("GET", `/pulls/${pr}`));
      return {
        number: pr,
        author: text(rec(p["user"]), "login"),
        merged: p["merged"] === true,
        base: text(rec(p["base"]), "ref"),
      };
    },
    async branchHead(branch) {
      const ref = rec(await request("GET", `/git/ref/heads/${branch}`));
      return text(rec(ref["object"]), "sha");
    },
    async createBranch(name, sha) {
      await request("POST", "/git/refs", { ref: `refs/heads/${name}`, sha });
    },
    async deleteBranch(name) {
      await request("DELETE", `/git/refs/heads/${name}`);
    },
    async deleteFile(path, branch, message) {
      const file = rec(await request("GET", `/contents/${path}?ref=${branch}`));
      await request("DELETE", `/contents/${path}`, { message, sha: text(file, "sha"), branch });
    },
    async openPull(args) {
      return pullSummary(rec(await request("POST", "/pulls", args)));
    },
    async closePull(pr) {
      await request("PATCH", `/pulls/${pr}`, { state: "closed" });
    },
  };
}
