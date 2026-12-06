# fix-2930: the editor-groups seek that did not wait for its pose

Owner-requested scoped flake repair during the cicd-followup run (#1967), started 2026-12-06.
Builder session on branch `claude/plan-cicd-followup-fix-q1206-groups`, from `main` at e5cbbf7.
Issues: #2930 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Row class: test-only fix (a spec and a trial script).

Why four overnight entries are not one cause: `phase-fix-2922.md`, which lands with #2924 (four
shards, four signatures, four mechanisms). This is the third cause, in its own PR.

## What CI recorded

Run 47602010248, job 145933545406 (shard 6/15), on `main` at 38b931e. Test "SVG group pivot is
centered and remains static during child and group motion", line 449, first pass of the seek loop
(time 0):

    Expected: < 0.01
    Received:   92.13260573148727

The trace (artifact `test-results-6`): the ruler click at t=90918, then `ready`
(`data-pending="false"`) passed at t=90928, then the frame's pivot and the overlay's anchor were
read and disagreed by 92.1 px.

## The cause

`seek` clicks the ruler and waits only for `data-pending="false"`. A scrub never marks the canvas
pending: `PreviewController.seek` (src/components/editorFoundation/PreviewController.ts) queues one
pose request for the next animation frame and reports nothing. So `ready` can pass at once, before
the pose for the new time exists. The frame moves when it receives the request; the overlay keeps
drawing the previous reply until the parent has handled the answer and React has rendered it. A
read in that gap sees two different times. Class: test synchronization. The product's readiness
signal for a view is its receipt (`PreviewController.receipt`, "correlated rendered-pose
acknowledgement"), which this helper did not use; no documented rule is broken.

The same helper serves the cue-seek comparisons at lines 147/149 and 342/344, which compare poses
after a seek in the same way.

## The fix

`seek` now also calls `posed(page)`: a poll that reads `ready` only when the receipt for the
session's current view is `ready` and the canvas has drawn that answer (`data-pose-time` equal to
the view time). The overlay renders from the same reply as `data-pose-time`. The later test
"SVG group anchor keys keep their stored frame while a member moves" already polled the receipt in
a local `painted`; it now calls the shared helper. No assertion, timeout or retry changes.

## Regression proof (fault injection, local, one worker, retries 0)

Injected in `PreviewController.receive` (never committed): each `pose` reply is reported to the
canvas 150 ms after it arrives, so the frame has moved while the overlay still shows the earlier
reply.

| Test | Injection | Result |
| --- | --- | --- |
| old (origin/main) | none | pass (whole file 34 of 34 on the fix, j-0011, j-0012) |
| old | reply reported 150 ms late | **fail** at line 449, `Received: 92.13260573148727`, the CI value exactly (j-0013) |
| new | reply reported 150 ms late | **pass** (j-0014) |
| new without the drawn check (receipt only) | reply reported 150 ms late | pass once (j-0015), but only because the overlay happened to render before the next read: the receipt reads controller state, not the canvas, so the drawn check stays |

## Stability under CI conditions

One recorded failure with this signature, on `main`. Window (one rule for #2922, #2927 and #2930):
the CI readings of the failing test from the last change on `main` to that test or to a helper it
calls, up to its quarantine entry; one reading per push to `main` (the CI run, or the quarantine run
while the spec was quarantined), and only failures on `main` count.

The spec's failing test and its `seek` helper last changed in 99e1d75 (committed
2026-11-13T22:58:20Z, on `main` from 23:48:30Z through #2524; no `main` push run falls between the
two); the test itself is older (a16d0da, #709). CI push runs on `main` from 2026-11-13T22:58:20Z to
the entry run's start, 2026-12-06T03:11:52Z: 226
(`actions/workflows/ci.yml/runs?branch=main&event=push&created=...`, `total_count`). p = 1/226 =
0.00442. The quarantine entry's count of 3 counts entries over the spec's life; the earlier ones
were released on 2026-10-11 and 2026-10-17.

n >= ln(0.05) / ln(1 - 0.00442) = 2.996 / 0.004430 = 676. One endurance job holds at most 400
offline repeats.

First count, written before its runs: 600, as two runs of 300. It rested on a window starting
2026-11-20 with no stated reason, and a correction added the false claim that the test first
reached `main` on 2026-11-26 (the delta second opinion on 3ad08db found both). With the window
above, 600 is short of 676.

**Count now: 900**, the 600 already run plus one more run of 300, written here before that run:
`npm run trial:editor-groups-seek-posed -- --minutes 70` through `endurance.yml` on this branch's
head (CI's one worker, retries off). Passing means 900 of 900.

Results so far: **600 of 600 passed**: endurance run 47615262240 (job 145973845226) and run
47615365150 (job 145984803081, 39.6 min), both on 3c68157, each "Trial verdict: 300 of 300 runs
passed (300 asked for) - PASS". The third run: **300 of 300 passed**, endurance run 47622498730
(job 145996494905, 42.9 min) on 178cdab, the same verdict. **Total: 900 of 900 passed**, zero
failures.

## Not checked

- The trial runs the test alone, not after its shard's neighbours. The fault injection above is
  the proof that does not depend on load.
- `e2e/quarantine.json` is untouched. The spec leaves quarantine only through the normal passes.
