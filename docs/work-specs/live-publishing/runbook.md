# live-publishing: preparation and start

Preparation only. The owner said on 2026-11-09: "create a planned run with all of these new things
we need to add, so we can start it later when we have time. We don't start it yet. Now we just
prepare the planned run." Until he says start, do not open a project, start a block, create the run
issue or arm triggers. This overrides plan-create's automatic handover.

## Prepared files

- `spec.md`: decisions, measured sizes, what must be true (with design-gate lists), test and
  measurement rules, acceptance and the nine phases.
- `phases.json`: the phase objects plan-create copies into the project, in order.
- `work.json`: the acceptance record, `agreed` with the owner's words (2026-11-09).
- `docs/work-specs/retire-hosted-control/`: phase 1's own spec, agreed on issue #2301.

## Before start

1. Done: the owner settled the plan on 2026-11-09 ("Agree."); every decision is recorded in the spec
   (O1 to O14, D1 to D6, S1 to S4, E1 to E5).
2. The interaction run has finished (the owner: "to start after the current interaction tab run").
3. Ask the owner, once, only what is missing: the authorization line (scope, start, an end date only
   if he gives one) and standing permissions in his words. Already given: "Our database migration
   is fine" covers a migration in phases 4, 6 or 7, in a quiet window when it is live-path; nothing
   else is granted.

## Start

Follow `.agent-workflows/plan-create.md` sections 3 to 6 with `phases.json` unchanged: project id
`plan-live-publishing-<start date>`, `wave-plan-store --open`, `run-supervisor register` and
`start-block`, the kit, one run issue, the heartbeat and the check-in. Then `/plan-run
live-publishing`.

## During the run

- Phase 1 rebases on current `main` right before landing.
- Phases 4 to 7 open with a design gate: the design lands as its own pull request only after an
  independent `/so` grades it A; product code follows in the next pull request. A design that cannot
  reach A without a behaviour choice the owner has not made goes to him as one question.
- A migration applies before the app that relies on it; a live-path one only when no production is
  live (`supabase/AGENTS.md`). Installing a migration and switching a feature on are separate steps.
- Every check the run can do, it does itself (spec, "How the agent tests and measures"). Hardware
  checks are listed for the final check and never counted as passed.
- A target the phase 2 numbers prove wrong goes to the owner before the phase that depends on it.
- Phase 9 is the owner's final check; `next` hands it over with the checklist phase 8 prepared.

## Phase 9 on hosted staging

Staging is a free project, so its database is small and a heavy evening can use it up. A soak on a
tired staging measures the project, not the product, and on 2026-11-22 two such soaks knocked it
over (#2684).

- **A soak checks staging first and refuses when it is slow.** `scripts/staging-health.mjs` times
  15 small reads and stops the run, in plain words, when their median is above 400 ms (healthy is
  about 130 to 220 ms from a runner). The soak and pairs instruments call it before they change a
  switch, and the soak calls it again after set-up, right before the timed run. A refusal is a
  result: write it down, let staging rest, and run later. Never raise the limit to get a run in.
- **60-graphic steps go last in an evening, never before a soak.** A 60-graphic save or publish
  writes 2.6 to 2.9 MB of database log and holds about 60 MB of database memory; both failing
  soaks came after such runs. Start an evening with the soaks and pairs.
- **How to run one.** The instruments are not on `main`: apply
  `evidence/phase-9-soak-gate/instruments.patch` on a scratch branch from `main`, then dispatch
  `hosted-latency.yml` from it with `spec` set to the instrument, for example
  `e2e/instruments/p9r-3p-prod.ts` (3 people, switches as production has them). Results are the
  `P9RESULT` lines in shard 1's log and the `hosted-results-1` artifact.
- **Since 2026-12-07 that dispatch runs on a local stack in hosted-like mode, not on staging**
  (`scripts/hosted-like.mjs`: about 200 ms added to every request, the free plan's 500 MB database
  cap). Staging is paused. The health check passes there (a median of about 205 ms), so a soak
  measures the product at hosted latency, never a tired project. It cannot show what staging's own
  resources do under the load; that half needs staging resumed and the staging path brought back
  into the workflow.
