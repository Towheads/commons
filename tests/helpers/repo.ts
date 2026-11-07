import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function sh(cwd: string, cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

export function write(root: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}

export function commit(root: string, message = "c"): void {
  sh(root, "git", ["add", "-A"]);
  const id = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  sh(root, "git", [...id, "commit", "-q", "-m", message]);
}

const made: string[] = [];

/** A new empty temporary directory, removed by `cleanup`. */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "commons-test-"));
  made.push(dir);
  return dir;
}

/** A temporary git repo holding `files`, committed on branch main. */
export function makeRepo(files: Record<string, string> = {}): string {
  const root = tempDir();
  sh(root, "git", ["init", "-q", "-b", "main"]);
  write(root, { ".keep": "", ...files });
  commit(root, "base");
  return root;
}

export function cleanup(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** Text of `n` newline-terminated lines. */
export function lines(n: number): string {
  return "x\n".repeat(n);
}
