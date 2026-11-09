import { failureMessage } from "../github-util.ts";

type Json = Record<string, unknown>;

/** What the friction stage asks GitHub about a login: read-only, public data. */
export interface Standing {
  /** When the account was created. */
  createdAt(login: string): Promise<Date>;
  /** Whether the login has a public event on any repository except `repo` and the login's own fork of it. */
  hasActivityElsewhere(login: string): Promise<boolean>;
  /** Whether `repo` has a merged pull request by the login: the bot merges only what every stage passed. */
  hasMergedPost(login: string): Promise<boolean>;
}

const PAGE = 100;
/** The events API serves at most 300 events, which is three full pages. */
const EVENT_PAGES = 3;

function rec(v: unknown, what: string): Json {
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new Error(`GitHub reply for ${what}: expected an object`);
  }
  return v as Json;
}

export function createStanding(
  repo: string,
  token: string,
  fetchFn: typeof fetch,
  log: (message: string) => void = () => {},
): Standing {
  async function get(path: string): Promise<unknown> {
    const res = await fetchFn(`https://api.github.com${path}`, {
      method: "GET",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "commons-bot",
        "x-github-api-version": "2022-11-28",
      },
    });
    if (!res.ok) {
      throw new Error(await failureMessage(`GitHub GET ${path}: HTTP ${res.status}`, res, log));
    }
    return res.json();
  }

  return {
    async createdAt(login) {
      const user = rec(await get(`/users/${encodeURIComponent(login)}`), `user ${login}`);
      const at = typeof user["created_at"] === "string" ? new Date(user["created_at"]) : undefined;
      if (at === undefined || Number.isNaN(at.getTime())) {
        throw new Error(`GitHub reply for user ${login}: created_at is not a date`);
      }
      return at;
    },
    async hasActivityElsewhere(login) {
      const own = new Set([repo.toLowerCase(), `${login}/${repo.split("/")[1]}`.toLowerCase()]);
      for (let page = 1; page <= EVENT_PAGES; page++) {
        const path = `/users/${encodeURIComponent(login)}/events/public?per_page=${PAGE}&page=${page}`;
        const events = await get(path);
        if (!Array.isArray(events)) throw new Error(`GitHub reply for ${path}: expected a list`);
        for (const event of events) {
          const name = rec(rec(event, path)["repo"], path)["name"];
          if (typeof name !== "string")
            throw new Error(`GitHub reply for ${path}: repo.name missing`);
          if (!own.has(name.toLowerCase())) return true;
        }
        if (events.length < PAGE) break;
      }
      return false;
    },
    async hasMergedPost(login) {
      const q = new URLSearchParams({ q: `repo:${repo} type:pr is:merged author:${login}` });
      const found = rec(await get(`/search/issues?${q.toString()}&per_page=1`), "merged posts");
      if (found["incomplete_results"] !== false) {
        throw new Error("GitHub search for merged posts was incomplete");
      }
      const total = found["total_count"];
      if (typeof total !== "number") throw new Error("GitHub search reply: total_count missing");
      return total > 0;
    },
  };
}
