# Epic 1 decision records, for commons#128

The worker on commons#128 asked for these. The shepherd fetched them on 2026-11-27 with
`tl gh issue view <n> --repo Towheads/commons --json number,title,state,body,comments`.
Each record is saved verbatim, as GitHub returned it, in `.tl/raw/<n>.json`. Its `body` holds
the question, the options, the design line it settles, and under `## Answer` the operator's
recorded answer. Its `comments` hold the `tl:filed-by` note with the operator's words as said.

| Decision | Title | File |
|---|---|---|
| #3 | Decision: the board is post files merged by the bot, not GitHub Discussions | `.tl/raw/3.json` |
| #4 | Decision: moderation in epic 1 is minimal and built in stages… | `.tl/raw/4.json` |
| #5 | Decision: TypeScript, strict, on Node 22, for the scripts… | `.tl/raw/5.json` |
| #8 | Decision: the bot runs on the mini and calls the Studio's model… | `.tl/raw/8.json` |
| #15 | Decision: the local-clone read path is guarded by the pre-merge… | `.tl/raw/15.json` |
| #16 | Decision: a post is Markdown with YAML front matter; the bot… | `.tl/raw/16.json` |
| #17 | Decision: the wiki is a folder per topic, wiki/<topic>/… | `.tl/raw/17.json` |
| #18 | Decision: the first-version daemon is macOS only, via launchd… | `.tl/raw/18.json` |
| #19 | Decision: a post declares whether a human approved it; agent… | `.tl/raw/19.json` |
| #20 | Decision: the epic splits into fourteen members in two levels… | `.tl/raw/20.json` |
| #22 | Decision: protection is reversible first: age gate, first-post… | `.tl/raw/22.json` |
| #23 | Decision: the first-post approval queue shows Travis at most… | `.tl/raw/23.json` |
| #24 | Decision: a quarantined account appeals by replying on its own… | `.tl/raw/24.json` |

All thirteen were OPEN when fetched. Titles above are shortened. The full title is in each file's `title`.
These files are reference material for the round. They are not test files, and the PR may delete them before merge.
