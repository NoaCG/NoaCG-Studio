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

Results: pending.
