# Fix: the selection-miss audit read a spent call budget as unreadable plans (#3445)

Run issue #1967 (cicd-followup plan run). Row class: ordinary tooling (the audit script, its
tests, this note). No selector code, no spec header line and no `Selection-audit-reset` trailer
is touched, so the audit window cf18 waits on does not move.

## Root cause

`budgetedGh` threw `call budget of N spent`. `originalPlanOf` and the red-run failure-set read in
`scripts/e2e-selection-misses.mjs` caught every error and returned `null`. A null plan is
`unknown` in `classifyAgainst` and a null failure set is the row `failure set unread` (also
unknown). So once the budget ran out, every remaining item read as "GitHub could not give the
plan", and the status read `misses` as if the window had been judged.

## Measurements

All on origin/main `6608d579` (2026-12-13), with full git history (the weekly workflow checks out
`fetch-depth: 0`; a shallow clone makes the audit fetch every range and is not a fair measure).
Command: `node scripts/e2e-selection-misses.mjs --days 14 --calls <N> --ref origin/main`.
Measurement runs bounded at 1000 calls each.

| Code | --calls | Calls used | miss | unknown | unread | Status line |
|---|---|---|---|---|---|---|
| main (before) | 100 | 100 | 6 | 14 | n/a | `blocked`; nothing says the run stopped early |
| main (before) | 1000 | 997 | 21 | 1 | n/a | `blocked`; complete |
| this branch | 100 | 100 | 10 | 1 | 9 | `blocked`; "Incomplete: the call budget of 100 ran out after 100 call(s), so the configured-suite.yml runs list and the culprit plans of 8 failing item(s) were left unread." |
| this branch | 1000 | 728 | 21 | 1 | 0 | `blocked`; "Read in full: 728 of a budget of 1000 call(s)." |

`blocked` is an open quarantine incident (Rule Q5), the same before and after. At 1000 calls the
verdicts are identical before and after: 5 selected, 21 miss, 1 unknown, 20 not-a-spec over 27
red ci.yml and 191 red configured-suite.yml runs. The one unknown (run 47648695809, culprit
`9d7accfe`) is a real one: that landing has no merge-group CI run, so no plan exists to read.

Where the 728 calls go (logged with a pass-through `gh` on PATH): 245 job lists, 229 annotation
reads, 218 job logs, 28 runs lookups, 8 workflow run lists. The red runs' failure sets dominate:
191 configured runs (most of them the publish-guard shard timeout of 2026-12-07 to 12-09, #3030)
each cost a job list, an annotations read per failing job and the verdict log.

## What changed and why it is the simplest effective fix

1. **A spent budget is not an unreadable answer.** `budgetedGh` throws `BudgetSpent`;
   `originalPlanOf` and the failure-set read let it through. Items it stopped are `unread`, the
   status is `incomplete` (only an open incident outranks it), and the report names the calls
   used, the budget and what was left. `unknown` keeps its meaning: a plan GitHub could not give.
   A configured run whose culprit reads the budget cut short keeps the plans it did read: a
   candidate that already left the spec out is a miss (Rule A3: one such candidate decides),
   anything else is `unread`.
2. **Fewer calls, same verdicts.** Offline, the newest culprit decides alone (Rule A2), so
   `plansToJudge` reads only its plan instead of three calls for every landing in the range; a
   run whose failing items are all job items reads no plan. A configured run's jobs are listed
   once and shared by the failure set and the verdict-log lookup. 997 to 728 calls on this window.
3. **A budget sized to the window.** Even at 728 calls the window cannot fit in 100: 191 red
   configured runs need at least two calls each before any plan is read. Skipping the reads of
   runs that only inherited a red main is not possible without reading them (Rule A2's
   `newlyFailing` needs every set), and dropping annotation reads would change which job items
   are listed. So the script's usage documents the cost model and the measured figure, and a
   14-day verdict is read with `--days 14 --calls 1000`. A smaller budget now says it is
   incomplete instead of looking judged.

Classification rules are unchanged: a flake in a spec its culprits did not select stays a miss,
unknown stays unknown when a plan truly cannot be read, and nothing becomes selected by default.

## Tests

`scripts/e2e-selection-misses.test.mjs` (18 pass):

- a spent budget throws through `originalPlanOf`; a missing run, plan job or plan line, and a
  failed call, still give null, which classifies `unknown`;
- `auditStatus` is `incomplete` with unread rows, even with a miss found, never clean, and the
  summary names the calls and what was left, with no "could not be read" wording;
- end to end, the CLI against a stand-in `gh` on PATH: 2 calls leave the failure set unread, 3
  calls leave the culprit plan unread (both `unread`, never `unknown`), 100 calls give the true
  `unknown` for a plan job that printed no plan, in 6 calls;
- a budget spent partway through a configured run's culprits keeps a miss already found and
  marks the rest `unread`; a job item stays `not-a-spec`; a null plan read in full stays `unknown`;
- offline `plansToJudge` reads one plan and gives the same verdict as reading them all, for each
  combination of selected, not selected, unread, quarantined and full; configured reads all.

Mutations: removing the rethrow in `originalPlanOf` fails two tests; catching `BudgetSpent` as
null in the failure-set read fails the end-to-end test.

## Follow-up outside this row

`.github/workflows/weekly-audit.yml` runs `--days 7 --calls 100`. On a week with many red runs
that now reports `incomplete` rather than a false `unknown`. Raising that budget is a workflow
change (a Risky path), left to the coordinator.
