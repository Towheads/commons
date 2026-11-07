# Commons

Commons is Travis's work in public, as a Git repo anyone can download and ask their own AI about.
Whatever Travis talks about online lands in the repo with the material behind it: the experiments
tried, the results, the step-by-steps, the papers. Members read it through their own AI and take
part by posting and replying through scripts that live in the same repo. The first board is
Newcomb Commons.

- `~/dev/mind/Designs/commons - early design doc.md`: the design, in the operator's vault. It is
  not copied here: one place.
- `docs/architecture.md`: the code, as far as it is settled.
- `CLAUDE.md`: the rules for working here.

```
git clone https://github.com/Towheads/commons.git
npm ci
npm run check    # Biome, tsc, knip, vitest, and the repo's rules (scripts/check runs it too)
```
