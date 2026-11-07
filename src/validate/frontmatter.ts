import { parse } from "yaml";
import { reason } from "./types.ts";

export type FrontMatter =
  | { ok: true; data: Record<string, unknown>; body: string }
  | { ok: false; why: string };

const BLOCK = /^---[ \t]*\r?\n([\s\S]*?)(?:\r?\n)?^---[ \t]*(?:\r?\n|$)/m;

/** The YAML front matter at the top of a post, parsed; `why` says what is wrong when it is not. */
export function frontMatter(text: string): FrontMatter {
  if (!/^---[ \t]*\r?\n/.test(text)) return { ok: false, why: "the file has no front matter" };
  const m = BLOCK.exec(text);
  if (m?.index !== 0) return { ok: false, why: "the front matter is not closed by ---" };
  let data: unknown;
  try {
    data = parse(m[1] ?? "");
  } catch (e) {
    return { ok: false, why: `the front matter does not parse: ${reason(e)}` };
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, why: "the front matter is not a mapping of fields" };
  }
  return { ok: true, data: data as Record<string, unknown>, body: text.slice(m[0].length) };
}
