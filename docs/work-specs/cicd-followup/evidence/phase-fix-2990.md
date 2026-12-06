# fix-2990: the editor-groups laptop check that read the layout before it followed the resize

Owner-requested scoped flake repair during the cicd-followup run (#1967), brief nonce
fix-q1206b-f-9d27, started 2026-12-06. Builder session on branch
`claude/plan-cicd-followup-fix-q1206b`, from `main` at 89f7f4c.
Issues: #2990 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Row class: test-only fix (one spec line, a trial script, this note).

## Shared cause check: the four entries of 2026-12-06 are not one cause

| Entry | Run, line | Signature | Cause | Where |
| --- | --- | --- | --- | --- |
| `e2e/editor-groups.spec.ts` | 47638099849, :312 | canvas height `Received: 97`, expected > 150, at 1093x614 | a one-shot read of the layout right after a resize; the panels follow the window one ResizeObserver answer and render later | this note, #2990 |
| `e2e/sync-dot.spec.ts` | 47636639751 :386 and 45126641322 :380 | `Expected: 9, Received: 8` saves | a one-shot read of the mock's save count before the save request reached it | `phase-fix-2991.md`, #2991 |
| `e2e/editor-steps.spec.ts` | 47642740173, :1088 | editor title y 20 vs simulator 0 at the In/Step 2 boundary (a `hold` key) | not reproduced (20 of 20 local passes) | #2992 |
| `e2e/configured/production-data-key-tick.spec.ts` | 47643537404, :236 (attempt 1; retry passed) | the Resume press after the reload does not reach the row, as before #2894 | not reproduced; the button was enabled when pressed, so not #2894's window (comment on #2405) | #2405 |

Each failed in a different place for a different reason. None is the context-destroyed mechanism
(`docs/research/context-destroyed-flake.md`): no `evaluate` error in any of them.

The two 'unknown' failures of the selection audit:

- `e2e/editor-canvas-short-height.spec.ts` (run 47648695809, :27, timeline `Received: 180`, expected
  >= 240 at the phone size). The same shape as this note's cause: the spec polls the viewport
  height >= 180, which the previous size's layout already meets, then reads the timeline once. But
  it failed on both attempts of 9d7accf, and #2980 reverts that commit, so it is not a flake entry
  and this PR does not touch it. Whoever fixes 9d7accf forward should read it with this cause in
  mind.
- `e2e/configured/teams.spec.ts` (run 47637335966): "five people on one production: no command
  lost, no different cue overwritten", failed then failed in the configured verdict on c1d5b20,
  with three other specs in the same failure set. Not examined further; no quarantine entry.

## What CI recorded

Run 47638099849, job 146046319731 (shard 4/15), on `main` at a51f409 (includes #2931). Test
"template search, UI-created shapes and Pen, group and member motion, save/reopen and executed
exports at desktop and laptop sizes", line 312:

    Expected: > 150
    Received:   97

The run saved `laptop.png` (1366x768) but not `laptop-125.png`, so the failing pass is 1093x614.
The failure screenshot, taken after the assertion, shows a canvas far taller than 97 px: the layout
had moved on by then.

## The cause

`usePanelLayout` (src/components/editorFoundation/usePanelLayout.ts, from #2952, merged
2026-12-06T09:30:51Z) sizes the panels from measured bounds: a ResizeObserver callback calls
`setBounds`, and React renders the new `--ef-timeline-height` afterwards. Between the window
resize and that render the page still has the previous size's timeline height, so in a 614 px
window the canvas is squeezed. The spec read the canvas box once, right after `setViewportSize`
and a visibility check that the old layout already passes. Class: test synchronization. The rule
the test protects is the settled laptop layout (canvas over 150 px, timeline above the footer,
member row inside the tracks); no documented rule covers the frames in between.

The entry is the first after #2952 changed the layout: the CI readings since then are b1d209e
(pass), 8af94b2 (cancelled), c1d5b20 (pass for this spec), a51f409 (this failure), then 18
quarantine runs, all passing.

## The fix

Line 312 becomes `expect.poll` on the same height with the same bound, so the check waits for the
layout of this window size. The two following checks (timeline above the footer, member row inside
the tracks) read after it, on the settled layout. No assertion, timeout or retry changes; no header
line changes.

## Regression proof (fault injection, local, one worker, retries 0)

Injected through `page.addInitScript` at the start of the test (never committed): every
ResizeObserver callback is delivered 400 ms late, which widens the window between a resize and the
layout that follows it.

| Test | Injection | Result |
| --- | --- | --- |
| old (origin/main) | callbacks 400 ms late | **fail** at line 312, `Received: 97`, the CI value exactly (j-0002) |
| new | callbacks 400 ms late | **pass** (j-0003) |
| new | none | whole file 34 of 34 (j-0009) |

## Stability under CI conditions

Rate, from CI history since the layout changed (#2952): 1 failure in 21 readings (3 CI push runs
with a reading, then 18 quarantine runs), p = 1/21 = 0.0476.

n >= ln(0.05) / ln(1 - 0.0476) = 2.996 / 0.0488 = 62.

**Count, written before the run: 100**, as one run of `npm run trial:editor-groups-laptop-layout --
--minutes 75` through `endurance.yml` on this branch's head (CI's one worker, retries off). Passing
means 100 of 100.

Results: **100 of 100 passed**, zero failures: endurance run 47665715836 (job 146133093703) on
11f398b, "Trial verdict: 100 of 100 runs passed (100 asked for) - PASS".

## Not checked

- The trial runs the test alone, not after its shard's neighbours. The fault injection is the
  proof that does not depend on load.
- `e2e/quarantine.json` is untouched. The spec leaves quarantine only through its normal passes.
