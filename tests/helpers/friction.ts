import type { Exchange } from "./replay.ts";

export const USER = (login: string, fixture: string, status = 200): Exchange => ({
  method: "GET",
  url: `https://api.github.com/users/${login}`,
  status,
  fixture: `friction/${fixture}`,
});
export const EVENTS = (login: string, fixture: string): Exchange => ({
  method: "GET",
  url: `https://api.github.com/users/${login}/events/public?per_page=100&page=1`,
  status: 200,
  fixture: `friction/${fixture}`,
});
export const SEARCH = (login: string, fixture: string, status = 200): Exchange => ({
  method: "GET",
  url: `https://api.github.com/search/issues?q=repo%3ATowheads%2Fcommons+type%3Apr+is%3Amerged+author%3A${login}&per_page=1`,
  status,
  fixture: `friction/${fixture}`,
});
