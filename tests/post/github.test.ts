import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { PostError } from "../../src/post/args.ts";
import {
  defaultBranch,
  ensureFork,
  type Fetch,
  type Gh,
  openPull,
  whoami,
} from "../../src/post/github.ts";

const UP = { owner: "Towheads", repo: "commons" };
const NOT_FOUND = [404, "not-found.json"] as [number, string];

function gh(replies: [number, string][]): { gh: Gh; urls: string[]; sleeps: number[] } {
  const urls: string[] = [];
  const sleeps: number[] = [];
  const queue = [...replies];
  const fetch: Fetch = async (url, init) => {
    urls.push(`${init.method} ${url.replace("https://api.github.com", "")}`);
    const [status, name] = queue.shift() ?? [500, "not-found.json"];
    const text = readFileSync(`tests/fixtures/github/${name}`, "utf8");
    return new Response(text.replace("{{FORK_URL}}", "/fork.git"), { status });
  };
  return { gh: { fetch, token: "t", sleep: async (ms) => void sleeps.push(ms) }, urls, sleeps };
}

const message = async (p: Promise<unknown>) =>
  ((await p.catch((e: PostError) => e)) as PostError).message;

describe("the GitHub client, against recorded replies", () => {
  test("whoami gives the login and id", async () => {
    expect(await whoami(gh([[200, "user.json"]]).gh)).toEqual({ login: "ada", id: 42 });
  });

  test("whoami refuses a rejected token, and any other failure with GitHub's words", async () => {
    const rejected = await message(whoami(gh([[401, "bad-credentials.json"]]).gh));
    expect(rejected).toContain("did not accept the token");
    expect(await message(whoami(gh([NOT_FOUND]).gh))).toBe(
      "GitHub refused the login lookup (404): Not Found",
    );
  });

  test("defaultBranch reads the upstream's default branch", async () => {
    expect(await defaultBranch(gh([[200, "repo.json"]]).gh, UP)).toBe("main");
  });

  test("ensureFork uses a fork that is there, without creating one", async () => {
    const g = gh([[200, "fork.json"]]);
    expect(await ensureFork(g.gh, UP, "ada")).toBe("/fork.git");
    expect(g.urls).toEqual(["GET /repos/ada/commons"]);
  });

  test("ensureFork creates an absent fork and polls until it is there", async () => {
    const g = gh([NOT_FOUND, [202, "fork.json"], NOT_FOUND, [200, "fork.json"]]);
    expect(await ensureFork(g.gh, UP, "ada")).toBe("/fork.git");
    expect(g.urls[1]).toBe("POST /repos/Towheads/commons/forks");
    expect(g.sleeps).toHaveLength(2);
  });

  test("ensureFork refuses a same-named repository that is not a fork of the upstream", async () => {
    const g = gh([[200, "not-a-fork.json"]]);
    expect(await message(ensureFork(g.gh, UP, "ada"))).toContain("is not a fork");
  });

  test("ensureFork refuses when the fork cannot be created", async () => {
    const g = gh([NOT_FOUND, [403, "bad-credentials.json"]]);
    expect(await message(ensureFork(g.gh, UP, "ada"))).toContain("creating the fork (403)");
  });

  test("openPull returns the address, and refuses with GitHub's reason", async () => {
    const pull = { title: "t", head: "ada:b", base: "main", body: "" };
    expect(await openPull(gh([[201, "pull.json"]]).gh, UP, pull)).toBe(
      "https://github.com/Towheads/commons/pull/7",
    );
    const refused = await message(openPull(gh([[422, "validation-failed.json"]]).gh, UP, pull));
    expect(refused).toContain("Validation Failed");
  });
});
