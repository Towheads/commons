import type { PullFile, PullSummary, RepoReader } from "./types.ts";

export interface Github extends RepoReader {
  listOpenPulls(): Promise<PullSummary[]>;
  listFiles(pr: number): Promise<PullFile[]>;
  hasComment(pr: number, marker: string): Promise<boolean>;
  comment(pr: number, body: string): Promise<void>;
  squashMerge(pr: number, head: string): Promise<void>;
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
      throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${detail}`);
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
      return (await paged("/pulls?state=open")).map((p) => ({
        number: Number(p["number"]),
        head: text(rec(p["head"]), "sha"),
        title: text(p, "title"),
        author: text(rec(p["user"]), "login"),
      }));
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
  };
}
