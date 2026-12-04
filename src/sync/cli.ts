import { fileURLToPath } from "node:url";
import { runGit } from "./git.ts";
import { run } from "./run.ts";

process.exitCode = run(process.argv.slice(2), {
  clone: fileURLToPath(new URL("../..", import.meta.url)),
  git: runGit,
  out: (line) => console.log(line),
});
