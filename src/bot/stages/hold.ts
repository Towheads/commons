import { addApproved, readApproved } from "../approved.ts";
import { FIRST_POST, heldSince } from "../queue.ts";
import type { PullContext, Stage } from "../types.ts";
import { isOwnerWikiChange } from "./owner.ts";

/** The approve word: the comment's whole text, trimmed and case folded. */
export const isApproveWord = (body: string): boolean => body.trim().toLowerCase() === "approve";

/** Whether the approver said the word, by comment or label, after `since`. Nobody else counts. */
async function approvedSince(ctx: PullContext, since: number): Promise<boolean> {
  const approver = ctx.world.approver?.toLowerCase();
  if (approver === undefined) throw new Error("config: no approver");
  const after = (at: string) => Date.parse(at) > since;
  const comments = await ctx.world.github.listComments(ctx.number);
  if (
    comments.some(
      (c) => c.author.toLowerCase() === approver && isApproveWord(c.body) && after(c.at),
    )
  )
    return true;
  const events = await ctx.world.github.listEvents(ctx.number);
  return events.some(
    (e) =>
      e.event === "labeled" &&
      e.label === "approved" &&
      e.actor.toLowerCase() === approver &&
      after(e.at),
  );
}

/**
 * Passes the owner's wiki change, which is no post, without touching the approved list. Holds the first post of a login with no approved post, with reason `first-post`. The approver's
 * word, said after the bot held this head commit, releases it and records the login as approved
 * for good. The cycle then shows it in the daily queue.
 */
export const hold: Stage = async (ctx) => {
  if (isOwnerWikiChange(ctx)) return { outcome: "pass", reason: "the owner's wiki change" };
  const world = ctx.world;
  if ((await readApproved(world.privateClonePath)).has(ctx.author.toLowerCase()))
    return { outcome: "pass", reason: "author has an approved post" };
  const since = heldSince(await world.rows(), ctx.number, ctx.head);
  if (since !== undefined && (await approvedSince(ctx, since))) {
    await addApproved(world.privateClonePath, ctx.author);
    return { outcome: "pass", reason: `first post approved by ${world.approver}` };
  }
  return { outcome: "hold", reason: FIRST_POST };
};
