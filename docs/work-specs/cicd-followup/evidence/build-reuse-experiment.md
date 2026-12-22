# Build reuse on main: an A/B experiment (Rules)

Owner-approved experiment, 2026-12-22 (run issue #1967, row build-reuse). On a push to main, the
Build job reuses the merge-group run's Build verdict for the same commit SHA instead of building
again. Half of main's commits (split by SHA) reuse; the other half build in full as a concurrent
control.

## Evidence

- PR #3726: merge-group run 50051641852 and main push run 50053712348 ran Build on the identical
  commit 14c9f058 (same SHA, tree 8d43e31c). The PR run's test merge fec48bc7 had the same tree and
  parents but a different SHA, so only the merge-group run tests the exact commit main receives.
- In two 7-day samples every main push SHA had a green merge-group Build on that same SHA:
  Nov 5-11, 120 of 120; Dec 10-16, 198 of 198. Dec main-push Build used 1,751 runner-minutes over
  215 merged PRs (about 8 min per landing; all CI was 422 runner-minutes per merged PR).
- Since 7209a32 (2026-12-22 06:36 UTC) the CLI package steps run in the Factory job, not Build.
  The 20 main push Builds after it took 384 to 565 s (mean about 7.7 min), so the saving per
  reused landing is still about 7 to 8 runner-minutes.
- Build uploads nothing. Its only consumers are its pass/fail verdict: `gate` (BUILD_RESULT) and,
  on a main push, `rerun` when it failed. `write-version.mjs` and `vite.config.ts` stamp the SHA
  and time into `dist/`, which no step uploads or reads. No script reads Build's duration.
- The node_modules cache is still saved from main: Factory, the E2E shards and other main push
  jobs run `./.github/actions/node-modules` with the same key.
- Precedent: nightly.yml skips its E2E shards when main's full push run is green on the same
  commit (land-3.md).

## Rules this change makes true

- R1. Only a `push` to `refs/heads/main` can reuse. Pull request, merge group and dispatch runs
  build exactly as before.
- R2. The split: a main push SHA whose last hex digit is even (0 2 4 6 8 a c e) is in the reuse
  half; odd is the control half and always builds.
- R3. The kill switch: the repository variable `CI_REUSE_MAIN_BUILD=off` makes every main push
  build. No commit is needed to set it, and reverting this PR removes the mechanism.
- R4. A reuse-half commit reuses only when a ci.yml `merge_group` run exists whose `head_sha`
  equals `github.sha` exactly, and that run's job named `Build` (latest attempt) has
  `status: completed` and `conclusion: success`. A run listed for the query but with a different
  head_sha never counts.
- R5. Anything else builds in full: no such run, a Build that failed, was cancelled, skipped or
  is unfinished, an API error or an unreadable answer, a missing token. The decision step itself
  never fails the job (`continue-on-error`, and the script exits 0 on its own errors); a step that
  dies leaves `reused` unset, which builds.
- R6. When it reuses, every later step of the Build job is skipped, the job concludes `success`,
  and the job summary plus a `::notice` name the source run's URL. When it builds, the summary
  says why (control half, kill switch, not main, no green merge-group Build).
- R7. Every Build job, on every event, writes the commit's tree hash and parent SHAs to its job
  summary (measurement only; it decides nothing).
- R8. Nothing else changes: the required checks `CI gate` and `Reviewed`, `gate`'s needs and
  logic, `rerun` (a reused Build is `success`, so it never triggers rerun), `after-gate`, the
  nightly, and every other job. The Build job's permissions become `contents: read` plus
  `actions: read`, nothing more. No retry, sleep, timeout or limit is added or raised.

## Trade-off

In December one main push Build failed on a SHA whose merge-group Build had passed (run
49414059336: a flaky CLI browser test; the re-run passed). On the same SHA a second Build carries
no new defect signal, only a second flake sample. Reuse loses about half of those samples. Flakes
still surface in PR and merge-group runs, and that particular test now runs in Factory, which is
not reused.

## Method and metrics

The split runs concurrently, so the two halves share the same queue, runner pool and change mix.

- Primary: runner-minutes per merged PR (all ci.yml job time over merged PRs) and main push Build
  minutes per landing, reuse half against control half, over 7 days. Then before against after,
  using cf03's comparability rule (phase-cf03.md, section 4) with its spread unchanged. This
  landing changes ci.yml, so it ends a side under that rule.
- Guardrails: time to merge, median and p95 (PR created to merged, and first merge-group run to
  merged); job queue wait p95 for pull_request and merge_group jobs.
- Expected: about 3.5 to 4 runner-minutes less per merged PR at the 50% split, and no change in
  time to merge (the push run is after landing).
- Stop rule: set `CI_REUSE_MAIN_BUILD=off` on any reuse whose source run head_sha differs from
  the push SHA, or any Build-class fault traced to a reused commit.

## Side finding (not fixed here)

The mean Build job grew from 6.0 min (Nov) to 11.2 min (Dec, before the CLI move) against its
`timeout-minutes: 15`.
