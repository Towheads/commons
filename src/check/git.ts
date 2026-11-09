import { spawnSync } from "node:child_process";

export interface GitResult {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs git in `root` and returns its status and output; never throws on a non-zero exit. */
export function git(root: string, args: string[]): GitResult {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
}

/** The tracked files (git's index) under the given pathspecs, in git's order. */
export function trackedFiles(root: string, specs: string[]): string[] {
  const r = git(root, ["ls-files", "-z", "--", ...specs]);
  return r.stdout.split("\0").filter((f) => f !== "");
}

/** The tracked files plus the untracked ones git does not ignore, under the given pathspecs. */
export function workingFiles(root: string, specs: string[]): string[] {
  const r = git(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    ...specs,
  ]);
  return [...new Set(r.stdout.split("\0").filter((f) => f !== ""))];
}
