import { describe, expect, test } from "vitest";
import { createGithub } from "../../src/bot/github.ts";
import { GithubError } from "../../src/bot/github-util.ts";
import { API, gh } from "../helpers/botrun.ts";
import { replay } from "../helpers/replay.ts";

const client = (exchanges: Parameters<typeof replay>[0]) => {
  const r = replay(exchanges);
  return { github: createGithub("Towheads/commons", "t", r.fetchFn), calls: r.calls };
};
const pull = (json: unknown) => ({ ...gh("GET", "/pulls/4", 200, ""), json });

describe("the GitHub client's merge state and branch update", () => {
  test.each(["behind", "clean", "", null, 3])(
    "mergeState returns %j as GitHub sent it",
    async (state) => {
      const c = client([pull({ mergeable_state: state })]);
      expect(await c.github.mergeState(4)).toEqual(state);
    },
  );
  test("mergeState is undefined when the reply has no mergeable_state", async () => {
    expect(await client([pull({})]).github.mergeState(4)).toBeUndefined();
  });
  test("updateBranch puts expected_head_sha to the update-branch route", async () => {
    const c = client([
      { ...gh("PUT", "/pulls/4/update-branch", 202, ""), json: { message: "Updating" } },
    ]);
    await c.github.updateBranch(4, "abc123");
    expect(c.calls).toEqual([
      {
        method: "PUT",
        url: `${API}/pulls/4/update-branch`,
        body: JSON.stringify({ expected_head_sha: "abc123" }),
      },
    ]);
  });
  test.each([403, 422])("updateBranch throws a GithubError with status %s", async (status) => {
    const c = client([
      { ...gh("PUT", "/pulls/4/update-branch", status, ""), json: { message: "no" } },
    ]);
    await expect(c.github.updateBranch(4, "abc")).rejects.toBeInstanceOf(GithubError);
  });
});
