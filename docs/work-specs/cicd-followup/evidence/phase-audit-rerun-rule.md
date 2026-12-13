# Audit rule: a failure that passed on a rerun of the same commit is not a miss

Run issue #1967 (cicd-followup plan run). Owner decision of 2026-12-13, relayed by the
coordinator: "don't count failures that pass on a rerun". Row class: Risky (it changes the pass
criteria of the selection-miss audit cf18 waits on). Builds on #3449 (the budget fix) and lands
after it. No selector code, spec header line or `Selection-audit-reset` trailer is touched.

Why: the same code passed, so the change that landed did not break it. The audited run is red,
so neither ci.yml nor the configured verdict writes the flake into the quarantine store (both enter
a flake only behind an otherwise green run): there is usually no quarantine incident for it. The
row itself is the trace: every `passed-on-rerun` row is marked "flake: investigate".

## Rules (written before coding, corrected after the Rules-first review)

Terms: a *red run* is a red full run on main the audit reads (`ci.yml` or `configured-suite.yml`,
event push, latest attempt). A *spec item* is a failing item of that run that names a spec file.
*The commit* is the red run's `head_sha`.

- **RR1. New verdict.** A spec item is `passed-on-rerun` when GitHub shows that spec passing on the
  same commit by RR2, RR3 or RR4. It is listed in the table, marked "flake: investigate", and
  counted on its own summary line, never in misses or unknown. Its culprits' plans are not read
  for it.
- **RR2. The run's own retry (ci.yml).** The red run's job `E2E retry (failed specs, same commit)`
  concluded `success`, the spec is in the `specs` list that job printed
  (`{"specs":[...],...}`, scripts/e2e-retry.mjs; never `unreported`, which is a first run), and
  the spec item came from the annotations of one of that run's E2E shard jobs (name matching
  `^E2E \d+/\d+ `). A spec annotated by a shard but missing from the printed `specs` (a load
  error, a run-level error) gets nothing. Costs one log read per red ci.yml run whose retry
  succeeded. The retry refuses a spec the landing edited, so RR2 never excuses one.
- **RR3. The run's own retry (configured-suite.yml).** The suite runs with `retries: 1`. For the
  spec, the verdict log's `failing specs:` block (required; older logs without it give no
  evidence) has N entries, the log has exactly N `##[error]<spec> - <title> (<statuses>)` lines
  for it, the annotation cap was not passed (no "further spec(s) were not clean" line), and every
  one of those lines ends `passed`. Titles can repeat, so entries are counted, not matched by
  title. A status the existing pattern does not read (`timedOut then passed`) gives no evidence.
  Costs no call: the verdict log is already read.
- **RR4. Another run of the same workflow on the same commit.** Read with
  `actions/workflows/<file>/runs?head_sha=<sha>&status=completed&per_page=100`; a list that fails
  or holds 100 runs (maybe truncated) gives no evidence. A different run, conclusion `success`:
  - `ci.yml`: a push, merge_group or workflow_dispatch run (a pull_request run tests a merge ref,
    not the commit), the spec is an offline shard spec (`e2e/<name>.spec.ts`, never a catalog spec
    or a same-named file elsewhere), and its printed plan has the spec in `specs` or is `full`, and
    does not list the spec in `quarantined`. A green run means its shards ran green or failed and passed their retry, which
    is what the gate accepts. Costs that run's jobs list and plan log.
  - `configured-suite.yml` (events push, schedule, workflow_dispatch: it has no pull_request
    trigger): at the commit the spec is neither an allowed skip (`e2e/configured/expected-run.json`)
    nor in the quarantine store (`e2e/quarantine.json`), both read from git at the commit, the tree
    that run checked out. A green verdict needs every shard green, every report present and every
    skip allowed (configured-suite.yml, configured-verdict.mjs), so such a run passed the spec.
  Costs one call per run read, plus the ci.yml plan reads.
- **RR5. Attempts.** The audit reads runs and jobs as GitHub gives them, the latest attempt
  (`filter=latest` is the jobs API default). A later attempt that passed makes the run green or
  drops the spec from its failure set, so it is already not counted. Earlier attempts are not read;
  the contract names later attempts only.
- **RR6. Order.** RR2 and RR3 (no extra call) first; RR4 only for a spec item they did not excuse.
- **RR7. An excused spec leaves its run's failure set.** A spec that is `passed-on-rerun` at a run
  passed at that commit, so it is removed from that run's set before `newlyFailing` decides what
  the next runs introduced. A later run that fails it again introduces it and is judged on its own.
  RR4 is read for each spec a judged run introduces, for a spec it inherits when the next run with a
  read set fails it too (only then can an excusal change what is judged), and for each spec item of
  the last context run; an excusal can make a later run introduce a spec, which is then read in
  turn, until nothing changes. Evidence the budget stopped on a spec no judged row carries (any
  item of the last context run, a spec a judged run only inherits) is listed as an `unread` row,
  so the window reads incomplete.
