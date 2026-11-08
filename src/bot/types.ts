import type { Github } from "./github.ts";

/** The one statement of the outcome set; the type, the validators and the tests all derive from it. */
export const OUTCOMES = ["pass", "hold", "quarantine", "reject"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface StageResult {
  outcome: Outcome;
  reason: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** The Studio's model, as a stage sees it. */
export interface ModelClient {
  readonly name: string;
  /** The largest request, in characters, the bot sends; unset, only the model server limits it. */
  readonly maxInputChars?: number;
  chat(messages: ChatMessage[]): Promise<string>;
}

/** The parsed files of the rulebook, by the name listed in the config. */
export type Rulebook = Readonly<Record<string, unknown>>;

export interface PullFile {
  path: string;
  /** GitHub's file status: added, modified, removed, renamed, copied, changed or unchanged. */
  status: string;
  /** The blob id of the file at the pull request's head. */
  sha: string;
  /** The path a renamed file came from. */
  previous?: string;
}

export interface PullSummary {
  number: number;
  /** The head commit SHA the bot reviews and pins its merge to. */
  head: string;
  title: string;
  author: string;
}

/** What a stage may read beyond the pull request: comments, label events, files, the clone, the log. No write handle. */
export interface StageRead {
  github: Pick<Github, "listComments" | "listEvents" | "fileText">;
  privateClonePath: string;
  /** The one GitHub login whose word releases a held first post. */
  approver: string | undefined;
  /** Every row of the decision log, read afresh. */
  rows: () => Promise<DecisionRow[]>;
}

/** What the daily queue needs; the handler runs it after the pipeline, never a stage. */
export interface World {
  github: Github;
  model: ModelClient;
  privateClonePath: string;
  rows: () => Promise<DecisionRow[]>;
  appendRow: (row: DecisionRow) => Promise<void>;
  now: () => Date;
  warn: (message: string) => void;
}

/** One file of main's tree. */
export interface TreeEntry {
  path: string;
  sha: string;
}

/** What a stage may read of the public repo. Read-only: only the pipeline writes. */
export interface RepoReader {
  /** The text of a blob. Blobs never change, so a reader may remember them. */
  blob(sha: string): Promise<string>;
  /** Every file under board/ on main. Throws when GitHub cuts the listing short. */
  mainBoard(): Promise<TreeEntry[]>;
}

/** A pull request as the command handlers need it. */
export interface PullInfo {
  number: number;
  author: string;
  merged: boolean;
  /** The branch it was merged into. */
  base: string;
}

/** A comment on an issue or pull request. */
export interface IssueComment {
  id: number;
  /** The issue or pull request number it is on. */
  pr: number;
  author: string;
  body: string;
  /** UTC ISO 8601, the time GitHub last updated it. */
  updated: string;
}

export interface PullContext extends PullSummary {
  files: readonly PullFile[];
  repo: RepoReader;
  rulebook: Rulebook;
  model: ModelClient;
  /** Reads a file as it is at the reviewed head commit. */
  read: (path: string) => Promise<string>;
  /** What the hold stage reads beyond the pull request: comments, label events, the clone, the log. */
  world: StageRead;
}

/** The one interface every moderation stage plugs into; the pipeline alone merges, comments and logs. */
export type Stage = (ctx: PullContext) => Promise<StageResult>;

export interface NamedStage {
  name: string;
  run: Stage;
}

export interface Decision extends StageResult {
  stage: string;
}

/** One line of the decision log. */
export interface DecisionRow {
  pr: number;
  stage: string;
  model: string | null;
  outcome: Outcome;
  reason: string;
  /** UTC ISO 8601. */
  at: string;
  head: string;
}

export interface ModelConfig {
  baseUrl: string;
  name: string;
  timeoutMs: number;
  /** The largest ranking request in characters; over it the bot makes no call. Optional. */
  maxInputChars?: number;
}

export interface Config {
  repo: string;
  /** The GitHub login whose `retract` and `lift` comments count. */
  owner: string;
  tokenEnv: string;
  pollSeconds: number;
  retryHoldMinutes: number;
  stages: string[];
  privateClonePath: string;
  rulebookFiles: string[];
  logPath: string;
  model: ModelConfig;
  /** A GitHub login; required when `stages` lists "hold". */
  approver?: string;
}
