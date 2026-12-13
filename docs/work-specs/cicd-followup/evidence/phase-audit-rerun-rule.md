# Audit rule: a failure that passed on a rerun of the same commit is not a miss

Run issue #1967 (cicd-followup plan run). Owner decision of 2026-12-13, relayed by the
coordinator: "don't count failures that pass on a rerun". Row class: Risky (it changes the pass
criteria of the selection-miss audit cf18 waits on). Builds on #3449 (the budget fix) and lands
after it. No selector code, spec header line or `Selection-audit-reset` trailer is touched.

Why: the same code passed, so the change that landed did not break it. The flaky spec still
blocks through its quarantine incident (Rule Q5), which this rule does not touch.

## Rules (written before coding)

Terms: a *red run* is a red full run on main the audit judges (`ci.yml` or
`configured-suite.yml`, event push). A *spec item* is a failing item of that run that names a
spec file. *The commit* is the red run's `head_sha`.

- **RR1. New verdict.** A spec item is `passed-on-rerun` when GitHub shows that spec passing on the
  same commit by one of RR2 to RR4. It is listed in the table and counted on its own line in the
  summary, never in misses or unknown, and keeps its flake mark. Its culprits' plans are not read
  for it (the verdict does not depend on them).
- **RR2. The run's own retry (ci.yml).** The red run's job `E2E retry (failed specs, same commit)`
  concluded `success`, and the spec item came from the annotations of one of that run's E2E shard
  jobs (`E2E <n>/<m> (...)`). That job re-runs exactly the spec files the shards failed, on the
  same commit, and refuses (fails) when it cannot: a spec the landing edited, more than one dead
  shard, or nothing to re-run (`scripts/e2e-retry.mjs`). A spec item from any other job (the
  Factory gates, the catalog gate, the retry job itself) gets nothing from RR2. Costs no call: the
  jobs list and annotations are already read for the failure set.
- **RR3. The run's own retry (configured-suite.yml).** The suite runs with `retries: 1`. Every
  test of the spec that the verdict log lists as unclean ends `passed` in its annotated statuses
  (`##[error]<spec> - <title> (failed then passed)`), and every unclean test of that spec has such
  a line (the log's `failing specs:` block, when printed, names them; past the annotation cap the
  missing lines mean no evidence). Costs no call: the verdict log is already read.
- **RR4. Another run of the same workflow on the same commit.** A different run of the same
  workflow file with the same `head_sha`, completed with conclusion `success`, that ran the spec:
  - `ci.yml`: its printed plan (`plan: {...}` in its `E2E plan` job) has the spec in `specs`, or is
    `full` and does not list the spec as quarantined. The merge-group run of the landing is
    already read for the newest culprit; any other run costs its jobs list and plan log.
  - `configured-suite.yml`: an event other than `pull_request` (push, schedule, dispatch run the
    whole configured set), and at that commit the spec is neither an allowed skip
    (`e2e/configured/expected-run.json`) nor in the quarantine store (`e2e/quarantine.json`),
    both read from git at the commit, which is the tree that run checked out. A green verdict
    requires every expected spec to run (an unexpected skip is red), so such a run passed it.
  Costs one call per red run with spec items (the runs of that workflow on that commit), plus
  the plan reads above when a candidate exists.
- **RR5. Later attempts of the same run need no new code.** The audit reads the run list and the
  jobs list as GitHub gives them, which is the latest attempt (`filter=latest` is the jobs API
  default). A later attempt that passed makes the run green or drops the spec from its failure
  set, so the spec is already not counted. Tested by fixture, not changed.
- **RR6. No evidence excuses nothing.** When the evidence for RR2 to RR4 cannot be read (a call
  fails, a log or plan does not parse, the annotation cap hides a status, the commit's files are
  unreadable), the spec item is classified exactly as today. A spec that failed on every attempt
  and every run on the commit is classified exactly as today.
- **RR7. A spent budget is not missing evidence.** If the call budget runs out while reading
  RR4's evidence, the item is `unread` and the audit `incomplete` (#3449), never classified as if
  there were no rerun.
- **RR8. Nothing else changes.** Status order (blocked, incomplete, misses, clean), quarantine
  incidents, resets, `newlyFailing`, the culprit ranges and every existing verdict rule are as
  before. Job items stay `not-a-spec`.

## Questions for the Rules-first review

1. RR2 reads the run's own retry job as "a rerun". The owner's wording names "a later attempt of
   the same run, or another run of the same workflow". The retry job is the in-run rerun of
   exactly the failed files on the same commit, which is the owner's intent ("same code passed").
   Is counting it right?
2. RR4's configured clause infers "ran and passed" from a green full verdict and the commit's
   manifest and quarantine store, without a per-spec pass line. Is that sound?
