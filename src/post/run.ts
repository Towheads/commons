import { readFileSync } from "node:fs";
import { validatePost } from "../validate/index.ts";
import { PostError, parsePostArgs } from "./args.ts";
import { compose, findIntroduction, utcSecond, writeNew } from "./compose.ts";
import { defaultBranch, ensureFork, type Fetch, openPull, type Repo, whoami } from "./github.ts";
import { commitFile, fetchBase, originUrl, parseGithubRemote, pushCommit } from "./gitops.ts";

export interface Deps {
  cwd: string;
  env: Record<string, string | undefined>;
  fetch: Fetch;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  /** The upstream, when it is not the GitHub address of the clone's origin. */
  upstream?: Repo;
  /** The token from git's credential helper, tried after the environment. */
  credential: (cwd: string) => string | undefined;
  out: (line: string) => void;
  err: (line: string) => void;
}

function readBody(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    throw new PostError(`cannot read the body file ${file}`, true);
  }
}

function upstreamOf(d: Deps): Repo {
  if (d.upstream !== undefined) return d.upstream;
  const url = originUrl(d.cwd);
  const up = parseGithubRemote(url);
  if (up === undefined) throw new PostError(`origin is '${url}', not a GitHub repository address`);
  return up;
}

async function post(argv: string[], d: Deps): Promise<void> {
  const args = parsePostArgs(argv);
  const body = readBody(args.bodyFile);
  const token = d.env["GH_TOKEN"] || d.env["GITHUB_TOKEN"] || d.credential(d.cwd);
  if (!token) throw new PostError("no GitHub token: set GH_TOKEN, or sign in to github.com in git");
  const gh = { fetch: d.fetch, token, sleep: d.sleep };
  const me = await whoami(gh);
  const draft = compose(args, me.login, utcSecond(d.now()), body);
  if (args.kind === "introduction") {
    const had = findIntroduction(d.cwd, me.login);
    if (had !== undefined) throw new PostError(`${me.login} already has an introduction: ${had}`);
  }
  const remove = writeNew(d.cwd, draft);
  try {
    const checked = validatePost(`${d.cwd}/${draft.path}`);
    if (!checked.ok) {
      const lines = checked.errors.map((e) => `${draft.path}: ${e.field}: ${e.rule}: ${e.message}`);
      throw new PostError(`the post is malformed:\n${lines.join("\n")}`);
    }
    const up = upstreamOf(d);
    const base = await defaultBranch(gh, up);
    const forkUrl = await ensureFork(gh, up, me.login);
    const sha = commitFile(d.cwd, fetchBase(d.cwd, base), draft.path, me);
    const branch = `post/${draft.path.split("/").pop()?.replace(/\.md$/, "")}`;
    pushCommit(d.cwd, forkUrl, sha, branch, token);
    const url = await openPull(gh, up, {
      title: `${args.kind} in ${args.thread}`,
      head: `${me.login}:${branch}`,
      base,
      body: `approved: ${args.approved}\n\nOpened by \`npm run post\`.`,
    });
    d.out(url);
  } finally {
    remove();
  }
}

/** Exit 0 when the pull request opened, 2 for a mistake in the command, 1 for any other refusal. */
export async function run(argv: string[], d: Deps): Promise<number> {
  try {
    await post(argv, d);
    return 0;
  } catch (e) {
    if (!(e instanceof PostError)) throw e;
    d.err(e.message);
    return e.usage ? 2 : 1;
  }
}