- **RR8. No evidence excuses nothing.** When RR2 to RR4 cannot be read (a call fails, a log or plan
  does not parse, the cap hides a status, the commit's files are unreadable), the spec item is
  classified exactly as today and stays in its run's set; the run's failure set is never dropped
  for it. A spec that failed on every attempt and
  every run on the commit is classified exactly as today.
- **RR9. A spent budget is not missing evidence.** If the budget runs out while reading RR2 or RR4
  evidence, an item not yet excused is `unread` and the audit `incomplete` (#3449). An item RR2 or
  RR3 already excused stays excused.
- **RR10. Nothing else changes.** Status order (blocked, incomplete, misses, clean), quarantine
  incidents, resets, culprit ranges and every existing verdict rule are as before. Job items stay
  `not-a-spec`.

Notes. RR2 inherits the retry's refusal of specs the landing edited; RR3 and RR4 do not (a schedule
run has no `before`). This cannot move a miss: an edited spec is always selected. A spec that skips
itself at runtime reads as passed, the same standard the gate uses.

## Rules-first review

Fresh read-only /so (cloud session session_017SdbwQi2maaXXY8jYh8zRc) on 31affe4f: grade B, agree
with corrections. Its seven findings are answered above: RR7 (an excused spec leaves the set),
RR2's printed `specs` membership and anchored shard name, the corrected Why and flake mark, RR4's
scoped endpoint, truncation and quarantine check in both modes, RR3's counted entries, RR6's order,
and RR5 and the notes. It answered both questions yes: the in-run retry counts as a rerun, and the
configured inference is sound.

## Code review (/check, high)

Seven findings, all fixed in one checkpoint: an unreadable retry log dropped the run's whole
failure set (now no evidence, RR8); budget-stopped evidence on the last context run read as
complete (now an `unread` row, RR7/RR9); RR4 offline matched catalog specs and same-named files
(now offline shard specs only); RR4 accepted pull_request runs (now push, merge_group,
workflow_dispatch); RR4 skipped inherited specs whose next run fails them (now read); the
incomplete wording blamed culprit plans for rerun-evidence reads; the header's cost model left out
the new reads. Each of the first three is pinned by a test that fails when the fix is removed.

## PR review (#3454, 134d2b1)

One finding (P2), same class as the context-run finding above: rerun evidence the budget stopped
for a spec a judged run only inherits produced no row, so the window could read clean. Fixed for
every run, not only the context run; pinned by an end-to-end test at `--calls 8` that fails on the
old code.

## Result on current main

origin/main `6608d579` (2026-12-13), full history,
`node scripts/e2e-selection-misses.mjs --days 14 --calls 1000 --ref origin/main` (measurement run
bounded at 1000 calls):

| Rule | Calls | miss | unknown | passed-on-rerun | selected | not-a-spec | unread | Status |
|---|---|---|---|---|---|---|---|---|
| before (#3449) | 728 | 21 | 1 | n/a | 5 | 20 | 0 | blocked, complete |
| this change | 679 | 1 | 0 | 28 | 1 | 20 | 0 | blocked, complete |

`blocked` is the same open quarantine incident in both. Fewer calls: an excused spec needs no
culprit plan. Three more rows than before: RR7 lets a later run introduce a spec an earlier run
passed on its rerun, and that later run is judged on its own (all three also passed on their own
rerun).

- ci.yml: all 25 spec items passed the run's own retry (RR2). Spot check: run 48034035345's retry
  printed `{"specs":["e2e/svg-templates.spec.ts"]...}`. The former unknown (run 47648695809, no
  merge-group run for its landing) is among them: its retry passed the spec.
- configured: run 48048237410 `command-sequence.spec.ts` ended `(failed then passed)` and is
  excused (RR3). The one miss left is run 47837355750, `production-data-key-tick.spec.ts`
  `(failed then failed)`: it failed on every attempt, so it is classified as before.

## Tests

`scripts/e2e-selection-misses.test.mjs` (24 pass): RR7 inheritance (an excused spec at run N, a
real failure at N+1 is introduced there); RR2 needs a green retry and the spec among its printed
`specs` (never `unreported`, never a load error the retry did not run, never an unreadable log);
RR3 counts duplicate titles, refuses past the cap, without the exact block and for `timedOut`;
RR4 needs the other run to have run the spec and not quarantined it, and an unread manifest is no
evidence; the summary and table list `passed-on-rerun` without counting it, and an incident still
blocks. End to end against a stand-in `gh`: excused by the run's retry, excused by a green
merge-group run, not excused by a green retry that did not print the spec, and a budget spent while
reading another run's plan gives `unread`.
