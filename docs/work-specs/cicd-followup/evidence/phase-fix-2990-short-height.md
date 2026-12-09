# fix-2990 (short height): the short-height layout check read the timeline before it followed the resize

Owner-requested scoped flake repair during the cicd-followup run (#1967), brief nonce
fix-q1209-f-5c83, started 2026-12-09. Builder session on branch
`claude/plan-cicd-followup-fix-q1209`, from `main` at 640c08c.
Issues: #2990 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Row class: test-only fix (one spec step, a trial script, this note).

## What CI recorded

`e2e/editor-canvas-short-height.spec.ts`, test "short desktop layout recovers canvas while
ordinary laptop and phone keep their panels", four quarantine entries 2026-12-07 to 2026-12-08.
Latest: run 48187943689 (job 147908040652, shard 14/15, `main` at 9165af5):

    expect(received).toBeGreaterThanOrEqual(expected)  at :27:50
    Expected: >= 240
    Received:    180

The run kept the failing attempt's trace (artifact `test-results-14`). It saved `desktop.png`,
`laptop.png`, `short.png` and `short-minimum.png` but not `phone.png`, so the failing pass is the
phone size (390x844), right after the short-minimum size (901x540). The trace's `bounds` readings:

| Size | viewport height | timeline height | read after `setViewportSize` |
| --- | --- | --- | --- |
| 1920x1080 | 528 | 335 | |
| 1366x768 | 216 | 335 | |
| 1093x545 | 200 | 180 | |
| 901x540 | 195 | 180 | |
| 390x844 | 250 | **180** | 12 ms |

At 390x844 the page still had the short layout's 180 px timeline. The viewport poll at :23 (>= 250
at the phone size) already held on that stale layout, so nothing waited for the new one.

## The cause: the #2990 cause

`usePanelLayout` (src/components/editorFoundation/usePanelLayout.ts, from #2952) sets the panel
sizes from measured bounds in a ResizeObserver callback, and React renders the new
`--ef-timeline-height` afterwards. Between the window resize and that render the page shows the
previous size's timeline. The spec polled only the viewport height, which the previous layout
can already satisfy, then read the timeline once. Class: test synchronization. The rule the test
protects is each size's settled layout; no documented rule covers the frames in between. This is
the cause #2994 fixed in `editor-groups.spec.ts`, and the shape #2990 and the 2990 evidence named
for this spec's 9d7accf failure.

## The fix

Before the one-shot readings, the step polls the timeline height until it meets this size's bound
(`toBeCloseTo(180, 0)` at the short sizes, `>= 240` otherwise), the same bounds the step asserts.
The one-shot readings and assertions after it are unchanged and now read the settled layout. No
assertion removed, no timeout or retry changed, no header line changed. The product is unchanged.

## Regression proof (fault injection, local, retries 0)

Injected through `page.addInitScript` at the start of the test, in temporary copies of the old and
new spec (never committed): every ResizeObserver callback is delivered 1500 ms late. (400 ms, the
2990 value, did not fail the old test here: `ready()` outlasts it on this machine.)

| Test | Injection | Result |
| --- | --- | --- |
| old (origin/main) | callbacks 1500 ms late | **fail**, `Expected: >= 240, Received: 180` at the phone size (`short-minimum.png` saved, no `phone.png`), the CI signature (j-0002) |
| new | callbacks 1500 ms late | **pass** (j-0002) |
| old | callbacks 400 ms late | pass (j-0001) |
| new | none | whole file, 5 repeats each, 10 of 10 (j-0003) |

## Stability under CI conditions

Rate, from CI history since the layout changed (#2952, merged 2026-12-06T09:30Z): 4 failures in
at least 441 readings (197 CI runs on `main` that were not cancelled, and 244 quarantine runs; both
run this spec). Taking every run as a reading makes the rate low, so the count high:
p = 4/441, about 1/110.

n >= ln(0.05) / ln(1 - 1/110) = 2.996 / 0.00913 = 328.

**Count, written before the run: 360**, as one run of `npm run trial:short-height-phone-layout --
--minutes 75` through `endurance.yml` on this branch (CI's one worker, retries off, a failing run
keeps its trace). Passing means 360 of 360. Chance of at least one failure at p = 1/110 if the
cause were still there: 1 - (109/110)^360 = 0.96.

Results: run 48289687466 (job 148278911741) on a322c6b, 360 of 360 passed in 39.5 min, retries off.

## Not checked

- The trial runs the test alone, not after its shard's neighbours. The fault injection is the
  proof that does not depend on load.
- `e2e/quarantine.json` is untouched. The spec leaves quarantine only through its normal passes.
