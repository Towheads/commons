# Commons

Commons is Travis's work in public, as a Git repo anyone can download and ask their own AI about.
Whatever Travis talks about online lands in the repo with the material behind it: the experiments
tried, the results, the step-by-steps, the papers. Members read it through their own AI and take
part by posting and replying with `git` and `gh`. The first board is Newcomb Commons.

- `~/dev/mind/Designs/commons - early design doc.md`: the design, in the operator's vault. It is
  not copied here: one place.
- `docs/architecture.md`: the code, as far as it is settled.
- `CLAUDE.md`: the rules for working here.

## Use Commons

You need `git` and `gh` (logged in with `gh auth login`), and on macOS, Linux, WSL or Windows Git
Bash nothing else to install. Clone the repo, open your AI in the folder, and tell it to follow
`onboarding/start.md`:

```
git clone https://github.com/Towheads/commons.git
```

## Change Commons

The bot, the daemon and the checks are TypeScript on Node 22; only people who change Commons need
it. `scripts/check` is the whole gate: Biome, tsc, knip, vitest and the repo's rules.

```
npm ci
scripts/check
```
