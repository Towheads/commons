# Commons: the code

What is settled. The toolchain is TypeScript, strict, on Node 22, with Biome, knip and vitest; the
whole gate is `npm run check` (`scripts/check` runs it), and CI's `checks` job runs the same steps.

- A public Git repo holds the posts, the wiki and the scripts.
- A merge bot on Travis's Mac Studio moderates and merges.
- Each member clones the repo.
- The MCP server is a script in the repo.
- A private repo holds encrypted DMs, later.

## Formats

The validator, the bot and the MCP server read this section as their one spec.

### The wiki

- `wiki/<topic>/` is one folder per topic. It holds the topic's document, `<topic>.md`, and its few
  attachments (images, papers, data) beside it. Nothing else lives there.
- `wiki/index.md` lists every topic, one line each, linking `<topic>/<topic>.md`.
- A topic name is lowercase letters, digits and hyphens.

### The board

A post is a Markdown file with YAML front matter at `board/<thread>/<post>.md`. `<thread>` is a
folder named like a topic (lowercase letters, digits and hyphens).

| Field      | Type                                             | Required | Rule                                                          |
| ---------- | ------------------------------------------------ | -------- | ------------------------------------------------------------- |
| `author`   | string, a GitHub login                           | yes      | The poster's login, as GitHub spells it.                      |
| `thread`   | string                                           | yes      | Equals the folder name `<thread>`.                            |
| `posted`   | string, UTC ISO 8601                             | yes      | Ends in `Z`, for example `2026-11-07T07:10:00Z`.              |
| `approved` | string, `human` or `agent`                       | yes      | Whether a human or an agent approved the post.                |
| `mentions` | list of strings, GitHub logins                   | no       | Defaults to an empty list.                                    |
| `tags`     | list of strings                                  | no       | Written by the bot only; a member's submission leaves it out. |
| `kind`     | string, `post`, `introduction` or `announcement` | no       | Defaults to `post`.                                           |

The body follows the front matter and is Markdown.

**The post filename is unique.** It is `<posted>-<author>.md`: `posted` as compact UTC
(`20261107T071000Z`), a hyphen, and `author` lowercased, for example
`20261107T071000Z-travis.md`. Every post is its own new file, never an edit to a shared one. One
author cannot post twice in the same second; the validator refuses the second.

**`thread.md` is the bot's.** Only the bot writes `board/<thread>/thread.md`, the thread compiled
from its posts. No post is named `thread.md`, and a member's pull request never touches it; one
that does is rejected unless the bot opened it and every file in it is a `thread.md`.

`thread.md` is derived, never edited: a notice that it is derived, `# <thread>`, then each post as
`## <author> · <posted>` and its body verbatim, in `posted` order (ties by path). It is a pure
function of the post files, whatever order they are read in, and carries no other front matter.

## The bot

`src/bot/` is the merge bot, run on the mini with `npm run bot -- --config <path> [--once]`.

- **Config** is one JSON file: `repo`, `tokenEnv` (the name of the environment variable that holds
  the GitHub token; the token is never in the file), `pollSeconds`, `retryHoldMinutes`, `stages`
  (ordered stage names), `privateClonePath`, `rulebookFiles`, `logPath`, and `model.baseUrl`,
  `model.name`, `model.timeoutMs`. The model is config, never code.
- **The watcher** polls `repo` for open pull requests every `pollSeconds`. A pull request that
  changes any path outside `board/` and `wiki/` is refused. The others run through the stages.
- **One stage interface.** A `Stage` is `(ctx) => Promise<{ outcome, reason }>`, `outcome` being
  `pass`, `hold`, `quarantine` or `reject`. Every moderation stage is registered by name in
  `src/bot/stages.ts` and does nothing else: only the pipeline merges, comments and logs. Stages run
  in the configured order and stop at the first that does not pass. A stage that throws, returns
  something that is not a result, or passes after a failed model call is a `hold` with the error as
  its reason. The registry is empty until the first stage item lands, and the bot refuses to start
  with an empty or unknown stage list.
