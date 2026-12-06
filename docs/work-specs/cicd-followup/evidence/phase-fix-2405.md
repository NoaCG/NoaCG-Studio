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
- R3. No press of that button is accepted by the page and then dropped: from the render after
  editing pauses the button is disabled, and a press that beats that render is refused by the
  handler before it starts anything (the button's state is the authority; the guard only covers
  the sub-frame between the switch and the render).
- R4. What the line says is unchanged: its status words, its `data-state` and the button's label
  (Pause or Resume) follow the same inputs as before.
- R5. Nothing else changes: the reader, the lease, the row writer, the Data workspace's own Pause
  (already gated), and every other control.

Observable checks: the button's `disabled` attribute while editing is paused and after it
resumes; the row's `sources[0].paused` after a press; the spec's existing steps unchanged.

### Rules review

A fresh read-only `/so` (session_017SdbwMATtjZrDC28Lyoy7Y) on head df393273: AGREE WITH
CORRECTIONS, grade A. Cause supported (F1); no other surface has the hole: `SourceLine` is the one
component behind the header Data indicator and the live dock, the Data workspace's and the
Audience workspace's Pause sit inside `AccountAuthoringGate`, and the line's other controls do not
write the show record (F2). Corrections folded in: the reasons for disabling rather than holding
the press (F3, below), R3 reworded with a handler guard (F4), a comment in the spec recording the
fault injection and a deterministic check of R1 and R2 (F5).

Why disabled, not held (a departure from the wording of e2e/AGENTS.md "fix the handler so it holds
the gesture until it can be honoured"):

- Editing can stay paused for as long as the operator is not signed in again (an expired session,
  a failed binding: `syncController.ts`). A Resume held for minutes and applied later is a surprise
  on air.
- The press is a toggle computed from `!source.paused` when it is made. Two held presses, or one
  held across another page's change to the row, would apply a stale direction.
- The product already treats authoring this way while editing is paused: `AccountAuthoringGate`
  makes the Data workspace's controls inert. This line was outside the gate.

## Fix

- `src/components/home/SourcesLine.tsx`: `SourceLine` reads `useAccountAuthoring()` and disables
  its Pause/Resume button while editing is paused (R1, R2; label and status unchanged, R4).
  `toggleSourcePause` returns at once when `canAuthorAccount()` is false (R3).
- `e2e/configured/production-data-key-tick.spec.ts`: no step changed. A header comment records the
  fault injection; a new step after the Resume/Pause cycle pauses editing through the app's own
  switch (`setAccountAuthoringEnabled(false)`), expects the button disabled, resumes it and expects
  it enabled again, with no reload (R1, R2, deterministic).

### Verification (local stack, retries off, one worker)

| Run | Code | Result |
| --- | --- | --- |
| Whole spec, no injection | fixed | 2 passed (46.5 s) |
| Injection on the fourth production boot (the recorded step) | fixed | passed (32.7 s): the Resume click waits for the enabled button |
| Injection on every production boot | fixed | passed (36.3 s) |
| Mutation: `disabled` removed, no injection | fixed spec | failed at the new step: `toBeDisabled`, Received enabled |
| Injection on the fourth boot (before the fix) | old | failed at `:230:102`, the recorded signature |

## Stability brief (written before any run)

Rate from CI history since the first report (#1874, 2026-10-31): configured-suite on `main` ran
577 times to 2026-12-05 and recorded this failure once (run 42600303380); the other three entries
were PR selections, whose denominator (1,612 CI pull-request runs, not all selecting the spec) is
larger still. So r = 1/577 = 0.00173 at most from `main`, and N >= ln(0.05) / ln(1 - r) =
-2.9957 / -0.001735 = 1,727 runs, about 24 trials of 75 at about 45 minutes each.

That is not a bounded run, so none was dispatched. A natural repeat at a rate this low proves
little (e2e/AGENTS.md: a race is fault-injected, never repeated harder). The evidence instead:
the injection reproduces the recorded signature on the old code and passes on the fixed code at
any boot; the new step fails deterministically without the fix. The remaining check is the
spec's 20 consecutive passes on `main` before it leaves quarantine. This gap against the brief's
step 5 is reported to the coordinator in the receipt.

## Release

Not by hand. The spec leaves quarantine by its 20 consecutive passes on `main`
(`scripts/e2e-quarantine.mjs`, RELEASE_AFTER).
