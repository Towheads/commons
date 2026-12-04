import { spawnSync } from "node:child_process";

/** Runs git in `cwd` with these arguments, with no shell; `error` says why when git failed. */
export type Git = (
  cwd: string,
  args: string[],
) => { status: number | null; out: string; error: string };

const GIT_TIMEOUT_MS = 60_000;

/** The real git. It never prompts for credentials, and gives up after a minute. */
export const runGit: Git = (cwd, args) => {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: GIT_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return {
    status: r.status,
    out: (r.stdout ?? "").trim(),
    error: r.error ? String(r.error) : (r.stderr ?? "").trim(),
  };
};

/** The remote-tracking ref the check fetches and a pull moves the clone to. */
export const UPSTREAM = "refs/remotes/origin/main";
