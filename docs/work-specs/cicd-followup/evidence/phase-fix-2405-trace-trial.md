# fix-2405 (trace trial): the Resume press after the reload, sixth entry

Owner-requested scoped flake repair during the cicd-followup run (#1967), brief nonce
fix-q1209-f-5c83, started 2026-12-09. Builder session on branch
`claude/plan-cicd-followup-fix-q1209`, from `main` at 640c08c.
Issues: #2405 (this spec's incident), #2371 (quarantine incidents), #2768 (stale quarantine).
Earlier work: #2894 and `phase-fix-2405.md`.

## The entries since #2894

| Entry | Run | Where | Signature |
| --- | --- | --- | --- |
| 5 (2026-12-06) | 47643537404 | configured-suite, `main` at 31b8fe5 | `:236`, Resume press after the reload: row `paused` stays `true` for 10 s |
| 6 (2026-12-08) | 48069272368 | CI PR selection (whole set), configured shard 1/4 attempt 1, job 147487964018 | the same, `:236:102`, `Expected: false, Received: true` |

Neither failing attempt kept a trace: `playwright.live.config.ts` records traces `on-first-retry`,
so only the passing retry has one. Entry 6's failing attempt took 28.8 s, its passing retry 29.2 s.

## What the code says (read, not proven)

- No product path reads the row's sources back into the page: `sources` on the row are written by
  the page (`writePublishedSources` through `latestWriter`, and `firstPublishedSources` once while
  the row has none) and by nothing else in the page. After the reload, "paused" comes from the
  local record.
- So a row that ends `paused: true` after an enabled Resume press means either the press did not
  change the local record, or something put `paused: true` back into the local record after it
  (the page's sources plan then changes again, and the writer sends `paused: true` last). The
  first account sync pass after the reload, which runs the moment editing resumes, is the one
  writer of the local record in that window (#2405 comment, candidate 1).

## The trace trial

Conditions as the configured suite's: an `ubuntu-latest` runner through `endurance.yml` with
local Supabase on, `playwright.live.config.ts` with its one worker; retries off; a failing run
keeps its trace (`--trace=retain-on-failure`). Only the failing test runs (`--grep "a Sheet
connected after publishing"`).

Rate, from CI history since #2894 (merged 2026-12-06T05:41Z): 2 failures in at least 265 readings
(264 configured-suite runs on `main`, all of which run this spec, plus the PR run of entry 6; more PR
runs only lower the rate). p = 2/265, about 1/132.

To see at least one failure with 95% chance: n >= ln(0.05) / ln(1 - 1/132) = 2.996 / 0.00760 = 394.

**Count, written before the runs: 450**, as six runs of `npm run trial:key-tick-resume-after-reload
-- --minutes 75` (75 runs each, `scripts/configured-trial.mjs`'s bound; about 30 s a run), one
after another on this branch (endurance.yml holds one pending run per branch). Chance of at least
one failure at p = 1/132: 1 - (131/132)^450 = 0.97. The trial stops at the first failing run's
trace; the rest are not dispatched.

## Trial 1: a second failure mode, at `:199`

Endurance run 48278712947 (job 148215244738) on 5990f4d: **72 of 75 passed**. The three failures
(repeats 5, 26, 58) are all at `:199`, not `:236`: "the page holds the lease, so the tick leaves it
alone", but the tick read the source (`outcome: "unchanged"`). CI history has no `:199` entry; a
trial runs only this test, back to back, which may move its timing. None of the 72 passing runs
failed at `:236`, so trial 1 did not reproduce the recorded signature.

### What the failing trace shows (repeat 5)

The page's lease calls (`rpc/control_source_lease`), from the trace's network log:

| Time (s) | Page | Call | Answer |
| --- | --- | --- | --- |
| 182.38 | first page | claim, 15 s | held (`tab-8k7m…`) |
| 182.57 | first page | release (the reload at `:168`, under the test's `page.route`) | **status -1: never answered** |
| 185.91 | page during the held PATCH | claim | `gone` (the row's sources are null by design) |
| 192.04 | page after the reload at `:182` | claim | refused: owner `tab-8k7m…`, the closed first page |
| 197.26 | same | claim (5 s later) | refused: same owner; the dead lease ends at 197.38 |

So the page open at `:196` did not hold the lease. Its line still said "checked N s ago", because a
refused claim shows the owner's status ("read in another tab · checked N s ago"), which the `:184`
wait accepts. When the steps from `:182` to `:196` take longer than the dead lease, the tick
lands between its end and the page's next claim and takes it.

### Why the release was lost

`publishedLeaseDoor.release` (src/control/hostedControl.ts) sends a cross-origin keepalive request
from `pagehide`. A standalone probe (Chromium from this repository's Playwright; an app server and a
separate API origin requiring a CORS preflight, as the local stack does; 10 reloads each):

| Page | Releases that reached the API |
| --- | --- |
| no route | 10 of 10 (10 preflights) |
| a `page.route` on an unrelated path, as the spec has at `:163` | **3 of 10** (0 preflights) |

With request interception on, Chromium drops most keepalive requests of a leaving page. In the
product no route is ever on, so the release lands and the next page takes the lease at once. The
defect is the test's: its own interception left a dead lease, and its wait could not tell the
dead page's read from its own. Class: test isolation (state the test's own harness left behind).

### The fix (`:175`)

Right after the held-PATCH block takes its route down, the spec lets the closed page's lease go
(`expireLease`, the helper the spec already uses for "a closed page's lease lapsed"), as the
release does outside a test. The next reload's page then claims the lease at once and holds it at
`:196`. No assertion, timeout or header line changed.

### Regression proof (fault injection on CI)

Temporary copies of the spec (commit 7ba9836, removed in the next commit a322c6b, never landed):
right before the tick at `:196`, wait until the lease the row shows has lapsed (polling
`control_source_reads.lease_until` every 50 ms, at most 20 s), then run the tick. This puts the
tick at the worst moment instead of waiting for the runner to be slow.

| Spec | Run | Result |
| --- | --- | --- |
| old (origin/main) | 48287261913 | **0 of 5 passed**, every one at the `:199` assertion, `outcome: "unchanged"`: the trial's signature |
| fixed | 48287293625 | **5 of 5 passed**: the page holds and renews the lease, so it never lapses and the tick finds it leased |

## Trials 2 onward: still hunting `:236`

The `:199` failures end a run before the Resume step, so the count for `:236` is of runs that
reached it. Trial 1 gave 72. The rest run on a322c6b (the `:199` fix in place): five more trials of
75 (375 runs), 447 in all, chance of at least one `:236` failure at p = 1/132:
1 - (131/132)^447 = 0.966. Stop at the first `:236` trace.

| Trial | Run | Head | Result |
| --- | --- | --- | --- |
| 2 | 48289668717 | a322c6b | 75 of 75 passed (40.8 min) |
| 3 | 48303936623 | e7f6d7c (same code, plus evidence) | 75 of 75 passed (48.9 min) |
| 4 | 48313491111 | 7369a87 (same code, plus evidence) | 75 of 75 passed (37.1 min) |
| 5 | 48321237520 | 2d90804 (same code, plus evidence) | 75 of 75 passed (49.6 min) |
| 6 | 48332047340 | b802d8f (same code, plus evidence) | 75 of 75 passed (49.5 min) |

## Result: `:236` not reproduced

447 runs reached `:236` (72 in trial 1, 375 in trials 2 to 6), none failed there. At the recorded
rate (p about 1/132) a run of 447 shows at least one failure with chance 0.966, so either the rate
on CI's full shard is higher than in a single-test trial, or the cause depends on load the trial
does not reproduce (other specs sharing the backend). The trial did find and fix the `:199` mode.
#2405 stays open with Refs; the remaining candidates are from code reading only:

- a publish or auto-publish writing `sources` with `paused: true` after the Resume press
  (publishRevision.ts carries sources on every publish);
- the sources writer's first write failing, its 10 s retry (`SOURCES_RETRY_MS`) matching the
  10 s poll at `:236`.
