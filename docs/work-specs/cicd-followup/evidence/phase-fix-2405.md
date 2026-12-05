# fix-2405: production-data-key-tick.spec.ts (#2405, #1874)

Builder notes for the flake repair of `e2e/configured/production-data-key-tick.spec.ts`
(4 quarantine entries, latest 2026-12-04, run 47318859240). The other spec named in the same
brief, `operator-outage-not-unpublished.spec.ts`, fails for an unrelated reason (a test poll across
a navigation) and is repaired in its own PR, #2872, with its notes in
`phase-fix-2405-outage.md`. The two share no cause: different tests, different signatures, and
the 2026-12-04 entries are only a shared date.

Row class: **Risky**. The fix changes when a press of a source's Pause or Resume is accepted on
the production page (attempted and accepted operations; reload and recovery).

## Every recorded entry

| Entry | Run | Where | Signature |
| --- | --- | --- | --- |
| 1 (2026-10-31) | 41238514372 | CI PR selection (#1872) | Resume step: row `paused` stays `true` for 10 s (Expected false, Received true) |
| 2 (2026-11-09) | 42600303380 | configured-suite, main | same, `:230:102` |
| 3 (2026-11-12) | 43136049556 | CI PR selection (#2398) | same, `:230:102` |
| 4 (2026-12-04) | 47318859240 | CI PR selection | same, `:230:102` |

All four are one failure: right after the reload that shows the row's Pause, the first press of
the source's button does not reach the row, and the retry passes.

## Root cause (product: a press silently discarded)

After a page load the app holds account editing paused until the signed-in session is bound to
the account's library again (`backend/syncController.ts` `startAutoSync` and its auth
subscription; `model/durableStore.ts` `canAuthorAccount`). While it is paused every show mutator
refuses (`patchShowChecked` returns the unchanged list and an error). The data panel's
Pause/Resume button (`components/home/SourcesLine.tsx` `SourceLine`, opened from the header's
Data indicator and the live dock) stays pressable in that window, and `toggleSourcePause` drops
the refusal, so the press does nothing and says nothing. The Data workspace's own Pause is not
exposed: it sits inside `AccountAuthoringGate`, which makes authoring controls inert while editing
is paused. The header panel's line is outside the gate.

In the spec the reload before the Resume press shows "paused" at once (from the local record), so
the press can land inside that window; the earlier Pause press waits for a "checked N s ago" read
first and is usually past it. An operator pressing Resume right after opening the page meets the
same dropped press.

### Fault injection (local stack, before the fix)

Local Supabase 2.111.0, `playwright.live.config.ts`, one worker, retries off. Four natural
repeats of the spec passed (8 tests, 3.5 min): the window is too short on an idle machine.

- Injection: a temporary patch in `durableStore.ts` that holds `setAccountAuthoringEnabled(true)`
  back until 6 s after load, on the fourth production-page boot of the tab only (the reload before
  the Resume step).
- Result: the spec fails at `production-data-key-tick.spec.ts:230:102`, `Expected: false,
  Received: true`, the recorded signature to line and column.
- Applied to every production-page boot instead, the earlier Pause press is dropped the same way
  (`:212:93`, row `paused` stays undefined): the defect is the button, not one step.

## Rules (written before coding)

- R1. While account editing is paused (`canAuthorAccount()` is false), a source line's
  Pause/Resume button in the data panel is shown with its current label and is disabled; a press
  does nothing and the operator can see it is not available.
- R2. When editing resumes, the same button becomes enabled without a reload, and one press then
  changes the source's `paused` locally and, for a published production, on the row, exactly as
  before.
- R3. No press of that button is accepted by the page and then dropped: the button is either
  disabled or its press makes the change.
- R4. What the line says is unchanged: its status words, its `data-state` and the button's label
  (Pause or Resume) follow the same inputs as before.
- R5. Nothing else changes: the reader, the lease, the row writer, the Data workspace's own Pause
  (already gated), and every other control.

Observable checks: the button's `disabled` attribute while editing is paused and after it
resumes; the row's `sources[0].paused` after a press; the spec's existing steps unchanged.

## Fix

(after the Rules review)

## Stability brief (written before the run)

(after the Rules review)

## Release

Not by hand. The spec leaves quarantine by its 20 consecutive passes on `main`
(`scripts/e2e-quarantine.mjs`, RELEASE_AFTER).
