# fix-2939: the rollback retry that asked before the last one finished

Owner-requested scoped flake repair during the cicd-followup run (#1967), started 2026-12-06.
Builder session on branch `claude/plan-cicd-followup-fix-editor-projects`, from `main` at
7c612eb. Issues: #2939 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Row class: test-only fix (a spec and a trial script). The other cause of this assignment,
#2953 (`editor-arrangement.spec.ts`), has its own PR.

## What CI recorded

The same failure, at the same line, four times since the spec last changed (b1fb1b9,
2026-11-16T20:12:42Z):

| Run | Event | Date | Test variant |
|---|---|---|---|
| 44061722175 | merge group (#2573) | 11-17 | target-refused |
| 45013341603 | push to `main` | 11-22 | target-refused |
| 45782716925 | push to `main` | 11-26 | confirmation-refused |
| 47620028632 | PR #2924 | 12-06 | target-refused |

    Error: page.evaluate: Error: An installation is still saving.
        at exclusive (projectInstallation.ts)
        at Module.retryProjectInstallation (projectInstallation.ts)
        at e2e/editor-projects.spec.ts:349:32

## The cause

Line 349 calls `retryProjectInstallation` right after the test clicked "Retry rollback" in the
Installations panel and saw the row read `rolled-back`. `retryProjectInstallation` runs under
`exclusive` (`src/control/projectInstallation.ts`), which refuses a second call while one runs.
The clicked retry ends with `retain(next)`: `writeAuthoringWorkspace` stages the new status and
fires `spx-data-changed` at once, then awaits the durable receipt. A re-render in that window
shows `rolled-back` while the lock is still held. The panel's own completion signal is the note
"Installation rolled back.", which `run` sets only after the call returned, past the lock's
`finally`. The test took the row text for completion. Class: test synchronization. The refusal
is the product's exclusivity rule working as written.

The row showing the staged status before its receipt is durable is the product's existing
design: E4 rule 7 (`docs/work-specs/editor-r1-5/e4-notes.md`) calls the status confirmed once the
target after-state was observed, which it was here, and a refused receipt restores the accepted
status (the j-0086 correction). The panel's buttons stay disabled until the call returns, so a
user cannot reach the refusal. No product change is made; if the coordinator reads rule 7 as
requiring the row to wait for the receipt, that is a product decision for the owner.

## The fix

After the row reads `rolled-back`, the test also waits for the note
`Installation rolled back.` (`getByTestId('project-note')`, as line 2093 does for an install).
That is the panel's completion signal, not a sleep. No assertion is removed or loosened; one is
added. No timeout, retry or header line changes.

## Regression proof (reproduced)

Fault injection, local, not committed: in `retain`, after the receipts commit, wait 1.5 s when
the receipt's status is `rolled-back` (widening the window between the staged status and the
lock's release):

| Job | Code | Result |
|---|---|---|
| j-0003 | injection, the old test | **failed**: `An installation is still saving.` at `editor-projects.spec.ts:349:32`, CI's exact error and line |
| j-0004 | injection, the fixed test, all three rollback variants | 3 of 3 passed |

(j-0002, with a 300 ms delay on every receipt, passed the old test: the re-render that exposes the
status is timing-dependent, which is why CI sees it rarely.) Without the injection: the whole
file 86 of 86 (j-0005).

## Stability under CI conditions

Window (the rule of #2927): readings from the last change to the spec on `main` (b1fb1b9,
2026-11-16T20:12:42Z) to the last failure (2026-12-06T06:54Z); one reading per push to `main`;
only failures on `main` count. CI push runs on `main` in that window: 209. Failures on `main`: 2
(11-22, 11-26). p = 2/209 = 0.00957 per reading; each reading runs both variants that click
"Retry rollback" (target-refused and confirmation-refused).

n >= ln(0.05) / ln(1 - 0.00957) = 2.996 / 0.009616 = 312 readings.

**Count, written before the runs: 340**, as two runs of `--repeat 170` of both variants:
`npm run trial:editor-projects-rollback-note -- --minutes 70` through `endurance.yml` on this
branch (CI's one worker, retries off). Each run asks 2 tests x 170 = 340 test runs; passing means
680 of 680 test runs, 340 readings of the pair.

Results, both on fd92f91 (the spec and the trial script are unchanged since):

| Endurance run | Job | Minutes | Verdict |
|---|---|---|---|
| 47632234362 | 146027184121 | 55 | 340 of 340 runs passed (340 asked for) - PASS |
| 47637644781 | 146044417491 | 39 | 340 of 340 runs passed (340 asked for) - PASS |

**Total: 680 of 680 test runs passed** (340 readings of the pair), zero failures.

## Not checked

- The trial runs the two tests alone, not after their shard's neighbours.
- `e2e/quarantine.json` is untouched; the spec is not quarantined now.
