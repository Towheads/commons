import { GithubError, type Json, missing, rec, text } from "./github-util.ts";

export interface TreeEntry {
  path: string;
  type: string;
  sha: string;
}

/** The reads and writes the derive step makes on main and on its own branches. */
export interface BoardGithub {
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
  /** Opens a pull request from `branch` to main; 0 when the branch already has one open. */
  openBranchPull(branch: string, title: string, body: string): Promise<number>;
}

/** What the board calls share with the rest of the client: the request and paging helpers. */
export interface Io {
  request(method: string, path: string, body?: unknown): Promise<unknown>;
  paged(path: string): Promise<Json[]>;
  fetchFn: typeof fetch;
  token: string;
}

export function boardApi({ request, paged, fetchFn, token }: Io): BoardGithub {
  const cache = new Map<string, string>();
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
    async openBranchPull(branch, title, body) {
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
  };
}
