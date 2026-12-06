# fix-2953: the editor-arrangement evaluate that lost its promise

Owner-requested scoped flake repair during the cicd-followup run (#1967), started 2026-12-06.
Builder session on branch `claude/plan-cicd-followup-fix-editor-arrangement`, from `main` at
7c612eb. Issues: #2953 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Quarantine entry: #2950. Row class: test-only fix (a spec and a trial script).
The second cause of this assignment, #2939 (`editor-projects.spec.ts`), is a different mechanism
and has its own PR (`phase-fix-2939.md`).

## What CI recorded

Run 47628742315, job 146016246353 (E2E 9/15 full), push to `main` at 646af8e. Test "alignment
edges reach rendered bounds against the selection and the canvas", line 73, in `create()`
(line 19):

    Error: page.evaluate: Execution context was destroyed, most likely because of a navigation.

It passed on the retry; the quarantine bot opened #2950.

The trace (artifact `blob-report-9`):

- One `goto` (`/app?editor=foundation#/editor-foundation`) and no later navigation event. The
  `open()` evaluate and the `ready` wait passed; the `create()` evaluate started at t=104002 and
  failed at t=104014, 12 ms later.
- The page snapshot at failure (`error-context.md`) is the editor with the three layers
  `create()` makes, rectangle-1, ellipse-1 and rectangle-2, and "3 layers selected". The function
  ran to its end before the evaluate failed.

## The cause

`docs/research/context-destroyed-flake.md` (#465), the same as #2927: only the rewritten protocol
error ends with a full stop; a real navigation reaches the spec without it. The hidden error is
`Promise was collected`: the bundled Chromium's V8 holds the awaited promise weakly, and a
garbage collection can take it after the function ran when its last statement queues page work.
`create()`'s last statement is `s.execute(...)` on the editor session. Class: test
synchronization (the harness loses the answer; the product did the work).

## The fix

The note's remedy: every page-level `page.evaluate` in the file goes through `evaluateInPage`
(`e2e/_evaluate.ts`), which holds the promise in the page until Chrome replies. #2928 moved only
the mutating evaluates in `editor-foundation.spec.ts`; here nearly every page evaluate in this file
mutates the store or the session or sits in the helpers the mutating tests share, so the whole set
moves and no reader has to sort them. Frame, locator and output-page evaluates are unchanged.
No assertion, timeout or retry changes; no header line changes. Arguments and results are plain
data, which `evaluateInPage` needs.

Local: the whole file 23 of 23 (job j-0001, 2 workers).

## Regression proof

Not achieved, as for #2927. That PR's two bounded fault injections (a CDP GC loop at the
evaluate, and an orphaned promise under it) did not force the signature through `page.evaluate`,
and #465 could not either; this spec's evaluate has the same shape, so no further injection was
spent. The helper's own mutation proof is in #465 (raw CDP under a GC loop: red without the
page-side registry, green with it). The mechanism is inferred from the signature, the trace and
the page snapshot. #2953 is therefore referenced, not closed, until the spec leaves quarantine.

## Stability under CI conditions

Window (the rule of #2927): the CI readings of the failing test from the last change on `main` to
that test or a helper it calls, up to the failing run; one reading per push to `main`; only
failures on `main` count. The spec last changed in 99e1d75 (committed 2026-11-13T22:58:20Z, the
`__noacgImport` move). The spec's earlier quarantine entries (count 2, released 2026-10-17) are
before it. CI push runs on `main` from 2026-11-13T22:58:20Z to the failing run's start,
2026-12-06T08:36:14Z: 250 (`actions/workflows/ci.yml/runs?branch=main&event=push&created=...`,
`total_count`). One failure: p = 1/250 = 0.004.

n >= ln(0.05) / ln(1 - 0.004) = 2.996 / 0.004008 = 748.

**Count, written before the runs: 900**, as three runs of 300 of the failing test:
`npm run trial:editor-arrangement-held-evaluate -- --minutes 70` through `endurance.yml` on this
branch (CI's one worker, retries off). Passing means 900 of 900.

Results: (filled in after the runs)

## Not checked

- The trial runs the test alone, not after its shard's neighbours.
- `e2e/quarantine.json` is untouched. The spec leaves quarantine only through the normal passes.
