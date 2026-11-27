import type { Github } from "../../src/bot/github.ts";

const unstubbed = (name: string) => async () => {
  throw new Error(`github.${name} was not stubbed`);
};

/** A Github double whose every method fails unless a test gives it. */
export function stubGithub(overrides: Partial<Github>): Github {
  const names = [
    "listOpenPulls",
    "listFiles",
    "hasComment",
    "comment",
    "squashMerge",
    "mergeState",
    "updateBranch",
    "fileText",
    "listCommentsSince",
    "getPull",
    "branchHead",
    "createBranch",
    "deleteBranch",
    "deleteFile",
    "openPull",
    "openBranchPull",
    "login",
    "mainHead",
    "tree",
    "readFile",
    "branchExists",
    "setBranch",
    "putFile",
    "firstAuthor",
    "closePull",
    "listComments",
    "listEvents",
    "addLabel",
    "removeLabel",
    "blob",
    "mainBoard",
  ] as const satisfies readonly (keyof Github)[];
  /** A method added to `Github` and missing from `names` fails the typecheck here. */
  const complete: [Exclude<keyof Github, (typeof names)[number]>] extends [never] ? true : never =
    true;
  void complete;
  const all = Object.fromEntries(names.map((n) => [n, unstubbed(n)])) as unknown as Github;
  return { ...all, ...overrides };
}
