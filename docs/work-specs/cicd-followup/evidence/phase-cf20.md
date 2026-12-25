# Phase cf20: measured outcomes, and the close of the run

Plan run #1967 (cicd-followup), phase cf20, with the outcomes of cf18 and cf19. Written on
2026-12-26 (Helsinki time). Evidence only: it changes no workflow, test, check or limit.

## Outcome

**The run ends with its speed goal not met.** Landing a change is more reliable and costs fewer
runner-minutes on average than in early November, but the required checks take longer.

| Question | Answer |
| --- | --- |
| Are the required checks faster? | No, slower. Median 13.5 to 15.1 minutes over all merges; by group 6.5 to 11.0 (`none`) and 14.7 to 21.9 (`cap+cfg`) |
| Does a merge cost less? | On average yes: 604 to 436 runner-minutes. Not for one comparable change: the difference is fewer pushes per pull request and fewer full runs on `main` |
| Fewer flaky failures? | Yes: merges with a fail-then-pass job went from 5 of 34 to 2 of 145 |
| May the catalog tests be narrowed (cf18, cf19)? | No. The audit is not clean, so full testing before each merge stays |
| Do the review stopping rules save time (cf21)? | Unknown. Three rows, against the 25 the method needs |

## Acceptance, verbatim

(a) Before and after merge turnaround and CI cost with sample sizes, using cf03's comparability rule
and spread; change in flaky failures and reruns (M4) with sample sizes. (b) Which cicd-improvement
and cicd-followup criteria now pass and which stay open. (c) The next highest-impact optimization
supported by measurements.

## 1. Data

- **After side:** every merge to `main` from 2026-12-19T00:00Z to 2026-12-23T00:00Z, 145 merges,
  read with cf03's collector and scored with cf03's definitions, groups and quantiles, unchanged.
- **Before sides:** cf03's own records. B is before the cicd-improvement landings (122 merges), A is
  after them (34 merges, early November).
- **23 to 25 December is left out on purpose.** Many more changes than usual landed at once on those
  days and jobs waited for runners, so they do not describe normal work.
- **What the comparison can say.** 33 of the 145 merges changed how CI runs, and many more did
  between November and December. These figures therefore show where CI stands now. They do not
  credit or blame one change. The after window is four days.

## 2. (a) Turnaround and cost

Minutes. M1 is the time from a pull request's run to its passed gate, M2 the merge queue's wait and
execution, M3 the runner-minutes per merge (phase-cf03.md, sections 1 and 2).

| All merges | n | M1 median / p95 | M2 wait median / p95 | M2 execution median / p95 | M3 median / p95 / mean |
| --- | ---: | --- | --- | --- | --- |
| B, October | 122 | 5.9 / 11.9 | 0.7 / 0.7 | 5.8 / 11.6 | 272 / 1,848 / 615 |
| A, early November | 34 | 13.5 / 18.5 | 0.7 / 0.7 | 6.6 / 13.3 | 450 / 1,942 / 604 |
| December | 145 | 15.1 / 29.8 | 0.6 / 3.0 | 12.3 / 16.1 | 355 / 869 / 436 |

Comparable changes, against cf03's spread and minimum sample per side. "Slower" and "dearer" mean a
median higher by more than the spread, with enough merges on both sides.

| Group | Before (n) | December (n) | Metric | Before | December | Spread | Result |
| --- | --- | --- | --- | ---: | ---: | ---: | --- |
| none | A (9) | 53 | M1 | 6.5 | 11.0 | 1.19 | slower |
| none | B (68) | 53 | M1 | 5.2 | 11.0 | 1.19 | slower |
| none | B (68) | 53 | M2 execution | 5.2 | 10.8 | 0.93 | slower |
| none | B (68) | 53 | M3 | 252 | 333 | 16.75 | dearer |
| cap+cfg | A (16) | 58 | M1 | 14.7 | 21.9 | 1.04 | slower |
| cap+cfg | A (16) | 58 | M2 execution | 11.7 | 13.4 | 0.62 | slower |
| cap+cfg | A (16) | 58 | M3 | 726 | 599 | 290.26 | within the spread, no claim |

M2 waiting did not change beyond noise in the median (0.6 to 0.7). Its p95 rose to 3.0 minutes. The
other groups have too few merges on a before side for cf03's rule (`small` 3, `small+cfg` 4,
`none+cfg` 2 on A); in December they had 12, 5 and 16.

**Why it is slower.**

- For large changes the gate waits for the configured tests, the ones that run against a real
  database. On `cap+cfg` that verdict arrived at 14.4 minutes in November and about 21.5 in December.
  This chain decides the time on 48% of pull request runs.
