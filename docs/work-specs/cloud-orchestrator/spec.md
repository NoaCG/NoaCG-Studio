# Cloud waves: the orchestrator runs in Claude Code cloud

Owner requirement (2026-12-03): move as much work as possible to the cloud, make the orchestrator
usable there, use the cloud machines for verification so GitHub Actions and the merge queue are not
clogged, and support long and overnight runs. Owner rulings the same day: the coordinator runs in
the cloud as well, not only the rows; waves run freely, without a plan approval step; each task
plans before it builds, with a second opinion that stops when it finds nothing; `medium` effort by
default and `high` only where needed; Opus only, no Fable.

## Problem

`/orchestrator` was last used for a wave on 2026-09-16. It sizes a wave by laptop memory and the
local job queue, runs rows as subagents on one machine, and leans on the cloud qualification
procedure for every launch. A cloud machine has 4 CPUs and about 13 GiB, enough for one row's build
and browser checks, not four. The scarce shared resource is GitHub's runners: each landing runs CI
on its pull request, its merge group and `main` (8 to 17 minutes each, measured over the last week),
against about 20 concurrent jobs.

## Behaviour

- A wave's coordinator is a Claude Code cloud session the owner starts from the Claude app, or a
  scheduled cloud task for overnight, with `/orchestrator <what> until <time>`.
- Each row is its own cloud session (`create_session`, measured in
  `../jev-svg-import/readiness.md`), so it verifies on a whole machine of its own before its first push.
- How many rows run follows GitHub, not memory: at most four in flight, and none launched while
  Actions has runs waiting for a runner.
- The coordinator owns every row's landing: it acknowledges repair ownership, subscribes to the
  pull request's activity and keeps one `send_later` wake armed inside the window (measured to
  survive a recycled machine, `../continuing-plan-preparation/send-later-wake-2026-10-20.md`).
- The wave file is archived in the private context repository (`runs/waves/`) at open and at the
  report, so the next wave, the weekly session and the laptop can read it.

Preserved: the boundaries pinned by `scripts/check-shared-instructions.mjs`, the work-list order,
the row brief, `/check` and `/queue-merge` for every row, the report and the retro. A local wave
(Codex, or a laptop session asked to run locally) keeps the subagent route in a short section.

Non-goals: changing plan runs, `queue-merge.md`, `cloud-delegate.md` or any CI workflow; removing
the CI run on `main`; retiring the older `wave-*` scripts (each a backlog item of its own).

### AC-1: The procedure is cloud-first and still holds its boundaries

`.agent-workflows/orchestrator.md` describes the cloud coordinator, rows as their own cloud
sessions, the four-row and queued-runs limits, PR subscription plus `send_later` for repairs, and
REST reads of GitHub (`gh` refuses GraphQL in the cloud). Layer: `scripts/check-shared-instructions.mjs`
(pinned boundary lines, line limit) through `npm run gates -- run --changed origin/main`.

### AC-2: Wave files are archived where every session can read them

The weekly review reads wave files from `docs/private/runs/waves/` as well as the local store.
Layer: a Node test in `scripts/orchestrator-week.test.mjs`.

### AC-3: A real cloud wave lands its rows

A cloud coordinator started with `/orchestrator` from this branch launches at least two rows as
separate cloud sessions on small backlog issues; each row's pull request lands through the merge
queue, and the wave's report arrives as the coordinator's final message and in the archive.
Evidence: `evidence/test-wave.md`.

### AC-4: Rows plan before they build, and reviews stop when clean

A row that is not Ordinary writes a short plan and gets one fresh Opus review of it before coding,
at `high` effort for a Risky row; one round, a clean result ends it (`.claude/agents/wave-row.md`).
`/check` reviews at `medium`, `high` for a Risky path. Layer: `scripts/check-shared-instructions.mjs`;
in use, AC-3's next wave shows the plan at the top of a row's pull request.

### AC-5: Opus at medium effort, no Fable

`.claude/settings.json` sets `model` opus and `effortLevel` medium; the row agents are Opus at
`medium` (`high` for `wave-row-deciding`); the Fable consult agent is removed and the wave plan
check refuses a Fable row. Layer: `scripts/wave-plan-check.test.mjs`. Not established by the docs:
whether a cloud session honours `effortLevel` from the repository's settings file; a cloud row
reports its effort in its `/check` stamp.
