# Known traps for plan-run workers

Every plan-run brief links this file instead of pasting it, so a trap is written once and cannot
drift between briefs. Read it in full before you start. A coordinator that meets a new trap, or
sees one go away, changes this file on `main` (a small docs PR); workers read it at their source
SHA. What is specific to one plan (a production switch that stays off, a key never to read) is in
that plan's brief, not here.

## Landing

- **The coordinator stamps, you do not.** In a plan run the coordinator posts the `noacg/reviewed`
  stamp and turns auto-merge on, after checking your gates. Run `/check` and the cloud path of
  `/queue-merge` up to an open PR with the worker gates below green on your reviewed head, then stop and put
  the PR and the reviewed SHA in your receipt. Never dispatch `cloud-queue-merge.yml` with a
  verdict or enable auto-merge yourself: the harness refuses that as self-approval for some
  sessions and not others, and one path for every PR is what keeps the run predictable.
- **Worker gates on your reviewed head:** CI gate, the Codex review finished and its findings
  handled (ask `@codex review` at most once per head, for a coherent checkpoint or the final head,
  as Review checkpoints below says; Codex reviews only on open or on that request), and the
  configured evidence the CI gate carries (The configured suite below): the CI run on that head
  finished, its plan's `Configured selection` read. The coordinator verifies that CI run's
  `head_sha` equals your reviewed head. Reviewed itself is not a worker
  prerequisite: it may be pending or red until the coordinator stamps. After posting the pinned
  stamp the coordinator enables auto-merge with head checks before and after; GitHub still requires
  Reviewed and all required checks before admitting the PR. Recover an earlier Reviewed timeout
  through queue-merge, without delaying the auto-merge request.
- **Cloud GitHub access:** `gh`'s GraphQL commands (`gh pr view`, `gh pr merge`) are refused in
  cloud sessions. Use REST (`gh api`) or the GitHub tools, as the cloud path of `/queue-merge` says.
- Other plan-run PRs land meanwhile. If yours conflicts, merge `origin/main` into your branch;
  never rebase a pushed branch.

## Review checkpoints

One rule set for every review in a run: the Codex PR review, `/so` and the independent checker.
A fresh reviewer has none of the builder's or repairer's conversation. Give it the contract and
the evidence: the acceptance, the PR's evidence per criterion (changed behaviour and its proof)
and the exact base and head SHAs. It picks its own probes.

- **One outstanding request per head and scope.** A request is outstanding from the moment it
  is made until its result is on the PR. Opening the PR is the Codex request for its first head;
  a later head needs one `@codex review`. Codex's result is a review, a receipt comment or a 👍;
  its summary comment's `codex-review-state` shows `"status":"running"` for the commit meanwhile.
  A result belongs to its commit: a clean result on the same head in a closed earlier PR counts
  on its replacement once linked there.
  Never ask `@codex review` or start another `/so` on that head and scope while one is outstanding.
  Fix related confirmed findings together, run the focused checks, push one coherent checkpoint,
  then make one request for the new head. Commit locally between rounds and push once per round
  (queue-merge.md, one push per review round); skip the full configured dispatch on a head you
  know needs another repair. A new head voids a
  clean verdict on an older one; Delta re-review below is the one narrower re-review.
- **Spend a review only on a head that will stand.** Before a `/so` on a diff that adds an E2E spec
  or edits `scripts/growth-ceilings.json`, run the capacity check as CI does:
  `node scripts/growth-report.mjs fetch --out <file>`, then
  `node scripts/e2e-capacity.mjs --changed origin/main --growth <file>`. Leave a running reviewer
  alone until a new head is actually pushed; an interrupted one does not resume.
- **Repair limits are those of queue-merge and plan-run, unchanged.** Nothing here adds an
  attempt or lets a finding go unfixed.
- **The reply to each confirmed round** names its family (the rule it breaks) and class: product
  defect, faulty test expectation, infrastructure failure or delayed review.
- **Converge.** A reviewer names the class of a defect; the builder fixes every instance of that
  class in one checkpoint, not one line per round. A finding the PR already answered with a
  recorded reason is not raised again unless the code it rests on changed.
- **Pre-existing findings.** A confirmed defect in code this PR did not change that already exists
  on the base (it reproduces at the merge-base) is labelled pre-existing: it does not block the PR
  and is not a round. A defect in code the PR changed, or one it causes elsewhere, is its own. Fix it in its own commit only if
  `check.md`'s small, clear and contained test holds; otherwise file an issue and link it.
- **Round cap.** After three confirmed review rounds on one PR (any reviewer), stop patching and
  run the Repeated-family reassessment of the approach first. A warning, not an extra attempt.
