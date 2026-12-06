# fix-2927: the editor-foundation evaluate that lost its promise

Owner-requested scoped flake repair during the cicd-followup run (#1967), started 2026-12-06.
Builder session on branch `claude/plan-cicd-followup-fix-q1206-foundation`, from `main` at
015d05c. Issues: #2927 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Row class: test-only fix (a spec and a trial script).

Why four overnight entries are not one cause: `phase-fix-2922.md` (four shards, four signatures,
four mechanisms). This is the second cause, in its own PR.

## What CI recorded

Run 47586919014, job 145884079710 (shard 9/15), on `main` at dacae1e. Test "same-path asset
bytes rebuild; key-only edits keep frame; old protocol identities refuse", line 219, second pass
of the colour loop (`blue`):

    Error: page.evaluate: Execution context was destroyed, most likely because of a navigation.

The trace (artifact `test-results-9`):

- The evaluate started at t=211535 and failed; the main page never navigated. There is no load
  event, and the page snapshot at failure is still the editor with the seeded F4 graphic.
- The screencast frame at t=211710 shows the blue square: the function ran through
  `applyTemplate`, then the evaluate failed.

## The cause

`docs/research/context-destroyed-flake.md` (#465): Playwright's Chromium `page.evaluate`
rewrites every protocol error into those words, and only the rewritten form ends with a full
stop; a real navigation reaches the spec without it. The error it hides is `Promise was
collected`: the bundled Chromium's V8 holds the awaited promise only weakly, so a garbage
collection can take it after the function ran, when the function's last statement queues page
work. Line 219's last statement is `s.applyTemplate(...)`. Class: test synchronization (the
harness loses the answer; the product did the work).

Not reproduced locally. The research note could not trigger the collection through
`page.evaluate` either (24 of 24 under forced GC loops), so the mechanism is inferred from the
signature (the full stop), the trace (no navigation, the mutation applied) and the shape of the
function. Local run of the whole file on the fix: 12 of 12 passed (job j-0010).

## The fix

The note's remedy, "move a site that fails this way to `evaluateInPage`": `e2e/_evaluate.ts`
sends the evaluate over its own CDP session and holds the promise in the page until the reply.
This file's `seed` already uses it. The fix moves every other evaluate in the file whose
function changes the store or the editor session, or ends by queueing page work: lines 170, 207,
219, 295, 315, 342, 356, 373, 385 and 390, plus the `seek` helper (line 60) and `resetMetrics`
(line 274), which both end in a `postMessage` to the preview frame (PreviewController.ts). The
`/so` on ba1dd59 found those two missing; they are added in the next commit. Plain reads
(`getState().template`, `metrics`) stay as they were. The F4 latency figures are stamped inside
the page (`PreviewController.seek`), so the extra CDP session per seek does not enter them. No assertion, timeout or retry changes. Arguments and results already travel as plain
data, which `evaluateInPage` needs.

## Regression proof

Not achieved. `e2e/AGENTS.md` asks for an unreproduced race to be fault-injected, so two bounded
injections were tried at this test's evaluate on the base code (origin/main), locally, one worker:

| Run | Injection | Result |
| --- | --- | --- |
| j-0017 | a CDP `HeapProfiler.collectGarbage` loop every 10 ms around the colour loop, the loop run 15 times, `--repeat-each 8`: 240 store-mutating evaluates through `page.evaluate` | 8 of 8 passed, no error |
| j-0018 | the research note's step 2 shape: the `blue` evaluate ends by awaiting an orphaned promise, under the same GC loop, through `page.evaluate` | hung until the 30 s test timeout at 222:16; no collected-promise message (Playwright's wrapper kept the promise reachable) |
| j-0019 | the same, through `evaluateInPage` | hung until the test timeout, as it must for a promise that never settles |

So the CI signature was not forced at this evaluate, and the race is not reproduced. This agrees
with #465, which could not trigger the collection through `page.evaluate` either. The mechanism
stays inferred from the signature, the trace and the shape of the function. The helper's own
mutation proof is in #465 (raw CDP under a GC loop: red without the page-side registry, green
with it). The change is the remedy the research note prescribes for a site that fails this way;
it is not a timing change. #2927 therefore stays open until the spec leaves quarantine by its
passes (the PR says `Refs`, not `Fixes`).

## Stability under CI conditions

One recorded failure with this signature for this spec, on `main`. Window (one rule for #2922, #2927
and #2930): the CI readings of the failing test from the last change on `main` to that test or to a
helper it calls, up to its quarantine entry; one reading per push to `main` (the CI run, or the
quarantine run while the spec was quarantined), and only failures on `main` count.

The failing test last changed in 99e1d75 (committed 2026-11-13T22:58:20Z, on `main` from 23:48:30Z
through #2524; no `main` push run falls between the two); the later c80c1463 (2026-12-04) changed
only the `seek` helper, which this test does not call. The other quarantine entry in the window
(2026-11-23) failed at line 99 (the assertion at line 121), the #2717 cause, not this test. CI push
runs on `main` from 2026-11-13T22:58:20Z to the entry run's start, 2026-12-06T00:17:02Z: 214
(`actions/workflows/ci.yml/runs?branch=main&event=push&created=...`, `total_count`). p = 1/214 =
0.00467. (The quarantine entry's count of 5 is the number of times the spec has entered quarantine
over its history, from several causes, for example #2717.)

n >= ln(0.05) / ln(1 - 0.00467) = 2.996 / 0.004684 = 640. One endurance job holds at most 400
offline repeats.

First count, written before its runs: 600, as two runs of 300, from a window starting 2026-11-20
with no stated reason (the second opinion on #2931 found the same start date unexplained). With
the window above, 600 is short of 640.

**Count now: 900**, the 600 already run plus one more run of 300, written here before that run:
`npm run trial:editor-foundation-held-evaluate -- --minutes 70` through `endurance.yml` on this
branch's head (CI's one worker, retries off). Passing means 900 of 900. The trial's test does not
call `seek` or `resetMetrics`, so runs on ba1dd59 and later heads measure the same code.

Results so far: **600 of 600 passed**: endurance run 47614751598 (job 145972234328, 36.2 min) and
run 47615363405 (job 145981732563, 25.5 min), both on ba1dd59, each "Trial verdict: 300 of 300
runs passed (300 asked for) - PASS". The third run: **300 of 300 passed**, endurance run
47622496947 (job 145996489555, 35.5 min) on b142197, the same verdict. **Total: 900 of 900
passed**, zero failures.

## Not checked

- The trial runs the test alone, not after its shard's neighbours.
- `e2e/quarantine.json` is untouched. The spec leaves quarantine only through the normal passes.
