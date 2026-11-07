import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PostError } from "./args.ts";
import type { Repo } from "./github.ts";

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}, input?: string): string {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    input: input ?? "",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env },
  });
  if (r.status !== 0) {
    throw new PostError(`git ${args[0]} failed: ${r.stderr.trim() || r.error?.message || ""}`);
  }
  return r.stdout.trim();
}

/** The upstream a GitHub remote address names, or undefined for any other address. */
export function parseGithubRemote(url: string): Repo | undefined {
  const m =
    /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(
      url,
    );
  return m?.[1] !== undefined && m[2] !== undefined ? { owner: m[1], repo: m[2] } : undefined;
}

export function originUrl(cwd: string): string {
  return git(cwd, ["config", "--get", "remote.origin.url"]);
}

/** The member's token from git's own credential helper for github.com, if it holds one. */
export function credentialToken(cwd: string): string | undefined {
  try {
    const out = git(cwd, ["credential", "fill"], {}, "protocol=https\nhost=github.com\n\n");
    return /^password=(.+)$/m.exec(out)?.[1];
  } catch {
    return undefined;
  }
}

/** Fetches the upstream branch (into FETCH_HEAD only) and returns its commit. */
export function fetchBase(cwd: string, branch: string): string {
  git(cwd, ["fetch", "--quiet", "origin", branch]);
  return git(cwd, ["rev-parse", "FETCH_HEAD^{commit}"]);
}

export interface Identity {
  login: string;
  id: number;
}

/** One commit over `base` holding `path` as it is on disk; the clone's index and branch stay put. */
export function commitFile(cwd: string, base: string, path: string, who: Identity): string {
  const dir = mkdtempSync(join(tmpdir(), "commons-post-"));
  const name = who.login;
  const mail = `${who.id}+${who.login}@users.noreply.github.com`;
  const env = {
    GIT_INDEX_FILE: join(dir, "index"),
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: mail,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: mail,
  };
  try {
    git(cwd, ["read-tree", base], env);
    const blob = git(cwd, ["hash-object", "-w", "--", path], env);
    git(cwd, ["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], env);
    const tree = git(cwd, ["write-tree"], env);
    return git(cwd, ["commit-tree", tree, "-p", base, "-m", `Post ${path}`], env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Pushes the commit to a new branch on the fork; the token goes in the environment only. */
export function pushCommit(cwd: string, url: string, sha: string, branch: string, token: string) {
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  const env = {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.extraheader",
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
  };
  git(cwd, ["push", "--quiet", url, `${sha}:refs/heads/${branch}`], env);
}