- For small changes the gate waits for the Build job. It ended at 6.2 minutes in November, at 11.4 in
  December up to 22 December 06:36Z, and at 8.8 after the command line tool's steps moved to
  another job (7209a32). `none` M1 went from 11.3 (n 29) to 9.8 (n 24) at that point: 1.5 minutes,
  above the 1.19 spread. Other landings fell in between, so this is an observation, not a claim.

**Where the average cost went.** Mean runner-minutes per merge, A to December:

| Part | A | December |
| --- | ---: | ---: |
| Pull request runs, ci.yml | 275.9 | 132.9 |
| Merge queue, ci.yml | 56.6 | 59.0 |
| Push to `main`, ci.yml | 187.3 | 144.5 |
| Push to `main`, configured suite | 51.7 | 65.5 |
| All, with the smaller parts | 603.7 | 435.5 |

Pushes per pull request fell from 3.1 to 1.3, and minutes spent on runs that a newer push cancelled
fell from 18.3% to 2.8% of all minutes. 43 of 145 merges had no full run of their own on `main`,
because a newer merge replaced the waiting one; on A every merge had one.

### M4: flaky failures and re-runs

| | B (122) | A (34) | December (145) |
| --- | --- | --- | --- |
| Merges with a fail-then-pass job | 7 (5.7%) | 5 (14.7%) | 2 (1.4%) |
| Merges with a hang | 1 | 1 | 1 |
| Merges with a real re-run | 8 | 6 | 3 |
| Merges with a spec that passed on the run's own retry | 4 | 1 | 5 |
| Taken out of the queue | 1 | 0 | 2 |
| Repair minutes, share of all | 7.4% | 12.6% | 5.1% |

The drop from A is beyond chance (one-sided Fisher exact, p = 0.003). Against B it is not
(p = 0.051). One limit: a quarantined test cannot stop a merge, so quarantine hides some flakes from
this count. The weekly report of 21 December listed two tests in quarantine.

### Review rounds (cf21 (b) and (c))

Read with `phase-cf21-review.mjs`, unchanged. cf21 landed at 2026-11-10T13:22:06Z and the review
rules changed again at 17:55:53Z the same day, which ends the after side by the method.

| | Before (88) | After (3) |
| --- | --- | --- |
| Rounds per pull request, median | 0 | 0 |
| Passed after one round | 54 (61%) | 3 |
| M1 from ready, median minutes | 27.8 | 6.7 |
| Reverted within 7 days | 1 | 0 |
| Post-landing failure | 11 of 85 | 0 of 3 |

**No claim either way.** The method needs 25 rows a side for time and 8 for shares. For context
only: all 48 plan-run rows opened after cf21 and merged by 20 November, under several versions of
the rules, passed after one round in 22 cases (46%), took 47.1 minutes from ready in the median, had
no revert and 2 post-landing failures. They come from other plans with larger changes (34 of 48 are
`cap+cfg`), so they do not show that the rules slowed reviews. They show no saving.

### The repair loop (cf22 (d))

