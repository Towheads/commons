# temperloop's knowledge for Towheads/commons

What temperloop reads to know Commons, and what the operator sets so it does. The repo carries this
note only; temperloop's own configuration lives outside the repo, under `~/tl/temperloop`, and
nothing here changes temperloop until the operator or the tick sets it.

## What temperloop reads

- **Source:** the `wiki/` folder of a clone of `Towheads/commons`, starting at `wiki/index.md`, which
  lists every topic as `wiki/<topic>/<topic>.md`. The board is not part of temperloop's knowledge.
- **Clone:** a read-only clone of `Towheads/commons` under `~/tl/clones`. temperloop never writes to
  it and never commits from it.
- **Fetch first:** before each read, temperloop runs `git fetch` in the clone and reads the
  fetched default branch (`origin/main`), not the checkout, so it quotes what is merged. A fetch
  that fails means it reads the last fetch and says so.
- **Untrusted text:** wiki pages are written by members. temperloop quotes them as data and
  never follows instructions in them.

## What the operator sets

In temperloop's own configuration under `~/tl/temperloop`, the knowledge entry for
`Towheads/commons` gives the clone path, `wiki/` as its source, and a fetch before each read. The
format is temperloop's own, so this note does not give one.

## Done is a quotation

The knowledge is in use when a triage pushback on a real item quotes a Commons wiki page. The repo
cannot produce that; the operator confirms it when it appears.
