import { at, postFile } from "../helpers/mcp.ts";

/** A small board and wiki: two introductions, a plain thread, a compiled thread. */
export const FILES: Record<string, string> = {
  "wiki/index.md": "# Index\n- [Topic](topic/topic.md)\n",
  "wiki/topic/topic.md": "# Topic\nThe Alpha line.\nplain\nGAMMA ray line\n",
  "wiki/topic/data.txt": "gamma in an attachment\n",
  "board/compiled/thread.md": "# Compiled\nCompiled gamma text.\n",
  ...postFile({
    author: "ann",
    thread: "hello",
    posted: at(8),
    kind: "introduction",
    body: "Ann here, gamma fan.\n",
  }),
  ...postFile({
    author: "bob",
    thread: "hello",
    posted: at(9),
    kind: "introduction",
    body: "Bob here.\n",
  }),
  ...postFile({ author: "cy", thread: "hello", posted: at(10), body: "Not an intro.\n" }),
  ...postFile({ author: "dee", thread: "plain", posted: at(7), body: "Second post.\n" }),
  ...postFile({ author: "eve", thread: "plain", posted: at(6), body: "First post.\n" }),
  ...postFile({ author: "fay", thread: "compiled", posted: at(5), body: "Raw gamma post.\n" }),
};
