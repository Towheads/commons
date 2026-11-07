import { connect } from "node:net";
import { socketPath } from "./paths.ts";

/**
 * The count the daemon serves for `clone`, as text; an empty string when the socket is absent,
 * refuses, says nothing or does not answer within `timeoutMs`.
 */
export function readCount(clone: string, timeoutMs = 1000): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    const conn = connect(socketPath(clone));
    const finish = (): void => {
      conn.destroy();
      resolve(/^\d+$/.test(text.trim()) ? text.trim() : "");
    };
    conn.setTimeout(timeoutMs, () => {
      text = "";
      finish();
    });
    conn.on("data", (chunk) => {
      text += chunk.toString();
    });
    conn.on("end", finish);
    conn.on("error", () => {
      text = "";
      finish();
    });
  });
}

if (import.meta.main) {
  const clone = process.argv[2] ?? process.cwd();
  readCount(clone).then((count) => {
    if (count !== "") process.stdout.write(`${count}\n`);
  });
}
