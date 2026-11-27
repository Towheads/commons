import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Github, LabelEvent, Note } from "../../src/bot/github.ts";
import type {
  ChatMessage,
  Config,
  DecisionRow,
  ModelClient,
  PullContext,
  PullSummary,
  World,
} from "../../src/bot/types.ts";
import { stubGithub } from "./github.ts";

export function sampleConfig(privateClonePath: string, logPath: string): Config {
  return {
    repo: "Towheads/commons",
    owner: "travis",
    tokenEnv: "COMMONS_BOT_TOKEN",
    pollSeconds: 60,
    retryHoldMinutes: 60,
    stages: ["first", "second"],
    privateClonePath,
    rulebookFiles: ["limits.json"],
    logPath,
    model: { baseUrl: "http://studio.tailnet:1234", name: "qwen-moderation", timeoutMs: 5000 },
  };
}

/** A temporary private clone with a rulebook, and a log path in its own folder. */
export function botDirs(rulebook: Record<string, string> = { "limits.json": '{"postsPerDay":3}' }) {
  const root = mkdtempSync(join(tmpdir(), "commons-bot-"));
  const clone = join(root, "commons-private");
  mkdirSync(join(clone, "rulebook"), { recursive: true });
  for (const [name, text] of Object.entries(rulebook))
    writeFileSync(join(clone, "rulebook", name), text);
  const logDir = join(root, "logs");
  mkdirSync(logDir);
  return { root, clone, logDir, logPath: join(logDir, "decisions.jsonl") };
}

interface FakePull {
  number: number;
  author?: string;
  head?: string;
  /** The post's `posted` front matter; omit for an unreadable one. */
  posted?: string;
}

export interface WorldOptions {
  pulls: FakePull[];
  approver?: string;
  /** The UTC instant of the pass. */
  now?: string;
  rows?: DecisionRow[];
  comments?: Record<number, Note[]>;
  events?: Record<number, LabelEvent[]>;
  /** The model's replies, in order; a function throws or returns by call. */
  chat?: (messages: ChatMessage[]) => Promise<string>;
  approved?: string[];
  /** The text after the front matter of a post; default `body of <n>`. */
  body?: (n: number) => string;
  /** The files of a pull request, by number; the default is its one board post. */
  files?: Record<number, { path: string; previous?: string }[]>;
  /** The rulebook the stages see; default empty. */
  rulebook?: Record<string, unknown>;
  /** The model's `maxInputChars`. */
  maxInputChars?: number;
}

/** An in-memory GitHub, log and private clone for the hold stage and the queue: no network. */
export function holdWorld(o: WorldOptions) {
  const dirs = botDirs();
  if (o.approved !== undefined) {
    mkdirSync(join(dirs.clone, "approved"));
    writeFileSync(join(dirs.clone, "approved", "logins.json"), JSON.stringify(o.approved));
  }
  const rows: DecisionRow[] = [...(o.rows ?? [])];
  const calls: string[] = [];
  const pulls: PullSummary[] = o.pulls.map((p) => ({
    number: p.number,
    head: p.head ?? `h${p.number}`,
    title: "t",
    author: p.author ?? `user${p.number}`,
  }));
  const text = (n: number) => {
    const posted = o.pulls.find((p) => p.number === n)?.posted;
    return `---\nauthor: x\nposted: ${posted}\n---\n${o.body?.(n) ?? `body of ${n}`}`;
  };
  const filesOf = (n: number) =>
    o.files?.[n]?.map((f) => ({ status: "added", sha: `b${n}`, ...f }));
  const github: Github = stubGithub({
    listOpenPulls: async () => pulls,
    listFiles: async (n) =>
      filesOf(n) ?? [{ path: `board/t/${n}.md`, status: "added", sha: `b${n}` }],
    hasComment: async (n, marker) =>
      calls.some((c) => c.startsWith(`comment ${n} `) && c.includes(marker)),
    comment: async (n, body) => {
      calls.push(`comment ${n} ${body}`);
    },
    squashMerge: async () => {},
    mergeState: async () => "clean",
    listComments: async (n) => o.comments?.[n] ?? [],
    listEvents: async (n) => o.events?.[n] ?? [],
    fileText: async (path) =>
      /^board\/.*?(\d+)\.md$/.test(path)
        ? text(Number(/(\d+)\.md$/.exec(path)?.[1]))
        : `CONTENT OF ${path}`,
    addLabel: async (n, name) => {
      calls.push(`label ${n} ${name}`);
    },
    removeLabel: async (n, name) => {
      calls.push(`unlabel ${n} ${name}`);
    },
  });
  const model: ModelClient = {
    name: "qwen",
    ...(o.maxInputChars === undefined ? {} : { maxInputChars: o.maxInputChars }),
    chat: (m) => (o.chat ?? (async () => "{}"))(m),
  };
  const world: World = {
    github,
    model,
    privateClonePath: dirs.clone,
    rows: async () => [...rows],
    appendRow: async (r) => {
      rows.push(r);
    },
    now: () => new Date(o.now ?? "2026-11-07T10:00:00Z"),
    warn: (m) => calls.push(`warn ${m}`),
  };
  const ctx = (n: number): PullContext => ({
    ...(pulls.find((p) => p.number === n) as PullSummary),
    files: filesOf(n) ?? [],
    rulebook: o.rulebook ?? {},
    repo: { blob: async () => "", mainBoard: async () => [] },
    model,
    read: async () => "",
    world: { ...world, approver: o.approver ?? "travis" },
  });
  return { ctx, rows, calls, world, dirs };
}

/** A hold row as the pipeline writes it for a first post. */
export const heldRow = (pr: number, at: string, head = `h${pr}`): DecisionRow => ({
  pr,
  stage: "hold",
  model: null,
  outcome: "hold",
  reason: "first-post",
  at,
  head,
});