- **Every row that is not Ordinary** keeps one fresh full `/so` on the final head, A or A+; a Risky
  row also has its Rules-first `/so`. A small change after that `/so` met the grade needs only a
  Delta re-review of that change, not a new full `/so`. The receipt names the row's class, and
  before stamping a row with no `/so` the coordinator confirms that the diff leaves state rules
  intact and stays outside Risky paths. When the class is in doubt, keep the full review.

| Scenario | When | What to do |
| --- | --- | --- |
| Ordinary | copy, docs, contained logic or tooling that sets or changes no state rule, outside every Risky path. Use this class only when the classification is clear. | `/check` and the Codex review only; no `/so`. |
| Delta re-review | a finished full `/so` met the grade on an earlier head of this PR, that head is an ancestor of the new one, and every commit since is a small change: it answers confirmed findings (any reviewer) on this PR, touches only the phase's notes or evidence, adds a reviewed exception entry to `scripts/growth-ceilings.json`, or is another small fix inside the files the full `/so` assessed that sets or changes no state rule | A fresh read-only `/so` on `git diff <assessed head>..<new head>` alone, given the earlier verdict, its head and the findings or reason the delta answers. It confirms each answer, the entry matches its recorded review, the notes match the evidence and any other fix does what its commit says, with the same A or A+ bar. A full `/so` instead when an answer touches files outside the findings' area, another small fix touches files outside the assessed diff, the delta touches a Risky path the assessed diff did not, includes a merge from main or a rebase, or the reviewer sees effects beyond the delta. `/check`, CI and the Codex request for the new head stay as they are. |
| Risky | the change sets or changes state rules: ownership; attempted, accepted and observed operations; unknown outcomes; other tabs or writers; revision-to-content identity; retries; reload and recovery. Always Risky, never Ordinary: `.github/workflows` and CI or landing scripts, migrations and `supabase/`, auth and account code, and any path an owner rule marks sensitive | Before coding, write those rules as observable lines in the phase notes and push them; the PR description repeats them under **Rules**. A fresh read-only `/so` challenges the Rules before any code. When the transitions are the feature, test them against a small reference model or oracle derived from the Rules, never one that repeats the production algorithm. A finding that exposes a product decision the spec never made goes to the coordinator before any patch. Later, list rules found after coding apart from those stated before. A fresh `/so` on the final diff, A or A+, as before. |
| Repeated family | two successive confirmed rounds (any reviewer) find variants of one missing rule, or a PR reaches the round cap | Stop patching. A fresh reassessment of the rule model or approach, given the Rules (if any) and the findings, comes first: a read-only `/so`, or plan-run's diagnose agent when the rounds are failed checks. Correct the model, then repair if an attempt remains. A warning, not an extra attempt: later findings still count. |
| Stalled | a request still outstanding 30 minutes after it was made (plan-run's idle threshold), or a reviewer session idle that long | Never clean, and no second request on that head. Report the gate pending in your receipt with its request time and head, and stop as for any pending gate. The coordinator treats it as a review-service wait that spends no attempt: it says on the PR that the request is stalled, which ends it as the outstanding one, then makes one new request or starts a fresh reviewer. No stamp until a real result. |

For the CI and landing path check, these globs are always Risky:

- Workflows and actions: `.github/workflows/**`, `.github/actions/**`.
- CI scripts: `scripts/ci-*.mjs`, `scripts/gates*.mjs`, `scripts/e2e-*.mjs`,
  `scripts/configured-*.mjs`, `scripts/surface-legs*.mjs`, `scripts/check-e2e-protection*.mjs`.
- Landing scripts: `scripts/jobs*.mjs`, `scripts/queue-pr*.mjs`, `scripts/cloud-queue*.mjs`,
  `scripts/merge-order*.mjs`, `scripts/check-stamp*.mjs`, `scripts/reviewed-status*.mjs`,
  `scripts/land-*.mjs`, `scripts/landing-*.mjs`, `scripts/candidate-dispatch*.mjs`,
  `scripts/pr-description*.mjs`, `scripts/db-push*.mjs`.

Other CI and landing scripts and changes to a state rule are still Risky wherever they live.

## The configured suite

- **It is a required part of your PR's CI gate (since ci06).** The `E2E plan` job's `Configured
  selection` step (its summary) says what your change owes: **triggered**, the configured specs it
  selects and why, run on a local stack by `Configured E2E n/m (selected, local Supabase)` and
  judged exactly by `Configured E2E verdict (selected)`; the **whole set** when the change touches
  the suite's shared ground (its helpers, `playwright.live.config.ts`, `supabase/`, ci.yml or
  `configured-suite.yml`, `.github/actions/`, dependency manifests, the planner or verdict),
  `api/` or `src/backend/` source no configured header names, or anything the offline plan
  escalates (a module a declared file imports selects that spec too); or **untriggered**, an explicit notice that the change selects
  no configured spec. The CI gate fails unless the jobs match that flag, so a green CI gate on your
  reviewed head is the configured evidence: put the CI run ID and the selection (mode, spec count)
  in your receipt. No separate pre-merge configured dispatch is owed.
