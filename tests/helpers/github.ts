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
    "listCommentsSince",
    "getPull",
    "branchHead",
    "createBranch",
    "deleteBranch",
    "deleteFile",
    "openPull",
    "closePull",
<<<<<<< HEAD
    "listComments",
    "listEvents",
    "readFile",
    "addLabel",
    "removeLabel",
=======
    "blob",
    "mainBoard",
>>>>>>> origin/main
  ] as const;
  const all = Object.fromEntries(names.map((n) => [n, unstubbed(n)])) as unknown as Github;
  return { ...all, ...overrides };
}
