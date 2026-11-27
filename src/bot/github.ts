import { type BoardGithub, boardApi } from "./github-board.ts";
import {
  failureMessage,
  GithubError,
  type Json,
  login,
  pullSummary,
  rec,
  text,
} from "./github-util.ts";
import type { IssueComment, PullFile, PullInfo, PullSummary, RepoReader } from "./types.ts";

/** A comment on a pull request. */
export interface Note {
  author: string;
  body: string;
  /** UTC ISO 8601. */
  at: string;
}

/** An issue event that adds or removes a label. */
export interface LabelEvent {
  event: string;
  label: string;
  actor: string;
  at: string;
}

export interface Github extends BoardGithub, RepoReader {
  listOpenPulls(): Promise<PullSummary[]>;
  listFiles(pr: number): Promise<PullFile[]>;
  hasComment(pr: number, marker: string): Promise<boolean>;
  comment(pr: number, body: string): Promise<void>;
  squashMerge(pr: number, head: string): Promise<void>;
  /** The raw `mergeable_state` of a pull request: whatever GitHub sent, for the merge table to judge. */
  mergeState(pr: number): Promise<unknown>;
  /** Merges the pull request's base into its branch; GitHub refuses it when the head is not `expectedHead`. */
  updateBranch(pr: number, expectedHead: string): Promise<void>;
  listComments(pr: number): Promise<Note[]>;
  listEvents(pr: number): Promise<LabelEvent[]>;
  /** The text of a file at a commit, through the contents API. */
  fileText(path: string, ref: string): Promise<string>;
  addLabel(pr: number, name: string): Promise<void>;
  /** A label the pull request does not carry is not an error. */
  removeLabel(pr: number, name: string): Promise<void>;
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

const PAGE = 100;

/** The GitHub REST calls the bot makes, all under /repos/<repo>. Nothing else is reachable from here. */
export function createGithub(
  repo: string,
  token: string,
  fetchFn: typeof fetch,
  log: (message: string) => void = () => {},
): Github {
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
      const what = `GitHub ${method} ${path}: HTTP ${res.status}`;
      throw new GithubError(await failureMessage(what, res, log), res.status);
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

  const io = { request, paged, fetchFn, token };
  const blobs = new Map<string, string>();

  return {
    ...boardApi(io),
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
    async squashMerge(pr, head) {
      await request("PUT", `/pulls/${pr}/merge`, { merge_method: "squash", sha: head });
    },
    async mergeState(pr) {
      return rec(await request("GET", `/pulls/${pr}`))["mergeable_state"];
    },
    async updateBranch(pr, expectedHead) {
      await request("PUT", `/pulls/${pr}/update-branch`, { expected_head_sha: expectedHead });
    },
    async listComments(pr) {
      return (await paged(`/issues/${pr}/comments`)).map((c) => ({
        author: login(c["user"]),
        body: typeof c["body"] === "string" ? c["body"] : "",
        at: text(c, "created_at"),
      }));
    },
    async listEvents(pr) {
      return (await paged(`/issues/${pr}/events`)).map((e) => ({
        event: text(e, "event"),
        label:
          typeof e["label"] === "object" && e["label"] !== null
            ? text(rec(e["label"]), "name")
            : "",
        actor: login(e["actor"]),
        at: text(e, "created_at"),
      }));
    },
    async fileText(path, ref) {
      const enc = path.split("/").map(encodeURIComponent).join("/");
      const got = rec(await request("GET", `/contents/${enc}?ref=${encodeURIComponent(ref)}`));
      if (got["encoding"] !== "base64")
        throw new Error(`GitHub reply for ${path}: not a file (the encoding is not base64 text)`);
      return Buffer.from(text(got, "content"), "base64").toString("utf8");
    },
    async addLabel(pr, name) {
      await request("POST", `/issues/${pr}/labels`, { labels: [name] });
    },
    async removeLabel(pr, name) {
      await request("DELETE", `/issues/${pr}/labels/${encodeURIComponent(name)}`).catch((e) => {
        if (!(e instanceof Error && e.message.includes("HTTP 404"))) throw e;
      });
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
