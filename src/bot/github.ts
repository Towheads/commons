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

  return {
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
  };
}