- **What it does not cover.** The merge group is exempt (its plan says so): the combined tree's
  backend is not checked before merge. The full configured suite still runs on every landing
  (`configured-suite.yml` on the push to `main`), and the checker reads that run on the merge SHA.
  A quarantined configured spec leaves the PR selection unless your change edits it.
- **A full dispatch is for a reason, not a routine.** When the coordinator asks for one, or a
  repair has to reproduce a landing's configured failure: dispatch on your own branch.
  `configured-suite.yml` keeps one pending run per branch, so your dispatch does not cancel another
  branch's. Never cancel a run you did not start.
- Dispatch with `node scripts/candidate-dispatch.mjs dispatch --ref <your-branch>` from your
  worktree at the reviewed head, not a bare `gh workflow run`. It refuses a branch that is not at
  that commit, records the request first and prints the run ID GitHub gave it; put that run ID in
  your receipt. Before believing a run, or when an acknowledgement was lost, run
  `node scripts/candidate-dispatch.mjs reconcile <record>` and do what its `reason` says. Exit 0
  means your own run passed and every configured-suite run of your commit passed, on every
  attempt, and nothing else (3 is running or superseded: a run cancelled while pending never
  passes; reconcile your newer run's record). A failed attempt stays failing after a re-run; after a runner death the
  coordinator decides with a written reason. `--recover` re-dispatches at most once per record.
  It reads dispatch runs only: the push and scheduled runs on `main` are not in it. So for a commit
  already on `main` a pass here can stand beside a failed landing run; read that run instead.
- The full suite is four shards and takes about 12 minutes; the PR selection packs one local
  stack per ten measured minutes. Wait for either in a background job, so a cloud machine is not
  reclaimed; if your container restarts, start that wait again.

## A red gate

- **Fails, then passes on the same commit:** a flake. It goes to the quarantine route in
  `.agent-workflows/queue-merge.md` plus an issue, never a re-run chase. One re-run is allowed only
  for an infrastructure death (a runner lost, a service down), after a PR comment saying so.
- **Fails outside what your change can reach:** run a control on `main` without your change (the
  same workflow on your PR's base). If the control fails the same way, or the failing part is out
  of your diff's reach, file it as its own issue with both runs, say so in the PR and your receipt,
  and let the coordinator decide; it may accept the PR with a written reason in the ledger. Never
  change the judge: no test, threshold, timeout or workflow edit to get past it.
- Quarantined specs are listed in `e2e/quarantine.json`; read it rather than a list in a brief.

## Branches and machines

- Push only your own branch. Never push a diagnostic branch: run diagnostics locally or with a
  workflow input on your own branch. A cloud session cannot delete a branch it pushed, so every
  extra branch stays behind.
- **Playwright browser mismatch (#1647):** the session-start hook links a missing pinned build
  (for example `chromium_headless_shell-1228`) to the image's build under `/opt/pw-browsers`. A
  session started from an older commit can still miss it: symlink the folder by hand, with no
  repository change. Never run `playwright install`.
- Keep each new e2e test within the per-test ceiling:
  `node scripts/check-e2e-protection.mjs --changed origin/main`.
- Never merge or push `main`, never touch another worktree, and leave nothing running.
- **No squash after `main` moved:** `git reset --soft origin/main` followed by one commit silently
  reverts every file `main` changed since your branch point. Merge `origin/main` into your branch
  instead, and never rewrite a pushed branch.
- The coordinator's work block is not your deadline: it renews. Build the whole phase in one PR,
  and send your receipt as soon as CI is green on the final head.
- **Long command output goes to a file.** Run a test suite, build or log fetch with its output
  redirected to a file (`<command> > <file> 2>&1`), then read its tail (`tail -n 60 <file>`) and
  search the file for what you need. Output read whole into the session fills its context.
- **End your session once your PR is open and your receipt is sent:** finish your last turn. The
  coordinator owns the PR from there: do not idle, poll or wait for the merge. If it needs a
  repair it messages you or launches one. Waiting in a background job is for a gate you still owe
  before the receipt.

## Docs and reconciliation phases

- Just before you queue, read again every issue and PR your docs cite and correct anything that
  changed since you started. Fixes land while docs phases run; a matrix written in the morning can
  be wrong by the evening.

## Production and credentials

- Never change production settings or data, never query a production database, and never read or
  print a key or credential. A runbook or receipt you write contains none either: the repository
  is public.
