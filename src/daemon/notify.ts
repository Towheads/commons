import { spawnSync } from "node:child_process";
import type { Notice } from "../state/notices.ts";

const LABELS: Record<Notice["kind"], string> = {
  reply: "Reply",
  mention: "Mention",
  travis: "Post by Travis",
  "new-topic": "New topic",
};

/**
 * The only process the daemon starts itself. The text is passed as `osascript` arguments, never
 * spliced into the script, and holds the kind, the author and the thread, never the post's text.
 */
export function notify(n: Notice): boolean {
  const script = [
    "on run argv",
    "display notification (item 2 of argv) with title (item 1 of argv)",
    "end run",
  ];
  const args = script.flatMap((line) => ["-e", line]);
  args.push("Commons", `${LABELS[n.kind]}: ${n.author} in ${n.thread}`);
  return spawnSync("osascript", args, { stdio: "ignore" }).status === 0;
}