cf22 counted 60 bounces on 42 pull requests in 14 days, at a median of 30.4 minutes each. 72% of the
lost time had nothing running. The owner chose its first two fixes, and both landed: a red pull
request reaches its repair owner or the owner alarm (#2398), and a refusal only the owner can clear
goes to the owner instead of round the loop (#2411). Their effect was not
measured again. The lower repair and cancelled minutes above fit them but do not prove them.

## 3. (b) What passes and what stays open

### cicd-followup

| Phase | State |
| --- | --- |
| cf01 to cf12, cf14 to cf16, cf21, cf22 | Pass. Alarm delivery (cf01 (b)) is confirmed by the owner on #1951 |
| cf13 | Passes with a negative result: every tried candidate was unmeasured. **The speed goal stays open** |
| cf17 | Closed on the owner's decision after a trial that met none of its criteria and missed its stop lines. **Decision E stays open**; permanent three-plan concurrency stays off |
| cf18 | **Not met.** Section 3.1 |
| cf19 | No activation. Full testing before each merge stays |
| cf20 | This report |

### 3.1 cf18: catalog narrowing is not re-qualified

cf18 (c) ends the wait when the audit window has not completed clean by 2026-12-31. It cannot:

- The latest reset is cba2bf23c on 25 December, so the earliest clean window ends in January.
- `e2e/configured/per-graphic-replacement.spec.ts` was in quarantine on 25 December (#4447). Its
  cause was a real fault in the output's report, repaired in #4454. It leaves quarantine by its own
  passes.
- The audit cannot read 14 days in one go any more: GitHub returns at most 500 runs per search, and
  both workflows have more. It answers "unknown" for that, never "clean".

Restarts caused by selection misses after cf11's last change: 0 of the 2 that would also have ended
the wait. The resets came from changes to the selection itself. No criterion was relaxed. ci15 was
not repeated. Of the evidence ci17 section 6 lists as missing, the imported-design bench (#1926) and
the full-shard figure (#1920) are done. The replay drill on exact commits is still open.

**cf19.** cf16 recommended keeping full testing before each merge, because full validation of every
landing afterwards would cost at least 64.5 more runner-minutes per landing. With cf18 not met,
nothing changes that. No narrowing is turned on.

### cicd-improvement

| Criterion | ci17 | Now | Why |
| --- | --- | --- | --- |
| AC-1 Baseline separates delay from execution | pending | open | cf03 measured waiting, setup, build and test time for its own merges. ci01's rows never got them, and finding families were not recorded |
| AC-2 Review convergence | pending | open | No complete ten-row comparison was read, and cf21's after side has 3 rows |
| AC-3 Critical contracts detect faults | met | met | Unchanged |
| AC-4 Selection never silently narrows | not met | open | The three misses are fixed (#1900, #1942, #1944). The two clean weeks never completed (3.1) |
| AC-5 Maintenance keeps behaviour, reduces work | pending | open | The exact-commit replay drill is missing |
| AC-6 Parallel validation keeps every verdict | pending | open | cf17's trial met none of its criteria |
| AC-8 Gains persist in the envelope | pending | not met | Checks are slower for comparable changes (section 2) |
| AC-9 Growth is controlled | pending | not met | Complete weekly reports with a named owner exist (#1976). The report to 21 December shows breaches: backend 123.8 a day against 88, overhead 14.6 a day against 10, and the queue at p50 12.8 minutes against 10 |

`docs/work-specs/cicd-improvement/work.json` stays as ci17 left it. It records a review of one
source revision, and this report does not re-run that review.

## 4. (c) The next step the measurements support

**Give a pull request's configured tests 8 stacks instead of 4.** cf03 ranked this first, and it now
matters more. cf03's model, applied to December's merges:

| Candidate | M1 median, all | `cap+cfg` | `none` | M2 execution median |
| --- | --- | --- | --- | --- |
| Today | 15.1 | 21.9 | 11.0 | 12.3 |
| **8 configured stacks** | 12.9 | **14.5** | 11.0 | 12.3 |
| Build split into parallel jobs | 14.8 | 21.9 | 7.0 | 7.9 |
| Lint and type caches kept between runs | 14.8 | 21.9 | 7.5 | 8.7 |
| Catalog gate in two jobs | 15.1 | 21.9 | 11.0 | 11.7 |
| Stack start halved | 14.1 | 20.9 | 11.0 | 12.3 |
| The four chain changes together (stacks, catalog, Build, shard balance) | 9.9 | 13.0 | 7.0 | 7.5 |

- 7.4 minutes off large changes, against a December spread of 5.7 on that group. The model assumes
  the tests split evenly, so the real gain will be smaller. cf13's first try ran at 11.1 against 16.0
  before it was cut short at three merges.
- cf03 put the cost at about 29 more backend runner-minutes per merge. That tier measured 162.3
  per landing in the week to 21 December. With 29 more it would be about 191: under today's line of
  235, and over the 180 the reduction plan lowers it to. The owner would have to accept that.
- **Second: the Build job.** It decides 61% of merge queue runs and 46% of pull request runs. Splitting
  it takes about 4 minutes off small changes and off the queue in the same model.
- **How to judge either one.** cf03's rule needs about ten large merges on each side with no other CI
  change between them. cf13 failed on that three times, and CI changes land more often now. Run the
  old and new setup side by side instead, split by commit, as the Build reuse experiment does
  (build-reuse-experiment.md).
- Both change how CI runs, so each needs its own decision and pull request. This report starts
  neither.

## 5. After the run

- The weekly CI check reads the figures, alarms and flaky tests from here on.
- The Build reuse experiment is judged in that check on 30 December.
- Left without a phase: the speed goal, catalog narrowing, decision E and the replay drill. None
  blocks daily work.

## 6. Reproducing the numbers

Sections 2 and 4, from the committed records, with no API call:

    node docs/work-specs/cicd-followup/evidence/phase-cf03-baseline.mjs report --records docs/work-specs/cicd-followup/evidence/phase-cf20-records.json

The script labels these merges side `A2`, its name for everything after cf04 landed. The review
figures:

    node docs/work-specs/cicd-followup/evidence/phase-cf21-review.mjs report --records docs/work-specs/cicd-followup/evidence/phase-cf20-review-records.json --cf21 2026-11-10T13:22:06Z

To collect again, set `CF03_FROM=2026-12-19T00:00:00Z` and `CF03_UNTIL=2026-12-23T00:00:00Z` for
`phase-cf03-collect.mjs` and `derive`. `derive` read each file version once through a local cache of
git objects instead of one `git show` per use, for speed only; the definitions were not touched.

**Revert:** `git revert -m 1 <this merge's SHA>` removes this file and the two record files. Nothing
depends on them.
