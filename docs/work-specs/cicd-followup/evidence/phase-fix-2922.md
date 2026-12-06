# fix-2922: the import-svg-credits Out poll

Owner-requested scoped flake repair during the cicd-followup run (#1967), started 2026-12-06.
Builder session on branch `claude/plan-cicd-followup-fix-q1206`, from `main` at 1073d68a.
Issues: #2922 (this cause), #2371 (quarantine incidents), #2768 (stale quarantine).
Row class: test-only fix (a spec and a trial script; no product, backend, migration or CI file).

## Four entries in one night: one cause or several

The brief named four specs that entered quarantine on 2026-12-05/06. Each recorded failing run
was read (job log, and for the three still open the failure's trace and page snapshot):

| Spec | Run, job | Failing line | Signature |
| --- | --- | --- | --- |
| `e2e/editor-foundation.spec.ts` | 47586919014, 145884079710 (shard 9/15) | 219 | `page.evaluate: Execution context was destroyed, most likely because of a navigation` |
| `e2e/playout-cues.spec.ts` | 47590359225, 145895137964 (shard 4/15) | 809 | `Plays 0:05` where `0:06` was expected |
| `e2e/editor-groups.spec.ts` | 47602010248, 145933545406 (shard 6/15) | 449 | group anchor off by 92.1 px |
| `e2e/import-svg-credits.spec.ts` | 47605016193, 145942657696 (shard 3/15) | 228 | `Timeout 7000ms exceeded while waiting on the predicate` |

Four shards, four signatures, four different mechanisms. The import-svg-credits failure is not
new: the same test failed at the same line with the same message on 2026-11-30 (job 142104518124,
run 46491269039), before any of the 2026-12-05 commits. The playout-cues one was already found and
fixed in the product by #2909 (landed 2026-12-06). The CI jobs build with `vite build` and serve the
build, so a dev server's dependency reload is not a shared cause. No shared helper or fixture
appears in all of them. Conclusion: no shared cause shown; one PR per cause, this one first.

## The cause

`imported artwork credits preserve the complete design and roll off the whole frame`, line 228:

```ts
await page.getByTestId('verb-out').click();
await expect.poll(() => text.evaluate(() => window.noacgCreditsTween)).toBeNull();
```

Out does not clear `noacgCreditsTween` in the click: it is a `stopCreditsRoll` call at time 0 of
the out animation (`src/templates/importedDesign/svg.ts:544`), so it runs on the graphic's next
GSAP tick. A poll read can come first. That read returns the live GSAP tween through `evaluate`,
and a live tween does not come back:

- Probe (job j-0003, at 1073d68a, local): the same test up to `pose(0.4)`, then one
  `text.evaluate(() => window.noacgCreditsTween)` raced against 20 s. Result: "still running after
  20s".
- The trace of the 2026-12-06 failure: after the Out click at t=243422 there is one read
  (`waitForSelector` at 243457) and nothing else for 7 s. The polls before it read every
  100 to 500 ms. The page snapshot shows "Nothing on air": Out worked.

So a single read that comes before the tick spends the whole poll. Class: test synchronization.
The product clears the tween as `stopCreditsRoll` says; no documented rule is broken.

## The fix

Each read returns whether the tween is null, never the tween:

```ts
await expect.poll(() => text.evaluate(() => window.noacgCreditsTween === null)).toBe(true);
```

`=== null` keeps the assertion exact (undefined or a live tween still fail). The file's two other
Out polls (lines 917 and 1595 on main, 920 and 1598 after this change; the same pattern on the output page) get the same change. No
assertion is removed, no timeout or retry changes, no wait is added.

## Regression proof (fault injection, local, one worker, retries 0)

Injected in `stopCreditsRoll` (`src/templates/importedDesign/creditsArtwork.ts`, never committed):
for the Out under test (tween held at progress 0.4) the tween is killed at once but set to null
300 ms later, so the poll's first read always meets a live tween.

| Test | Injection | Result |
| --- | --- | --- |
| old (origin/main) | none | pass (j-0001) |
| old | null 300 ms late | **fail**, `Timeout 7000ms exceeded while waiting on the predicate` at line 228, the CI signature (j-0007) |
| new | null 300 ms late | **pass** (j-0008) |
| new | never set to null | **fail**, `Expected: true, Received: false` at line 231 (j-0009): a real "Out leaves the roll running" defect is still caught |

## Stability under CI conditions

Rate from CI history. Window (the same rule for #2922, #2927 and #2930): the CI readings of the
failing test as it stands, from its file's last change before the failures to the quarantine
entry, one reading per push to `main` (CI, or the quarantine run while quarantined). The spec last
changed in ba44e861 (2026-11-30T11:16Z); both recorded failures (2026-11-30 and 2026-12-06) fall
after it. CI push runs on `main` from 2026-11-30T11:17Z to the entry run's start,
2026-12-06T03:47:31Z: 76 (`actions/workflows/ci.yml/runs?branch=main&event=push&created=...`,
`total_count`). p = 2/76 = 0.0263.

n >= ln(0.05) / ln(1 - 0.0263) = 2.996 / 0.02666 = 113.

The count written before the run was 300, from a window starting 2026-11-20 with no stated reason
(188 runs, p >= 0.0106, n >= 281; the second opinion on #2931 found that start date unexplained).
300 also covers the 113 the rule above asks for, so the count stands. **Count: 300.**

Run: `npm run trial:import-svg-credits-out-poll -- --minutes 70` through `endurance.yml`
(ubuntu-latest, CI's one worker, retries off), on this branch's head. Passing means 300 of 300.

Result: **300 of 300 passed**, zero failures (endurance run 47614397739, job 145971122949, on
46b2ea6, 55.5 min): "Trial verdict: 300 of 300 runs passed (300 asked for) - PASS".

## Not checked

- The spec runs alone in the trial, not after its shard's neighbours, so the runner is less loaded
  than in CI. The fault injection above is the proof that does not depend on load.
- Other reads in the spec return the tween inside an object where null is expected (lines 133,
  141, 717, 1014 after this change). They meet a live tween only when the product is already
  broken, so they are not a flake source; they would then hang instead of failing with a diff.
  Left as they are (raised as optional by the second opinion on 46b2ea6).
- `e2e/quarantine.json` is untouched. The spec leaves quarantine only through the normal passes.
