import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** {day: UTC date, logins: {<lowercase login>: [numbers of the pull requests admitted that day]}}. */
interface State {
  day: string;
  logins: Record<string, number[]>;
}

const file = (clone: string) => join(clone, "state", "friction.json");

function parse(text: string, path: string): State {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    throw new Error(`friction state ${path} does not parse: ${e instanceof Error ? e.message : e}`);
  }
  const o = v as Record<string, unknown> | null;
  const logins = o?.["logins"] as Record<string, unknown> | undefined;
  const ok =
    typeof o === "object" &&
    o !== null &&
    typeof o["day"] === "string" &&
    typeof logins === "object" &&
    logins !== null &&
    Object.values(logins).every((l) => Array.isArray(l) && l.every((n) => Number.isInteger(n)));
  if (!ok) throw new Error(`friction state ${path} is not {day, logins}`);
  return o as unknown as State;
}

/** The state file, or an empty state when there is none; one that is there but unreadable throws. */
async function load(clone: string, day: string): Promise<State> {
  let text: string;
  try {
    text = await readFile(file(clone), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { day, logins: {} };
    throw new Error(`friction state ${file(clone)} cannot be read: ${(e as Error).message}`);
  }
  const state = parse(text, file(clone));
  return state.day === day ? state : { day, logins: {} };
}

/** The pull requests this login had admitted on `day` (a UTC date). */
export async function admittedToday(clone: string, day: string, login: string): Promise<number[]> {
  return (await load(clone, day)).logins[login.toLowerCase()] ?? [];
}

/** Records one admission; the file keeps only `day`, so earlier days fall away on the write. */
export async function admit(clone: string, day: string, login: string, pr: number): Promise<void> {
  const state = await load(clone, day);
  const key = login.toLowerCase();
  state.logins[key] = [...(state.logins[key] ?? []), pr];
  await mkdir(dirname(file(clone)), { recursive: true });
  const tmp = `${file(clone)}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state)}\n`);
  await rename(tmp, file(clone));
}
