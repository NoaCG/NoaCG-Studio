# Fix #2923: the production-data quiz-bank flake

Scoped flake repair in the cicd-followup plan run (run issue #1967), outside its numbered phases.
Builder session on branch `claude/plan-cicd-followup-fix-production-data`, from `main` at
1073d68. Row class: test-only (the change is in `e2e/production-data.spec.ts` and a trial script;
no product state rule, backend, migration or CI file changes).

## The three quarantine entries

`e2e/production-data.spec.ts` entered quarantine three times (`e2e/quarantine.json` `released`,
count 3, last 2026-12-05), each after a fail-then-pass on one commit:

| Entry | Quarantine commit | CI run | Test and failure |
| --- | --- | --- | --- |
| 1, 2026-11-01 | 2c959f606 | [41359365006](https://github.com/NoaCG/NoaCG-Studio/actions/runs/41359365006) (push, E2E 5/15) | "Connect closes only once the save landed": the "Could not save" dialog's `gallery-backdrop` intercepted the second Connect click. This is #1603, fixed by cf05 (2af952425, 2026-11-03) and measured 100 of 100 on CI ([41589179967](https://github.com/NoaCG/NoaCG-Studio/actions/runs/41589179967)). Not seen since. |
| 2, 2026-11-04 | 675935690 | [41843719773](https://github.com/NoaCG/NoaCG-Studio/actions/runs/41843719773) (merge group, E2E 13/15) | "a quiz bank authored on the Data tab loads into the cue, ...": `cue-field-f5-opt-C` lacked class `on` (line 64 then), while f0 and f3 had loaded. |
| 3, 2026-12-04 | c6081a8c6 | [47243806550](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47243806550) (push, E2E 9/15, `dev` project) | The same test and assertion, `production-data.spec.ts:66:56`. |

Entries 2 and 3 are this fix. The sibling fix in #2894 (production-data-key-tick: account editing
paused after page load until the session is rebound) is a different mechanism: that spec is in the
configured suite with a signed-in account, while this one runs signed out on the dev server, where
account editing is never paused.

## Root cause

The Data workspace opens in its own browser tab (`openWorkspace` in `e2e/_workspace.ts`). Each tab
answers reads from its own in-memory copy of the saved documents. A write in the Data tab reaches
the Playout tab later: the Data tab announces the key on a BroadcastChannel once the write lands,
and the Playout tab re-reads it from IndexedDB (`adoptWrite`, `src/model/durableStore.ts`, "CROSS-TAB
INVALIDATION"). That delay is by design and documented there; closing it is #796.

The test typed the rows on the Data tab, called `settleDurableWrites(data)`, which waits only for
the Data tab's own writes to land, and then loaded a row on the Playout tab. In the 2026-12-04
trace (shard 9's `test-results-9` artifact) the last cell ("C", the correct answer) was filled at
243836 ms and `selectOption` ran at 243926 ms, 90 ms later. The Playout tab had not yet re-read that
last write, so `loadRow` (`src/components/home/ProductionPage.tsx`) copied the row with an empty
correct answer. A load is a one-time copy into the cue's draft, so the later re-read does not change
the cue, and the assertion waited out its 7 s.

Classification: test synchronization. No documented product rule breaks: cross-tab adoption is
documented as asynchronous, and a person cannot switch tabs and pick a row 90 ms after typing.
`e2e/cross-tab.spec.ts` met the same window on CI (run 37118664889) and waits for the other tab's
re-read for the same reason.

## Reproduction (fault injection)

The unchanged test passes on this machine (one run, 16.7 s). Per `e2e/AGENTS.md`, the race was
fault-injected instead of repeated:

| Injection (temporary patch in `adoptWrite`, reverted) | Test | Result |
| --- | --- | --- |
| Every re-read delayed 250 ms | unchanged | passed: `selectOption` waits for the row's label, and that wait covered most of the gap, so this injection was too blunt |
| Re-reads holding the completed row 2 delayed 1500 ms, so only the last cell's re-read is late | unchanged | **failed at `production-data.spec.ts:66:56`**, `cue-field-f5-opt-C` received `""`, f0 and f3 loaded: the CI signature to line and column |
| The same | fixed | **passed** |

## The fix

`settleIntoPlayout(data, page)` in the spec: it settles the Data tab's writes, then polls until
the Playout tab's copy of the productions (`durable.getItem('spx-gfx-shows')`) equals the Data
tab's. It waits on observable state, not on time. It replaces `settleDurableWrites(data)` at the
nine places where the Playout tab then acts on what the Data tab wrote: six that load a row, pick a
side or press Load next row, and three that press Take right after binding a field on the Data tab
(bindings are on the same production record, so the same window applies; the /check review found
these three, and they were converted in the same pass as the class). The places followed only by
an assertion on the Playout tab keep `settleDurableWrites`, because an assertion waits for its
state anyway, and the places that act on the Data tab itself need nothing more. No assertion, timeout, retry count or header line
changed. If the cross-tab announcement were removed, the wait would never end, so the spec still
guards it.

The helper stays in the spec rather than `e2e/_durable.ts`: a change there selects every spec that
imports it, while this one selects only `production-data.spec.ts`.

## Repeat-count brief (written and pushed before either CI run)

**Conditions, both runs.** `endurance.yml` on this branch, one `ubuntu-latest` runner, no backend,
`playwright.config.ts` with CI's one worker, retries off, the one test named by `--grep`, through
`scripts/configured-trial.mjs` (offline mode), as cf05 ran its trials. The trial runs the dev
server, as the failing `dev` project did.

**Pre-fix measurement.** `npm run trial:data-quiz-bank-measure` (300 runs, `--minutes 70`), on the
commit that adds this brief, which holds the unchanged spec.

**History rate.** CI history since the 2026-12-04 quarantine: the failing run 47243806550, then
`Quarantine (e2e/production-data.spec.ts)` in `quarantine.yml` on every main push until the release
(21 runs, 2026-12-04T01:50Z to 2026-12-05T22:34Z, all success): 1 failure in 22, r = 0.0455.

**Repeat count for the fixed test, decided by this rule before the stability run.** N must satisfy
1 - (1 - r)^N >= 0.95, so N >= ln(0.05) / ln(1 - r).

- If the pre-fix measurement has no failures, r is the history rate: -2.9957 / ln(0.9545) =
  -2.9957 / -0.0465 = 64.4, so N >= 65. **N = 100** (1 - 0.9545^100 = 0.9905).
- If it has failures, r is the measured rate k/n (n = the runs that finished), and
  N = max(100, ceil(ln(0.05) / ln(1 - k/n))).

**How N runs.** `npm run trial:data-quiz-bank-load` (100 runs, `--minutes 60`) on the reviewed head,
dispatched ceil(N/100) times; all of its runs count toward N. This line and the script were added
after the measurement started and before any stability run.

**Pass condition.** Every run passes, zero failures, and exactly N ran.

**A change to the rule after the measurement started.** The first version of this brief (ff56b6457)
said k/300 and "split over runs of at most 300". cde5dbaae, pushed after measurement run
47614713175 had started and before any stability run, changed it to k/n over the runs that
finished, and to dispatches of 100. The reason: at about 15 s per run, 300 runs do not fit in 70
minutes, so k/300 would understate the rate of a run cut short.

## Results

| Run | Head | Result |
| --- | --- | --- |
| Pre-fix measurement [47614713175](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47614713175) (`trial:data-quiz-bank-measure`, unchanged spec) | ff56b6457 | **281 passed, 0 failed.** The 70-minute cap interrupted run 282 (status `skipped`, no error) and 18 never started, so the trial's verdict is red for being cut short, not for a failure. k/n = 0/281. |
| Stability [47615289009](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47615289009) (`trial:data-quiz-bank-load`, fixed spec) | cde5dbaae | **100 of 100 passed, 0 failed, exactly 100 ran, verdict PASS** (20.5 min, 1 worker, retries off). |

The measurement had no failures, so by the brief's rule r is the CI history rate (1 in 22) and
N = 100. That rests on history, not on a rate measured here: a single test alone on a quiet runner
did not hit the window in 281 runs, while the failures came from loaded CI shards (busy runners,
two tabs, neighbouring specs). The mechanism itself is shown by the fault injection above, which
fails the old test at the CI line and passes the fixed one.

The spec is not in `e2e/quarantine.json` on main (it left by the automatic release route on
2026-12-05, 5d01f0163), so nothing is released here. If it fails and then passes on one commit
again, `ci.yml` puts it back through the documented route.

## Left for later

- `e2e/quiz-pilot.spec.ts` (about lines 45 to 52) settles a Data tab, closes it, then presses Load
  next row on the Playout tab: the same class, at low risk, because row 0 was complete long
  before. If a follow-up fixes it, move `settleIntoPlayout` to `e2e/_durable.ts` then. Found by the
  /so on cde5dbaae.
- The product fix for the cross-tab window is #796.
