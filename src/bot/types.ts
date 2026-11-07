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
  chat(messages: ChatMessage[]): Promise<string>;
}

/** The parsed files of the rulebook, by the name listed in the config. */
export type Rulebook = Readonly<Record<string, unknown>>;

export interface PullFile {
  path: string;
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

/** Read-only access to the public repo's contents, for a stage that needs the thread around a post. */
export interface RepoReader {
  /** The file names in a folder on the default branch; an empty list when the folder is not there. */
  listDir(path: string): Promise<string[]>;
  /** The text of a file, at `ref` (a commit SHA) or on the default branch when `ref` is left out. */
  readFile(path: string, ref?: string): Promise<string>;
}

export interface PullContext extends PullSummary {
  files: readonly PullFile[];
  rulebook: Rulebook;
  repo: RepoReader;
  model: ModelClient;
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
}

export interface Config {
  repo: string;
  tokenEnv: string;
  pollSeconds: number;
  retryHoldMinutes: number;
  stages: string[];
  privateClonePath: string;
  rulebookFiles: string[];
  logPath: string;
  model: ModelConfig;
}
