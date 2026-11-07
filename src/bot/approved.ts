import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** `<clone>/approved/logins.json`: a JSON list of lowercased GitHub logins, written and never committed. */
export const approvedPath = (clone: string): string => join(clone, "approved", "logins.json");

/** The approved logins. A missing file is empty; one that does not parse throws, so the post is held. */
export async function readApproved(clone: string): Promise<Set<string>> {
  const path = approvedPath(clone);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw e;
  }
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error(`approved logins at ${path} do not parse`);
  }
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
    throw new Error(`approved logins at ${path} are not a list of strings`);
  }
  return new Set(v.map((x: string) => x.toLowerCase()));
}

/** Records a login as approved, once and for good. */
export async function addApproved(clone: string, login: string): Promise<void> {
  const all = await readApproved(clone);
  all.add(login.toLowerCase());
  const path = approvedPath(clone);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, `${JSON.stringify([...all].sort())}\n`, "utf8");
  await rename(`${path}.tmp`, path);
}