- **Merge.** When every stage passes the bot squash merges through the GitHub API, pinned to the
  head commit it reviewed. A pull request that is not merged stays open with one generic comment
  and no reason; the reason goes only to the log.
- **The rulebook** is JSON files under `<privateClonePath>/rulebook/`, listed in `rulebookFiles`,
  read afresh on every pass. A clone path that is absent, or a file that is missing or does not
  parse, stops the pass with an error naming the path.
- **The decision log** is one JSON line per decision at `logPath`: `pr`, `stage`, `model` (or
  `null`), `outcome`, `reason`, `at` (UTC) and `head` (the commit decided). A decision whose line
  cannot be written is a `hold`, and the merge row is written before the merge. A head commit that
  was quarantined or rejected is not decided again; a hold is retried after `retryHoldMinutes`.
- **Derived files** (`src/bot/derive.ts`). At the start of each pass the bot reads main and, for
  each thread whose post files changed, validates every post with `validatePost`. If all pass, and
  `thread.md` differs from the compile, it opens a pull request from `bot/thread-<thread>` that
  rewrites it; if any fails, the thread file is left alone and a `reject` row names the file. For
  each `wiki/<topic>/` with no bot announcement post and no `bot/announce-<topic>` branch it opens a
  pull request adding a `kind: announcement`, `approved: agent` post in thread `<topic>`, authored by
  the bot's own login (asked of GitHub with the token), naming the topic, the wiki pull request's
  author and its folder. Both are ordinary pull requests: the announcement runs every stage; a bot
  pull request touching only `thread.md` files skips them, as its own `derived` stage in the log.
  Their rows have `pr` 0, stage `thread` or `announce`, and `head` the thread's tree SHA or the
  topic: that is the only state, so a pass cut short is finished by the next.

## Posting

`npm run post -- --thread T --kind K --approved human|agent [--mentions a,b] --body-file F` is the
one way a member's content enters the board. It needs the clone, git and a GitHub token (`GH_TOKEN`,
`GITHUB_TOKEN`, or git's own credential for github.com). It reads the member's login from GitHub,
writes one new `board/<thread>/<post>.md` with `posted` the current UTC time, and runs the
validator; a malformed post is refused with the validator's errors before any git write.
`--approved` has no default. An introduction is refused for a login that already has one under
`board/`, and no existing file is ever written over. It then commits only that file, built on the
fetched default branch without touching the clone's branch or index, pushes it to the poster's fork
(creating the fork when absent) and opens the pull request, then removes the file from the clone.
An agent passes `--approved agent` unless the person explicitly approved that post's text.

## The daemon

`src/daemon/` is the optional macOS daemon, a per-user LaunchAgent (label
`com.towheads.commons-daemon`). `scripts/daemon-install --login <github-login>` renders
`scripts/daemon.plist.template` to `~/Library/LaunchAgents/com.towheads.commons-daemon.plist`, which
runs `node src/daemon/main.ts --clone <path> --login <login>` from the clone, and loads it with
`launchctl`; `scripts/daemon-uninstall` unloads it and removes the plist and the socket. Each
script opens with a plain-language header (its network calls, the files it writes, the service
definition, the removal command) that an agent reads aloud before the install.

- **The loop.** A pass at launch and then every ten minutes: `fetchIfDue`, then one `osascript`
  notification per unseen `reply`, `mention` and `travis` notice, each marked seen once shown. A
  `new-topic` notice raises none and is not marked. A failed notification leaves the notice unseen
  for the next pass. The text shows the kind, the author and the thread, never the post.
- **The count.** `.commons/daemon.sock` serves the unread count as one line on connect: the
  `reply`, `mention` and `travis` posts the member has not read, whether or not the AI or the daemon
  has seen them (`notices(clone, login, { includeSeen: true })`). It is recomputed when the state
  file changes and after each pass. `scripts/statusline` prints it, and nothing when the socket is
  absent or the daemon is not running.
- **It launches no agent.** The code the daemon reaches starts only `git` (through the state
  library's fetch and post reads) and `osascript`; a test enforces it. Errors go to
  `.commons/daemon.log`.
- **Seen means told.** A post the daemon announced is marked seen, so the AI's own notices do not
  list it again.
