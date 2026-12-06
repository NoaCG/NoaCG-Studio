# fix-2991: the sync-dot save count read before the save reached the mock

Owner-requested scoped flake repair during the cicd-followup run (#1967), brief nonce
fix-q1206b-f-9d27, started 2026-12-06. Builder session on branch
`claude/plan-cicd-followup-fix-q1206b-sync`, from `main` at 89f7f4c.
Issues: #2991 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Row class: test-only fix (one spec line, a trial script, this note).

Why the four entries of 2026-12-06 are four causes: `phase-fix-2990.md` (#2990), which lands
separately. This is the sync-dot cause, in its own PR.

## What CI recorded

Two entries, one signature:

- Run 47636639751, job 146041332214 (shard 4/15), on `main` at c1d5b20, line 386.
- Run 45126641322, job 137532495403 (shard 3/15), on `main` at 52c2c7a, 2026-11-23, line 380
  (the same line before later edits above it).

Test "a failed team save goes again by itself within its backoff, one at a time, with no read to
start it (#2618)":

    expect(state.saves).toBe(before + 2)
    Expected: 9
    Received: 8

The trace of the first (artifact `test-results-4`): after the edit "Not after sign-out" the spec
ran three `clock.fastForward(1000)` steps, the last ending at 554703 ms; the count was read then.
The save (`team_production_save_v2`, answered 500) reached the route handler at 554774 ms, 71 ms
later, with no fake time between.

## The cause

After the edit the spec steps the fake clock at most three times while the count is unchanged,
then reads the count once. The save leaves on its 600 ms debounce (`SAVE_DEBOUNCE_MS`,
src/backend/teamProductions.ts) during the first step, but it reaches the mock only after real-time
hops in the page and through Playwright's route. `step` waits for `savesOut` to be 0, which is
already true while the request is still on its way, so nothing waits for the request itself.
Class: test synchronization. The product sent the save within the three fake seconds; no
documented rule is broken.

## The fix

Line 386 becomes `expect.poll` on the same count with the same value. The step loop and its
three-second bound are unchanged, and the poll gives no fake time, so a save that needed more fake
time would still fail. No assertion, timeout or retry changes; no header line changes.

## Regression proof (fault injection, local, retries 0)

Injected in the spec's mock (never committed): the save whose body carries "Not after sign-out"
waits 300 ms of real time before it is counted, as a slow route delivery would.

| Test | Injection | Result |
| --- | --- | --- |
| old (origin/main) | that save counted 300 ms late | **fail** at the count, `Expected: 9, Received: 8`, the CI signature (j-0006) |
| new | that save counted 300 ms late | **pass** (j-0007) |
| new | none | whole file 19 of 19 (j-0008) |

## Stability under CI conditions

Rate, from CI history: the window starts at the first recorded failure (run 45126641322,
2026-11-23T06:48:41Z) and ends at the second (run 47636639751, 2026-12-06T10:06:23Z). CI push runs
on `main` in it: 137 (`actions/workflows/ci.yml/runs?branch=main&event=push&created=...`,
`total_count`), with one failure after the window's start, p = 1/137 = 0.0073.

n >= ln(0.05) / ln(1 - 0.0073) = 2.996 / 0.00733 = 409.

**Count, written before the runs: 420**, as two runs of `npm run trial:sync-dot-save-arrives --
--minutes 75` (210 each) through `endurance.yml` on this branch's head (CI's one worker, retries
off). Passing means 420 of 420.

Results: **420 of 420 passed**, zero failures: endurance runs 47665717746 (job 146133099958) and
47665719742 (job 146146799714), both on fe855cb, each "Trial verdict: 210 of 210 runs passed (210
asked for) - PASS".

## Not checked

- The trial runs the test alone, not after its shard's neighbours. The fault injection is the
  proof that does not depend on load.
- `e2e/quarantine.json` is untouched. The spec leaves quarantine only through its normal passes.
