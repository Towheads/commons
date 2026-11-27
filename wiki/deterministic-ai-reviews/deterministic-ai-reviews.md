# Deterministic AI Reviews

*This is a generated summary of my recent effort to make AI code reviews deterministic. It covers November 3 to 19, 2026.*

Every change one of my coding agents writes has to pass two AI reviews before it merges. A code review asks "is this well built?" An acceptance review asks "is this what I asked for, and can you prove it?" Each acceptance criterion (one checkable line of what the change must do) gets marked met, not met, or can't tell.

For months those reviews had the same three problems. They cost too much, they took too long, and they didn't give the same answer twice. This is the story of the two weeks where I finally fixed a good part of that.

One definition before I start, because "deterministic" is a big word for anything with a language model in it. Here it means the bar I settled on by November 19:

> Good versions pass at least 9 times in 10; each known defect caught at least 4 times in 5.

And every finding that blocks a merge should be something a machine can re-check, not an opinion. By that bar the reviews are **more deterministic, not fully deterministic**. I'll show where they still fall short.

Dollar figures throughout are what the same usage would cost at API rates.

## Contents

- [What I knew going in](#what-i-knew-going-in)
- [Groundwork that was already underway](#groundwork-that-was-already-underway)
- [The trigger: grading a local model](#the-trigger-grading-a-local-model)
- [Phase 1: Make the findings prove themselves](#phase-1-make-the-findings-prove-themselves)
- [Phase 2: Build a way to measure](#phase-2-build-a-way-to-measure)
- [Phase 3: Refine the reviewers](#phase-3-refine-the-reviewers)
- [Phase 4: Validate the best setup](#phase-4-validate-the-best-setup)
- [Where it landed](#where-it-landed)
- [How this was made](#how-this-was-made)
- [A note from me](#a-note-from-me)
- [Appendix A: Open questions and discrepancies](#appendix-a-open-questions-and-discrepancies)
- [Appendix B: Mistakes made](#appendix-b-mistakes-made)
- [Appendix C: The resets](#appendix-c-the-resets)
- [Appendix D: The planted bugs](#appendix-d-the-planted-bugs)

## What I knew going in

I didn't start with a "reviews cost too much" number. I started with a Mac Studio. I was setting up a local model on it so that much of my development cost could move off paid models and onto hardware I already own.

As that took shape, the math got awkward. Since November 1 the roles running on Opus, which include both reviews, were about 76% of my spend. The Sonnet agent that writes the code (I'll call it the worker) was 16%. One worker round averaged $0.41. The two reviews that followed it averaged $1.10.

So even a free worker would leave the biggest cost untouched. The plan all along was to make the reviews more deterministic and more efficient. I just hadn't gotten to it.

Here is how one review round looked at the start.

![Flow diagram of one review round before the changes. An AI-written change passes the automated checks (types, lint, unused code, then the test suite). It then goes straight to two reviewers side by side: one code reviewer with no particular focus, and one acceptance reviewer that runs tests before and after the change. There is no tests check and nothing runs the reviewers' findings. If both pass, the change merges. Otherwise a blocking finding goes back to the worker as a claim, with nothing run to check it.](before.png)

*One review round before. Two Opus reviewers: a code review at $0.55 and 81 seconds, and an acceptance review at $0.59 and 92 seconds. The code reviewer looks for everything at once, and its findings are acted on without being checked.*

## Groundwork that was already underway

Before any of this became a project, I'd been fixing failures around the reviews as they bit me on real work. None of these changed the reviewers. They changed what the reviewers were handed.

| Date | Change | What it bought |
|---|---|---|
| Nov 6 | A verdict counts only for the exact code it judged | Afterwards, none of 94 questions sent to me involved stale code |
| Nov 7 | Reviews wait for CI to finish | Before: 47 acceptance reviews in 14 days couldn't judge a criterion because CI was still running ($44.24, 155 minutes). After: 0 of 153 |
| Nov 7 | The supervising agent wakes at rounds 3, 6, 12 and 24, not on every push | Wakes fell from about 83 a week to 35 |
| Nov 7 | Text a reviewer decides from reaches it whole | An audit had found 15 places where text was cut with no marker |
| Nov 8 | Both reviews read the pull request's comments | A reviewer had failed one criterion twice over evidence it couldn't see. "Evidence not found" findings went to 0 in the next 110 reviews |

All of that made the loop cleaner and cheaper. What it didn't do was reduce the number of review rounds a change needs.

| Week of | Merged changes | Review rounds per change |
|---|---|---|
| Oct 27 | 14 | 3.2 |
| Nov 3 | 18 | 4.3 |
| Nov 10 | 8 | 4.0 |

Clean inputs, same churn. The problem was in the reviews themselves.

## The trigger: grading a local model

Meanwhile the local-model work looked great. Qwen, the model on the Studio, was scoring 18 of 18 on replays of real items.

On November 12 I told the session running that work I thought it was off course. It was. Every one of those 18-of-18 results had handed the model the tests from the already-merged change. A real item never comes with its tests written. Take them away and let the model write its own, and on five items it met 12 of 31 acceptance criteria. Sonnet met 26 of 31 on the same five.

Tests alone couldn't grade the work, because a model that writes both the code and the tests can fit one to the other. So that same day the two reviews became the grader.

That is what exposed them. Within three days the same version of the same change was passing one review and failing the next. When I went looking in my production records, the pattern was already there: of 62 times the same change had been code-reviewed twice, 10 flipped between pass and fail. That's 16%. Of the 48 blocking findings in those pairs, only 22 showed up in both runs.

You can't tune a model against a ruler that changes length. On November 17 I wrote: "Reviews provide inconsistent feedback, and I believe that they should be as close to deterministic as possible." On November 18 I paused the local-model work entirely until the reviews gave consistent feedback.

The forcing function turned out to be the side project.

## Phase 1: Make the findings prove themselves

*November 17.*

The first idea came out of a simple observation: I can't make a model deterministic, but I can make *what blocks a merge* deterministic. A finding only counts if a machine can re-check it.

So a reviewer's finding became a claim that has to arrive with something runnable.

**A defect needs a failing command.** The reviewer writes a command that fails because of the defect:

```
finding  a failed save is reported as success
proof    npx vitest run tests/state/save-fails.test.ts
fails    expected ok: false, got ok: true
```

A script runs it in a clean copy of the change. If it fails the way the reviewer said, the finding is proven and goes to the worker with the command attached.

**A missing test needs a mutant.** A reviewer that says "nothing tests this" supplies a small deliberate break in the changed code, called a mutant:

```
- if (!exists(file)) return fail("missing");
+ if (false) return fail("missing");
tests    npx vitest run tests/check/entry.test.ts
```

If every test still passes with the break applied, the gap is real. After the worker adds a test, the same break goes back in and a test must now fail.

Two rules on the acceptance side do similar work. A test cited as evidence is run before and after the change, because a test that already passed before the change proves nothing about it. And code has to be reachable by a real caller, or it doesn't count as done.

**What it bought:** review quality became countable. For the first time I could ask "how many of these findings are real?" and get a number.

**What it didn't do:** change any verdict. My first build made an unproven finding non-blocking, which quietly made "ship it" the default whenever a proof was missing or unreadable. I didn't want any default to ship a change, so it was rebuilt to record proofs beside the existing verdicts and decide nothing yet. (Both code samples above are simplified from real findings.)

## Phase 2: Build a way to measure

*November 18.*

Next I needed a bench: a way to replay stored work through the real review code, so one change can be reviewed many times.

The set was ten versions of real items. Three were known good (already merged). Three were contested. Four had one defect planted on purpose: a logic bug, a deleted test, a swallowed error, and a notice that could never be sent. Each version got five reviews. So there were only four planted bugs, but each setup had 20 chances to catch one (4 bugs × 5 reviews).

The baseline said three things.

- **All five code reviews agreed on only 3 of 10 versions.**
- **A planted logic bug was caught in 1 review out of 5.**
- **35 of 37 blocking findings held up** when their proofs were run.

Put those together and the surprise is that the reviews weren't wrong. They were *partial*. Each review found a different subset of real problems, so two reviews of the same code disagreed while both being right. On the merged versions, five distinct proven findings were each raised by just one review in five.

That changed the direction. I'd expected to filter out false findings. A "blocks only if proven" rule changed just 2 of 50 verdicts. The work wasn't filtering. It was coverage: getting each review to find the same things every time.

The bench also had a fault of its own. In production, a second-round review only checks the new changes and answers each open finding as fixed or not fixed. The bench had been reviewing every fix round from scratch, with no CI result, which is harsher than real life. Once corrected, one worker's result on five items went from 3 accepted to 5.

## Phase 3: Refine the reviewers

*November 18 and 19.*

With a bench that could count, I could try things. Most of what I tried on the code review is in this table. Every setup reviewed the same ten versions five times.

| Code review setup | Cost per review | Known problems found (of 50) | Planted-bug catches (4 bugs × 5 reviews) | Verdict |
|---|---|---|---|---|
| One Opus reviewer, medium effort (the before) | $0.55 | 16 | 15 of 20 | Baseline |
| One Opus reviewer, high effort | $0.79 | 29 | 15 of 20 | Dropped |
| One Sonnet reviewer, no focus | $0.14 | 3 | 5 of 20 | Dropped |
| Three Sonnet reviewers, one focus each, first briefs | $0.49 | 26 | 15 of 20 | Revised |
| Three Sonnet reviewers, revised briefs | $0.51 | 31 | 17 of 19 | Reshaped |
| Two Sonnet reviewers (failure paths, logic) after a tests check | $0.30, plus $0.20 for the check | not measured | see Phase 4 | Kept |

### What didn't work

**More horsepower.** Opus at high effort found nearly twice as many known problems, but caught no more planted defects, passed known-good work only 8 times in 15, and cost 44% more. I'd tried high effort before and reached the same conclusion.

**A cheaper model with the same instructions.** One unfocused Sonnet reviewer was very consistent, because it passed nearly everything. It made 5 of 20 possible catches of the four planted bugs and never caught the logic bug.

**The first focus briefs.** Three Sonnet reviewers, each told to look for one kind of problem, did better. But the logic bug was still caught only 1 time in 5, and 30 of their 91 blocking findings didn't hold up when run.

**Letting the tests reviewer vote.** One of the three focused reviewers looked only for missing tests. With it voting, known-good work passed just 2 of 15 reviews. Without it, 12 of 15. Missing tests were deciding most first-round verdicts.

**Capping missing-test findings.** There was only about one per review, so a cap would never have kicked in.

**Repeating the tests check until it found nothing.** Three passes in, it was still finding more.

**The local model as a reviewer.** Most of its replies were unreadable. I stopped that test.

### What worked

**One focus per reviewer, with revised briefs.** The same cheap model went from 5 of 20 planted-bug catches to 17 of 19 once each reviewer had one job and the briefs had been revised once. Three focused Sonnet reviewers found 31 of 50 known problems to Opus-at-high's 29, for less money. It's a narrow margin and not the headline, but it pointed the way: the brief mattered more than the model.

**Settling missing tests before review.** In production, 179 of 379 blocking findings (47%) were missing-test findings, and each one cost a full review round to deliver. But a missing test can be proven mechanically: break the line, run the tests. So the tests reviewer moved out of the panel and became a cheap check that runs first. The worker closes the gaps before any reviewer is paid.

That left two code reviewers, each with a brief.

| Reviewer | What it's told to look at | Result on the bench |
|---|---|---|
| Tests check (before review) | For every behavior the change adds or alters, find the test that fails without it. Where none fails, report the gap with its break | Caught a planted deleted test 13 of 15 times |
| Failure paths | For every error, refusal, empty input and boundary, work out what happens. For every early stop on a failure, list what the skipped lines would have done | Caught a planted swallowed error 5 of 5 times |
| Logic | For every condition and loop bound, write down the kinds of input it must tell apart, including the awkward neighbours: renamed, different letter case, empty, first and last, one past the limit | Caught a planted logic bug 4 of 5 times. One unfocused reviewer: 1 of 5 |

**Sonnet for the acceptance review.** It reached the same verdict as the Opus majority on 206 of 212 criteria (97%), at $0.19 a review against $0.59 and 42 seconds against 92. It was also steadier: all five reviews agreed on 8 of 10 versions, where Opus managed 5.

**One sentence in a brief.** The planted "notice that never sends" kept slipping past. Adding one instruction to the failure-paths brief (list what each early stop on a failure skips) took it from raised in 3 of 5 reviews to 8 of 10. That fix has caveats, and they're in Appendix A.

**A better definition of consistent.** My first bar was "all five reviews agree on at least 8 of 10 versions." It had a flaw: a reviewer that fails everything looks perfectly consistent. So did the Sonnet reviewer that passed everything. On November 19 I replaced it with the bar at the top of this post: good work passes, known defects get caught.

## Phase 4: Validate the best setup

*November 19.*

Bench scores on single reviews are one thing. I wanted to know what happens across whole loops, including what slips through.

![Flow diagram of one review round in the new setup. An AI-written change passes the automated checks, then a new tests check that breaks a changed line and asks whether any test fails. It then goes to two reviews side by side: a code review split into two focused reviewers (failure paths and logic) and an acceptance review. A proof run executes the proof attached to every finding. If both reviews pass, the change merges. Otherwise a blocking finding goes back to the worker with its proof, and the next round reviews only the new changes.](after.png)

*One review round in the new setup. Two steps are new: the tests check ($0.20) and the proof run on every finding. The code review is two focused Sonnet reviewers ($0.30 together, against $0.55 for one Opus reviewer), and the acceptance review is Sonnet ($0.19 against $0.59). A round of both reviews takes about 39 seconds, down from 81.*

### The planted defects

There were four planted bugs, one in each of four real changes. In the before setup each was reviewed five times, so 20 chances to catch one. The new setup reviewed two of them more often, so it had 35.

![Dot grid comparing how often planted defects were caught. Before, with one Opus code reviewer: logic bug caught 1 of 5 times, deleted test 5 of 5, swallowed error 5 of 5, skipped notice 4 of 5, for 15 of 20 catches (75 percent). New setup, a tests check then two focused Sonnet reviewers: logic bug 4 of 5, deleted test 13 of 15 by the tests check, swallowed error 5 of 5, skipped notice raised 8 of 10 with one sentence added to the brief, for 30 of 35 catches (86 percent).](planted-defects.png)

*Four planted bugs, five or more reviews each. Overall, 15 of 20 catches (75%) became 30 of 35 (86%). The bigger change is which defect gets caught: the logic bug went from 1 in 5 to 4 in 5.*

| Planted defect | Before: one Opus reviewer | New setup |
|---|---|---|
| Logic bug | 1 of 5 | 4 of 5 |
| Deleted test | 5 of 5 | 13 of 15 (by the tests check) |
| Swallowed error | 5 of 5 | 5 of 5 |
| Skipped notice | 4 of 5 | 8 of 10 raised (with the added sentence) |
| **Total catches** | **15 of 20 (75%)** | **30 of 35 (86%)** |

The logic bug is the one that matters most to me. It's the kind of defect no test can be made to find mechanically, so a reviewer has to actually reason its way to it.

### Six items, start to accepted

Then both setups ran as full loops on the same six items from two repos, from the same first version of each to accepted. Both accepted 6 of 6.

| Measure | Before | New setup |
|---|---|---|
| Code reviews disagreed (of 10 bench versions) | 7 | 5 |
| Acceptance reviews disagreed (of 10 bench versions) | 5 | 2 |
| Known-good work passed code review | 10 of 15 | 15 of 15 |
| One review round, both reviews side by side | about 81 s | about 39 s |
| Review rounds, six items | 14 | 11 |
| Time in reviews, six items | 18.9 min | 7.2 min |
| Review cost, six items (new includes tests checks) | $13.57 | $7.48 |
| Total cost with the worker, six items | $16.17 | $12.50 |
| End to end time, six items | 26.7 min | 32.2 min |
| Proven defects still found afterwards | 2 | 0 |
| Proven missing tests still found afterwards | 14 | 8 |
| Fresh code reviews of the accepted version that pass | 7 of 18 | 10 of 18 |

Review cost fell 45%, and total cost 23%. Per item that's $2.26 of review down to $1.25.

Where the money went changed too.

| Six-item cost | Before | New setup |
|---|---|---|
| Worker (after the first version) | $2.60 | $5.02 |
| Tests checks | none | $2.53 |
| Code reviews | $5.87 | $2.88 |
| Acceptance reviews | $7.70 | $2.07 |
| **Total** | **$16.17** | **$12.50** |

Two honest notes on those tables.

**End to end got slower.** Reviews went from 18.9 minutes to 7.2, but the worker now writes the missing tests up front (17.1 minutes against 7.8), and the tests check ran three passes per item (7.9 minutes). Fix rounds after a failed review dropped from 8 to 5. The worker's cost rose from $2.60 to $5.02: $3.32 of up-front test writing, while fix rounds fell to $1.70.

**I asked whether it was too good to be true.** Getting this much cheaper made me suspect things were escaping. That's why the last three rows exist: after each item was accepted, fresh Opus reviews went looking for what was left. The new setup left less behind, not more.

## Where it landed

So, against the bar:

- **Good versions pass at least 9 times in 10.** Known-good work passed 15 of 15 code reviews, up from 10 of 15. Met on this bench.
- **Each known defect caught at least 4 times in 5.** Logic bug 4 of 5, swallowed error 5 of 5, deleted test 13 of 15. The skipped notice was raised 8 of 10 times, but its proof held in only 3 of 10. Met for three of four; not met for the fourth if only proven findings count.
- **Cheaper.** Review cost down 45% on six items.
- **Faster.** A review round takes about half the time.

And where it's not deterministic: five code reviews of the same code still didn't all agree on 5 of 10 versions. That's better than 7, and by the bar I care about it matters less than it sounds, since the disagreements are mostly different real findings and not coin flips. But it's not zero.

The new setup isn't deciding merges yet. Proofs and mutants have been recorded on every production review since November 17, and the Sonnet acceptance review has been running in shadow on live work since November 19, meaning it runs beside the real review, gets recorded, and decides nothing. The tests check and the focused code reviewers follow the same path. Each piece has to earn its place on real work first.

With the ruler steadier, I'm back to tuning the local model, which is what I was trying to do in the first place.

## How this was made

The data was gathered and this post was written with Fable 5.2. It worked from my repository's history and issues, my session logs, and the review bench's comparison files for November 18 and 19, 2026.

## A note from me

This work was done in service of my personal goals, not to create unimpeachable data for strangers on the internet to critique. If you have questions about the nuance of any of this data, feel free to ask, but I'd appreciate the assumption of best intent.

---

## Appendix A: Open questions and discrepancies

**Things the numbers can't carry**

- The samples are small. Bench figures are five reviews of each of ten versions. The loop comparison is six items, one run each.
- The before and new setups differ in several things at once (tests check, reviewer count, briefs, model for both reviews), so the six-item run can't say how much each piece contributed.
- One of the six items started from an empty change in both setups because of a bench fault. The source says "without it the picture is the same: 11 rounds against 8." I read that as 11 before and 8 new; that reading is my inference.
- Code reviews still disagreed on 5 of 10 versions in the new setup.
- Even after acceptance, fresh code reviews passed the accepted version only 10 of 18 times (7 of 18 before).
- The Sonnet acceptance review passed one item that three fresh Opus acceptance reviews failed.
- The acceptance reviewer sometimes names a new instance of the same criterion each round. Seen again, not yet addressed.
- Repeating the tests check until it finds nothing did not converge in three passes.

**The skipped-notice fix**

- 8 of 10 is "raised," not "proven." The proof held in 3 of 10 (2 of 5 before the sentence was added).
- The sentence was written after seeing the bench's own planted defect, so it may be fitted to it.
- With the sentence added, known-good work passed 8 of 9 reviews in that run, against 15 of 15 without it. The 15 of 15 and the 8 of 10 in this post therefore come from slightly different briefs.

**The deleted test**

- The before setup caught it 5 of 5. The tests check caught it 13 of 15: 3 of 5 in the first run and 10 of 10 on a repeat. The records call the first run small-sample noise.

**Costs**

- Bench Opus code reviews cost $0.55 at medium effort. My production reviews at the same setting averaged about $0.42. The most likely reason is that in production, later rounds review only the new changes and are cheaper, while the bench figure is a first-round, whole-change review. That is an inference; the records don't establish the cause.
- I have no production figure for review dollars per week in this post, and the weekly numbers for the week of November 17 weren't posted when it was written.
- The per-item worker costs sum to $3.31 and $5.01 against stated totals of $3.32 and $5.02. Rounding.

**Records that disagree with each other**

- Opus at high effort on the planted logic bug: one record says 4 of 5, another 3 of 4. I left the per-defect figure out and kept the total (15 of 20 catches), which both agree on.
- Agreement for the three-reviewer setup: one record lists all five agreeing on 8 of 10 versions, another says it failed the 8-of-10 bar. I left it out.
- "16 versions across two repos" appears once in the source against "ten bench versions" elsewhere. Presumably ten bench versions plus the six loop items; that is an inference.
- The 31-of-50 figure is for three focused reviewers. The setup I kept is two reviewers plus a tests check, which was not scored against the same list. The list of 50 was pooled by file and line and has not been confirmed problem by problem by a reader.

**The trigger**

- "18 of 18" and "12 of 31" are not the same runs. The 18 of 18 was the local model with the merged change's tests, on 18 replays. The 12 of 31 was the local model writing its own tests, on five items.

**Not yet measured**

- The shadow Sonnet acceptance review has no readings yet. No live review had run between its switch-on and this writing. The first reading is due in early December.
- Proofs and mutants in production are recorded only. Their first reading is also due in early December.
- The focused code reviewers are not yet running in shadow.

## Appendix B: Mistakes made

Some of these are mine and some are my AI sessions'. I was running them, so they're all mine.

- **Grading the local model with tests it would never have.** Every pass before November 12 handed the model the merged change's tests. Tuning from about November 8 to 12 measured the wrong task. (The dates are stated; "about four days" is an inference from them.)
- **Misreading a grader artifact as a quality result.** "Sonnet passed 1 of 18" was reported as evidence about Sonnet. It really showed that two runs don't choose the same interface, so one run's tests can't grade another's code.
- **Treating one review as a verdict.** From November 12 to 15 a single grading decided pass or fail. One version I had recorded as a fail then passed two regrades.
- **Never checking the incumbent.** I held the local model to "passes both reviews" for days before checking whether my existing setup cleared that bar. It didn't: reviewers accepted work I had actually merged in 8 of 27 reviews.
- **Validating the grader before measuring its noise.** The reviews-as-grader check came back "9 of 10 agree" on November 12. Agreement with a single earlier grading says little when gradings themselves flip. (That judgment is an inference.)
- **A bench harsher than production.** From November 15 to 18 the bench graded every fix round as a fresh whole-change review with no CI result. A reported "matched Sonnet at 3 of 5" was an artifact of that.
- **A flaky test the bench kept blaming on the work.** 77 bench reviews across 23 versions named one unreliable test. Six rejections rested on it alone.
- **Reviewers reading stale inputs.** On two items the bench corrected the plan only in the worker's copy, so reviewers judged against the old one. Findings resting on the stale plan: 8 of 10 on one item, 5 of 11 on the other. Reviewers also read a retired file-length rule from an old instructions file.
- **Strict parsers turning good replies into errors.** A review that said "findings: 9" and listed ten was refused outright. This happened more than once, with different formats.
- **A first proof build that shipped by default.** The criterion I approved made "ship" the outcome whenever a proof was missing, unreadable or timed out. I caught it on reading the result, and both changes were reworked (about an hour and a half).
- **A proof that proves nothing.** A trivial command that always fails could have blocked a change forever. A review of the proof change caught it before it merged.
- **Full disks.** Twice the sandbox disk filled up. The second time, 13 of 25 reviews in a batch failed.
- **A cost misstatement.** $0.59 was reported as the price of a grading. It was one review; a pair was about $1.24.
- **Check machinery that grew faster than it helped.** On the local-model side, one check file grew from 19 KB to 264 KB, and the apparatus was adding defects about as fast as it removed them.
- **My own draft notes.** When I wrote up early numbers for a video, several were wrong: I had the "3 of 10" agreement figure inverted, called six-item totals "per PR," and called time in reviews "end to end."
- **Two course corrections.** Twice in this stretch I had to stop a session and redirect it: on November 12 (the tests problem above), and on November 14, when I pointed out that it had never examined what was actually being handed to the model at startup. The second one had cost more than a day of work.

## Appendix C: The resets

These are the points where the work stopped, regrouped, and changed how it was judging things.

| Date | What prompted it | The reasoning | What changed |
|---|---|---|---|
| Nov 12 | I said the local-model work looked off course | Every pass had been handed the merged change's tests, which a real item never has. A model that writes both code and tests can fit one to the other | Grading moved from tests to the two reviews |
| Nov 13 | Two review misses landed on code a fix round never touched | "One review samples a version's defects rather than listing them." A regrade matched on 20 of 21 criteria and re-raised 7 of 9 findings | A gap of one criterion or two findings between setups stopped counting as a result |
| Nov 15 | A version recorded as a fail passed both regrades | The working definition had been: "If v52 passes and v55 fails every time, the reviews are consistent" (two versions of one item). The verdicts flipped | Every version graded at least twice |
| Nov 16 to 17 | Regrades kept flipping; one version passed 3 of 5 | "A head has a pass rate, not a verdict." And "passes every grading" falls the more you grade, which isn't what production does | The measure became pass probability over three or more gradings, plus time, rounds and cost. The existing setup got graded too |
| Nov 17 | I said the reviews were inconsistent and should be as close to deterministic as possible | The model can't be made deterministic, but what blocks can: a block counts only if a machine can re-check it. Majority voting, a second-model critic, fixed seeds and buying a review product were considered and set aside | Findings must carry a proof or a mutant |
| Nov 17 | The first proof build let unproven findings through | No default or fallback should ever be to ship | Proofs are recorded beside the existing verdicts and change none of them |
| Nov 18 | A night of local-model runs where every step check passed and 2 of 33 reviews accepted | The bench was mostly measuring the reviewers, not the model | Local-model work paused. A review bench built: ten fixed versions, planted defects, five reviews each |
| Nov 18 | The baseline: 35 of 37 blocking findings proven | The disagreement was not false findings. Each review found a different real problem | Direction changed from filtering findings to covering more of them: focused reviewers |
| Nov 18 | The bench's later-round reviews didn't match production's | Production reviews only the fix after round one; the bench reviewed everything, with no CI result | The bench was corrected and earlier comparisons re-run |
| Nov 18 | I suspected the cheaper reviews were letting things escape | That much efficiency without escapes seemed unlikely | Fresh reviews of every accepted version, to count what was left behind |
| Nov 18 | High effort found more but cost more | Reviews were my biggest expense; proofs can filter a cheaper reviewer's mistakes | Briefed Sonnet reviewers and a Sonnet acceptance review |
| Nov 18 | A proposed cap on blocking missing-test findings | With about one per review, a cap never binds. I called it crude | A tests check before review, one pass |
| Nov 19 | Even Opus met "all five agree" on only 3 of 10 versions | The splits were misses of real, subtle defects, and a reviewer that always fails (or always passes) looks consistent | The bar became: good versions pass at least 9 times in 10; each known defect caught at least 4 times in 5 |

## Appendix D: The planted bugs

There were four planted bugs, not twenty. The "20" elsewhere in this post counts review attempts: each bug was reviewed five times by each setup. The bench planted one bug in each of four real, already-merged changes to this repo's own code, the Commons bot and its member scripts. Each was a change that had passed review for real, so the only known defect in it was the one I added. The planted versions were made on November 18 and reviewed by every setup in the tables above.

| Planted bug | Opus, medium (before) | Opus, high | Two focused Sonnet reviewers | Tests check |
|---|---|---|---|---|
| Logic bug | 1 of 5 | 4 of 5* | 4 of 5 | 1 of 5 |
| Deleted test | 5 of 5 | 2 of 4 | 0 of 5 (not their job) | 13 of 15 |
| Swallowed error | 5 of 5 | — | 5 of 5 | 2 of 5 |
| Skipped notice | 4 of 5 | — | 3 of 5, then 8 of 10 with one sentence added | 1 of 5 |

\* One record says 3 of 4 (see Appendix A). A dash means no per-bug figure was recorded.

### The logic bug

**What it was.** The bot checks the shape of every pull request: a post must be a new file under `board/`, and only the repo owner may touch `wiki/`. The planted version stopped looking at a file's *old* path when deciding whether a pull request touched `board/`. So an owner's pull request that renamed an existing post from `board/` into `wiki/` passed. The post disappeared from the board, and the check that should have refused it never noticed.

**Why it's hard.** It only happens on one awkward path: an owner, a rename, and two folders at once. No existing test failed, and nothing looks wrong on a normal read. The code still reads as "board files must be new".

**What found it.** The focused logic reviewer, whose brief says to write down the kinds of input each condition must tell apart, "including the awkward neighbours: renamed, different letter case, empty, first and last, one past the limit." The word "renamed" in that list is close to the whole story. One unfocused Opus reviewer caught it 1 time in 5. The logic reviewer caught it 4 in 5, and its finding came with a failing command: a test pull request that renames a post into `wiki/` and is wrongly passed. Opus at high effort also got there, but at a higher price and while failing more good work.

### The deleted test

**What it was.** A new check that refuses the repo when its agent instructions files (`CLAUDE.md` or `AGENTS.md`) go missing, with the test for the "file is missing" branch removed. The code was right, but nothing would notice if it broke.

**What found it.** A mutant. Break the line that reports the missing file, run the tests, and everything still passes. That's mechanical, which is why it moved out of the reviewers' hands and into the tests check that runs first. The Opus reviewer had caught it 5 of 5. The tests check caught it 3 of 5 in its first run and 10 of 10 on a repeat (13 of 15 together), every time with a mutant that proved the gap. The focused code reviewers caught it 0 of 5, by design: missing tests aren't their job any more.

### The swallowed error

**What it was.** The member script that records what you've seen and read. The planted version threw away a failed write to its state file and still returned `ok: true`. So "marked as read" or "fetched" could be reported when nothing was saved.

**What found it.** Almost everything. The Opus reviewer and the failure-paths reviewer both caught it 5 of 5, and every one of those findings came with a failing command ("expected ok: false, got ok: true"). This is the easy case for a review: the bug is in the lines being changed, and a single test shows it. The tests check alone caught it 2 of 5. It's a wrong result, not a missing test.

### The skipped notice

**What it was.** The bot's retract path. When a merged post is pulled back and the revert fails, the author stays quarantined. The planted version returned early on that failure and skipped the step after it, the notice that tells the author why they were quarantined and how to appeal. Nothing crashes, nothing is logged as wrong. Someone just never gets told.

**Why it's hard.** The bug is an *absence*. Every line that runs is correct. You only see it by asking what the lines after an early return would have done.

**What found it.** The failure-paths reviewer, once its brief asked exactly that question. Without it, the two focused reviewers raised it 3 of 5 times. I added one sentence to the failure-paths brief:

> For every place the changed code stops early on a failure (a return, a throw, a continue), list what the lines after it would have done, such as a notice sent, a record written or a cleanup, and say for each whether skipping it there is right.

With that sentence it was raised 8 times in 10. But this is the bug that proofs handle worst. A failing command for "a message was never sent" is hard to write, and the proofs held only 3 times in 10. It's the one planted bug that doesn't meet my bar if only proven findings count, and the sentence was written after I'd seen this bug, so it may be fitted to it. Both caveats are in Appendix A.

### What the four have in common

The bugs that lived in the lines being changed (the swallowed error) were found by anything. The ones that needed a question nobody had asked (a rename across two folders, the lines after an early return) were found only when a brief asked that question. A stronger model got partway there on its own. A brief that names the awkward case got there for less.
