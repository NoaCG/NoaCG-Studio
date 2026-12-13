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
  - `ci.yml`: its printed plan has the spec in `specs` or is `full`, and does not list the spec in
    `quarantined`. A green run means its shards ran green or failed and passed their retry, which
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
  RR4 is read for each spec a judged run introduces and for each spec item of the last context run;
  an excusal can make a later run introduce a spec, which is then read in turn, until nothing
  changes.
- **RR8. No evidence excuses nothing.** When RR2 to RR4 cannot be read (a call fails, a log or plan
  does not parse, the cap hides a status, the commit's files are unreadable), the spec item is
  classified exactly as today and stays in its run's set. A spec that failed on every attempt and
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
