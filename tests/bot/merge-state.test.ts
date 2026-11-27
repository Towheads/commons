import { describe, expect, test } from "vitest";
import { MERGE_STATES, type MergeAction, mergeAction } from "../../src/bot/merge-state.ts";

const MERGE: MergeAction = { kind: "merge" };
const UPDATE: MergeAction = { kind: "update" };
const hold = (reason: string): MergeAction => ({ kind: "hold", reason });

/** One row per state GitHub names, then one per shape of a value that is not one of them. */
const NAMED = [
  ["clean", MERGE],
  ["has_hooks", MERGE],
  ["unstable", MERGE],
  ["behind", UPDATE],
  ["blocked", "blocked"],
  ["dirty", "dirty"],
  ["draft", "draft"],
  ["unknown", "unknown"],
] as const;
const OTHER = [
  ["absent", undefined, hold("merge state is absent")],
  ["null", null, hold("merge state is absent")],
  ["empty", "", hold("merge state is empty")],
  ["a number", 3, hold("merge state is not a string (number)")],
  ["an object", {}, hold("merge state is not a string (object)")],
  ["a state GitHub may add", "queued", hold('merge state "queued" is not one the bot merges')],
  ["a case variant", "CLEAN", hold('merge state "CLEAN" is not one the bot merges')],
  [
    "an inherited property name",
    "toString",
    hold('merge state "toString" is not one the bot merges'),
  ],
] as const;

describe("the merge table", () => {
  test.each(NAMED)("state %s", (state, want) => {
    const got = mergeAction(state);
    if (typeof want === "string") {
      expect(got.kind).toBe("hold");
      expect(got).toMatchObject({ reason: expect.stringContaining(`"${want}"`) });
    } else expect(got).toEqual(want);
  });
  test.each(OTHER)("a value that is %s is held", (_name, value, want) => {
    expect(mergeAction(value)).toEqual(want);
  });
  test("has a row for every state it knows, so a state added without a row fails here", () => {
    expect(NAMED.map(([s]) => s).sort()).toEqual(Object.keys(MERGE_STATES).sort());
  });
  test("merges only clean, has_hooks and unstable", () => {
    const merges = NAMED.filter(([, w]) => typeof w !== "string" && w.kind === "merge");
    expect(merges.map(([s]) => s)).toEqual(["clean", "has_hooks", "unstable"]);
    expect(NAMED.filter(([, w]) => typeof w !== "string" && w.kind === "update")).toHaveLength(1);
  });
});
