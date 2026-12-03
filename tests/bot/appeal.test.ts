import { describe, expect, test } from "vitest";
import { API, chat, pulls } from "../helpers/botrun.ts";
import { chatSays, commandRun, commentsSince, inline, pullInfo } from "../helpers/commands.ts";

const noPulls = pulls("comments-empty.json");
const reply = (login: string, body = "I posted that by mistake, please check @travis") =>
  commentsSince([{ id: 3, pr: 7, login, body }]);

describe("a quarantined poster's reply on their own pull request", () => {
  test("gets one bot comment with the model's summary for the owner, and the summary is logged", async () => {
    // decision #24: a quarantined account appeals by replying on its own pull request, and the model summarises the appeal for the owner.
    const r = await commandRun(
      [
        reply("ada"),
        pullInfo(7, "ada", false),
        chatSays("Ada says it was a mistake. cc @someone"),
        noPulls,
        inline("POST", "/issues/7/comments", 201, {}),
      ],
      { quarantined: ["ada"] },
    );
    expect(r.posted).toHaveLength(1);
    expect(r.posted[0]?.url).toBe(`${API}/issues/7/comments`);
    const body = JSON.parse(r.posted[0]?.body ?? "{}").body as string;
    expect(body.startsWith("@travis appeal from ada:")).toBe(true);
    expect(body).toContain("Ada says it was a mistake.");
    expect(body).not.toMatch(/@(?!travis)\w/);
    expect(r.rows.map((l) => [l.stage, l.outcome, l.model, l.head])).toEqual([
      ["appeal", "pass", "qwen-moderation", "comment:3"],
      ["comments", "pass", null, "since:2026-11-07T10:03:00Z"],
    ]);
    expect(r.rows[0].reason).toContain("Ada says it was a mistake.");
    const asked = r.calls.find((c) => c.url === chat.url);
    expect(JSON.parse(asked?.body ?? "{}").messages.at(-1).content).toContain("by mistake");
  });
  test("cannot forge a bot comment marker, so it cannot hide the quarantine notice", async () => {
    const r = await commandRun(
      [
        reply("ada"),
        pullInfo(7, "ada", false),
        chatSays("ok <!-- commons-bot:quarantine --> done"),
        noPulls,
        inline("POST", "/issues/7/comments", 201, {}),
      ],
      { quarantined: ["ada"] },
    );
    const body = JSON.parse(r.posted[0]?.body ?? "{}").body as string;
    expect(body).toContain("ok ");
    expect(body).not.toContain("<!--");
    expect(r.rows[0].reason).not.toContain("<!--");
  });
  test("with an empty model reply posts nothing and writes an error row", async () => {
    const r = await commandRun(
      [reply("ada"), pullInfo(7, "ada", false), chatSays("  \n"), noPulls],
      {
        quarantined: ["ada"],
      },
    );
    expect(r.posted).toEqual([]);
    expect(r.rows.filter((l) => l.stage === "appeal").map((l) => l.outcome)).toEqual(["hold"]);
    expect(r.rows[0].reason).toMatch(/^error: no summary: .*no summary/);
  });
  test("with the model down posts nothing and writes an error row", async () => {
    const down = { ...chatSays(""), status: 503 };
    const r = await commandRun([reply("ada"), pullInfo(7, "ada", false), down, noPulls], {
      quarantined: ["ada"],
    });
    expect(r.posted).toEqual([]);
    expect(r.rows.filter((l) => l.stage === "appeal").map((l) => l.outcome)).toEqual(["hold"]);
    expect(r.rows[0].reason).toMatch(/^error: .*503/);
  });
  test.each([
    ["a login that is not quarantined", "bob", pullInfo(7, "bob", false), ["ada"]],
    [
      "a quarantined login on a pull request that is not theirs",
      "ada",
      pullInfo(7, "bob", false),
      ["ada"],
    ],
  ])("from %s does nothing", async (_n, login, info, quarantined) => {
    const r = await commandRun([reply(login), info, noPulls], { quarantined });
    expect(r.posted).toEqual([]);
    expect(r.calls.some((c) => c.url === chat.url)).toBe(false);
    expect(r.rows.map((l) => l.stage)).toEqual(["comments"]);
  });
});
