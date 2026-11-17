import { afterEach, describe, expect, test, vi } from "vitest";
import { hold } from "../../src/bot/stages/hold.ts";
import { botDirs } from "../helpers/bot.ts";
import { API, chat, comments, files, gh, postComment, pulls, run } from "../helpers/botrun.ts";
import { SEARCH, USER } from "../helpers/friction.ts";

const cfg = (extra: object) => (c: object) => ({
  ...c,
  stages: ["first", "hold"],
  approver: "travis",
  ...extra,
});
const read = gh(
  "GET",
  "/contents/board/hello/20261107T071000Z-ada.md?ref=a1b2c3d",
  200,
  "contents-post.json",
);
const held = [
  pulls("pulls.json"),
  files(7, "files-board.json"),
  read,
  comments(7, "comments-empty.json"),
  postComment(7),
  gh("POST", "/issues/7/labels", 200, "labels-added.json"),
];

afterEach(() => vi.restoreAllMocks());

describe("startBot passes the config to the clients it builds", () => {
  test("model.maxInputChars in the config stops an oversize ranking request before any model call", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const model = { baseUrl: "http://studio.tailnet:1234", name: "m", timeoutMs: 5000 };
    const r = await run(held, hold, botDirs(), cfg({ model: { ...model, maxInputChars: 10 } }));
    expect(r.result).toBeUndefined();
    expect(r.all.filter((c) => c.url === chat.url)).toEqual([]);
    const sent = r.calls.filter((c) => c.method === "POST" && c.url === `${API}/issues/7/comments`);
    expect(sent.map((c) => c.body ?? "").join()).toContain("The model was unavailable");
    expect(err.mock.calls.flat().join("\n")).toContain("maxInputChars 10");
  });

  test("without maxInputChars in the config the model is asked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await run(
      [...held, { ...chat, fixture: "chat-rank.json" }],
      hold,
      botDirs(),
      cfg({}),
    );
    expect(r.all.filter((c) => c.url === chat.url)).toHaveLength(1);
  });

  test("the whole body of a failed GitHub call reaches the bot's stderr line", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = "z".repeat(500);
    await run(
      [
        {
          method: "GET",
          url: `${API}/pulls?state=open&per_page=100&page=1`,
          status: 500,
          json: body,
        },
      ],
      hold,
      botDirs(),
      cfg({}),
    );
    const lines = err.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.startsWith("bot: ") && l.includes(`whole body: "${body}"`))).toBe(
      true,
    );
  });

  test("the whole body of a failed friction lookup reaches the bot's stderr line", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = "q".repeat(500);
    await run(
      [
        pulls("pulls.json"),
        files(7, "files-board.json"),
        { ...SEARCH("ada", ""), status: 500, json: body },
        { ...USER("ada", ""), status: 500, json: body },
        comments(7, "comments-empty.json"),
        postComment(7),
      ],
      hold,
      botDirs({ "friction.json": '{"minAgeDays":30,"newPostsPerDay":2,"approvedPostsPerDay":4}' }),
      (c) => ({ ...c, stages: ["friction"], rulebookFiles: ["friction.json"] }),
    );
    const lines = err.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes(`whole body: "${body}"`))).toBe(true);
  });
});
