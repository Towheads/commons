import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { validatePost } from "../validate/index.ts";
import type { Github } from "./github.ts";
import { errorText } from "./pipeline.ts";

const compact = (iso: string): string => iso.replace(/[-:]/g, "");

/** What `derive` hands the announcement stage: main's state, and the ledger of what was done. */
export interface AnnounceContext {
  github: Github;
  commit: string;
  bot: string;
  /** Wiki topic folders on main. */
  topics: readonly string[];
  /** Topics whose thread already holds a bot announcement post. */
  announced: ReadonlySet<string>;
  /** Every post filename on the board, in any thread. */
  names: Set<string>;
  /** A scratch board the post is validated in. */
  dir: string;
  now: () => Date;
  seen: (stage: string, key: string) => boolean;
  log: (stage: string, key: string, outcome: "pass" | "reject", reason: string) => Promise<void>;
  warn: (message: string) => void;
}

/** The first second at or after `from` whose filename no thread uses; the name is taken. */
export function freePosted(
  from: Date,
  bot: string,
  names: Set<string>,
): { posted: string; name: string } {
  const t = new Date(Math.floor(from.getTime() / 1000) * 1000);
  for (;;) {
    const posted = `${t.toISOString().slice(0, 19)}Z`;
    const name = `${compact(posted)}-${bot.toLowerCase()}.md`;
    if (!names.has(name)) {
      names.add(name);
      return { posted, name };
    }
    t.setUTCSeconds(t.getUTCSeconds() + 1);
  }
}

/** The announcement post: names the topic, the wiki pull request's author and its folder. */
export function announcementPost(i: {
  bot: string;
  topic: string;
  posted: string;
  wikiAuthor: string;
  wikiPull: number;
}): string {
  return [
    "---",
    `author: ${i.bot}`,
    `thread: ${i.topic}`,
    `posted: ${i.posted}`,
    "approved: agent",
    "kind: announcement",
    "---",
    "",
    `New in the wiki: ${i.topic}. Added by ${i.wikiAuthor} in pull request #${i.wikiPull}, in the folder wiki/${i.topic}/.`,
    "",
    "Reply here to discuss it.",
    "",
  ].join("\n");
}

/**
 * Opens one pull request adding an announcement post for each topic that has none. A topic whose
 * branch `bot/announce-<topic>` exists is done, merged or not, so it is never announced twice. The
 * pull request is an ordinary post's: the stages judge it with no bypass.
 */
export async function announce(c: AnnounceContext): Promise<void> {
  for (const topic of c.topics) {
    const branch = `bot/announce-${topic}`;
    try {
      if (c.announced.has(topic) || c.seen("announce", `wiki/${topic}`)) continue;
      if (await c.github.branchExists(branch)) continue;
      const origin = await c.github.firstAuthor(`wiki/${topic}`);
      const { posted, name } = freePosted(c.now(), c.bot, c.names);
      const path = `board/${topic}/${name}`;
      const text = announcementPost({
        bot: c.bot,
        topic,
        posted,
        wikiAuthor: origin.login,
        wikiPull: origin.pull,
      });
      mkdirSync(dirname(join(c.dir, path)), { recursive: true });
      writeFileSync(join(c.dir, path), text);
      const checked = validatePost(join(c.dir, path));
      if (!checked.ok) {
        const why = checked.errors.map((e) => e.message).join("; ");
        await c.log("announce", `wiki/${topic}`, "reject", `${path}: ${why}`);
        continue;
      }
      await c.github.setBranch(branch, c.commit);
      await c.github.putFile(branch, path, text, `Announce wiki/${topic}/`);
      const pr = await c.github.openBranchPull(
        branch,
        `Announce wiki/${topic}/`,
        `Announces the new wiki topic ${topic} with one post in thread ${topic}.`,
      );
      await c.log(
        "announce",
        `wiki/${topic}`,
        "pass",
        pr === 0 ? `an open pull request already adds ${path}` : `opened #${pr} adding ${path}`,
      );
    } catch (e) {
      c.warn(`announce ${topic} failed: ${errorText(e)}`);
    }
  }
}
