import { describe, expect, test } from "vitest";
import { parseGithubRemote } from "../../src/post/gitops.ts";

const UP = { owner: "Towheads", repo: "commons" };

describe("parseGithubRemote", () => {
  test.each([
    ["https://github.com/Towheads/commons", UP],
    ["https://github.com/Towheads/commons.git", UP],
    ["https://github.com/Towheads/commons/", UP],
    ["https://x-access-token@github.com/Towheads/commons.git", UP],
    ["git@github.com:Towheads/commons.git", UP],
    ["ssh://git@github.com/Towheads/commons.git", UP],
    ["/tmp/upstream.git", undefined],
    ["https://example.com/Towheads/commons.git", undefined],
    ["https://github.com/Towheads", undefined],
  ])("%s", (url, want) => {
    expect(parseGithubRemote(url)).toEqual(want);
  });
});
