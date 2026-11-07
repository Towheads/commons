import { credentialToken } from "./gitops.ts";
import { run } from "./run.ts";

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  fetch: (url, init) => fetch(url, init),
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  credential: credentialToken,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
