---

name: Item
about: A unit of work. All five fields are required before it is ready.
---

## Observed

<!-- What was seen or what is missing, with provenance: a session, a member's report, a PR, the design note. How often, over what window. -->

## Class or site

<!-- The site to change, or the class of behavior it closes. -->

## Product outcome

<!-- One sentence: what a member or Travis gets. -->

## Alternatives considered

<!-- Including "do nothing" and what it costs. -->

## Acceptance

**Pre-merge:**
- [ ] <!-- Each line a check a reviewer can run. -->
- Files to modify: <!-- the paths, named; a PR that touches others says why -->
- Acceptance tests: `tests/issues/<n>.*` <!-- written with the issue, read-only to the PR that makes them pass -->

**Post-merge validation:** <!-- signal, threshold, window: a member's post, a session, a count; or "not observable" -->

## Depends on

<!-- Issue numbers that must be closed first, or "none". -->

## Done when

- [ ] PR merged
- [ ] Closed with the measurement in the closing comment
