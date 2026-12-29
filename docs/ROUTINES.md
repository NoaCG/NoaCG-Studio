# Standing routines

Scheduled Claude Code tasks that run on TIME, not on a commit - the whole point, because CI fires on
a push and so never notices that a week went by, a dependency aged, a competitor shipped, or
somebody left feedback nobody read.

They live per machine, not in this repo, under `~/.claude/scheduled-tasks/<id>/SKILL.md`, and run
while Claude Code is open. The market review is the exception: it runs in the cloud.

| Routine | Cadence | Task id | Reaches the owner |
|---|---|---|---|
| Morning brief | daily 07:00, before the wave is planned | `daily-morning-brief` | only when something needs him |
| Delegation tooling update | Tuesdays, when switched on | `codex-update-check` | only when an update broke |
| Market review | 5th (full) and 19th (short) of the month, 10:12 | a cloud scheduled task | twice a month |
| Quality / refactor review | 15th of the month, 10:00 | `monthly-quality-review` | monthly |

These four routines remain. The delegation tooling update runs only once the owner
switches it on in the scheduler. Two former routines are now part of the ongoing work: the What's new
update (see "Every few days" below) and, from 2026-12-29, the weekly owner session (see "Weekly - the
owner's part of the Tuesday report").

## Product information after dashboard retirement

The **NoaCG product brief** is a separate Codex routine on Tuesday mornings, using the owner's
existing personal timezone. Its canonical procedure is `.agent-workflows/noacg-product-brief.md`.
It reads current main through GitHub and aggregate product data through the connected Supabase
project, so it does not depend on an open Claude Code window or a surviving local checkout.

It covers new/existing users, activity, spend, failures, feedback and relevant new models for the
NoaCG graphics harness. The existing Agent Harness Weekly concerns orchestration tooling and
is a different report. The Tuesday report may reference the product brief rather than
repeat its counts; the alignment and daily incident routines continue. Missing data is reported
as missing. Weekly reporting does not promise immediate outage detection.

## The two rules

**Routines report; sessions write.** A routine that finds something says what to do and stops. It
writes no file, files no issue and starts no work. When it has something worth doing, it ends with
ONE fenced block the owner can paste as the prompt of his next `/orchestrator` wave (owner,
2026-10-08): he decides at once, the wave does it, and nothing is left on disk to go stale. A
finding he does not paste is not lost: the next run measures again, and what still matters comes
back on its own. Agents write new files readily and almost never delete them, so a routine that
files nothing is the only kind that cannot pile up.

No routine writes anything.

**Silence is the default on a daily.** A routine that speaks every morning is a routine that gets
skimmed and then ignored. The morning brief says nothing on a clean night, and that is not a bug to
be helpfully fixed later.

## Every run starts from current main

The desktop app cuts each run's worktree from its own last fetch of `main`, which can be a landing
or more behind. Step 0 of `scripts/hooks/cloud-session-setup.mjs` fetches and fast-forwards a
clean worktree with no commits of its own before any tool runs, and prints one `Freshness:` line
when it moved. Folder guidance loads when a file is read, so it is then current. The root
`CLAUDE.md`/`AGENTS.md` is the exception: the client reads it at launch, before any hook, so when it
changed the hook prints the current root contract, which replaces the startup copy.

What still comes from the starting commit is what the client reads at launch: the session's hooks,
permissions and skill list. A change to those takes effect on the next run. The primary checkout,
a detached HEAD, a dirty tree and a branch with its own commits are never moved, only reported.

## Daily - the morning brief

`daily-morning-brief`, 07:00 Helsinki, so the verdict is in hand **before the morning wave is
planned** (owner, 2026-08-29). A report that lands after the wave has started cannot change what the
wave does.

It answers three questions that arrive at the same moment and used to be three separate routines:

1. **What is still broken now**, after the night's noise settled - the CI verdict. GitHub already
   emails when a run fails, so a break that went red at 21:00 and was fixed by 04:00 is never
   repeated here. Resolved is silent.
2. **What the queue did overnight** - `npm run night:report` over the last twelve hours:
   what landed, what refused and under which refusal kind, what the queue repaired by itself, and
   what still needs a person, each with the command that answers it. It groups by the kinds
   `refusalGuidance` (`scripts/jobs-store.mjs`) already owns rather than inventing a second
   vocabulary that would drift from the one the queue acts on.
3. **What did not run at all** - silence never sends an email, so a cron that stopped firing is
   invisible everywhere else. That covers `nightly.yml` and `configured-suite.yml`.

**Why these three are one routine.** They were written separately and the seams showed. The night
report was documented to run "just before" the CI verdict so the two would arrive together, which is
an admission that they are one answer to one question: *does this morning need me?* The
configured-suite cron check was a standing task created for a specific investigation in August 2026;
its finding has long since resolved and what remains of it is one line inside silence detection. Two
of the three had also drifted out of existence - see "What the table used to claim" below.

It writes nothing. When it speaks, it ends with one prompt per problem for the next wave.
`npm run night:report` on demand answers the same question over any window (`-- --hours 24`,
`-- --since 2026-09-04T18:00`, `-- --json`).

**Since 2026-10-02 it also reads the capability re-probe.** The brief runs
`node scripts/harness-usage.mjs --landed --hours 1` and speaks when that prints a `FAILED RE-PROBE`
block, quoting the block with its evidence lines: a wave routing on a claim that was measured false
is something this morning needs the owner or the orchestrator to know. With no such block it says
nothing about it. The scheduled task was edited to say so on 2026-10-01 with the owner's approval.

## Weekly - delegation tooling

Weekly on Tuesdays (owner, 2026-12-23), instead of daily at 09:17. The owner switches the task on by
hand, so this page does not say whether it is running.

`codex-update-check` upgrades the Codex CLI, the Codex plugin and the Antigravity `agy` CLI on
sight, verifies each one, and rolls back automatically if verification fails. **It is the only
routine that acts rather than reports**, which is exactly why it is not folded into the morning
brief: an alert-only brief that quietly installs things is a brief nobody can trust. It speaks only
when something changed or a rollback happened.

**Since 2026-09-09 it also names what its own upgrade invalidated.** `scripts/harness-capabilities.json`
pins every capability observation to the version it was measured on, so upgrading a CLI silently
turns those observations into claims about a build that is no longer installed - and the routing
step reads them as fact. This routine is the only thing that knows the moment a version moves, so
after an upgrade it runs `node scripts/harness-usage.mjs --landed` and reports the count if any are
now unverified. It never re-probes and never edits that file: the freshness rule here is that a
check REPORTS and nothing auto-upgrades.

The cadence argument is the measurement. **The CLIs update daily and the observations were
re-probed never** - the first full re-probe, on 2026-09-09, found five of eleven false. The report
belongs where the invalidation happens, so it comes with the upgrade itself. On a weekly cadence one
run can cover several releases, and an upgrade made by hand between runs is reported at the next one.

**`--landed` is not optional there.** Without it the report describes whatever commit the checkout
sits on: measured the same day, this repo's orchestrator worktree was eight commits behind and
reported eleven unverified observations that had just been measured, off the same installed builds.
If that flag is ever rejected as an unknown argument, the checkout predates it and the routine says
so rather than reporting a number
([`docs/backlog/a-tracked-data-file-read-from-the-local-checkout.md`](https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/a-tracked-data-file-read-from-the-local-checkout.md)).

**Since 2026-09-30 an unverified observation can be re-probed, and a failed re-probe is printed.**
`npm run harness:reprobe -- run` re-runs each observation that has a cheap bounded probe, one at a
time, and appends each verdict (holds, failed, partial, not probed) with every fallback it observed
to `<git-common-dir>/noacg-reprobe.jsonl`, beside the job store. It never spends API money and never
makes a Codex model call, and it never edits `harness-capabilities.json`. `harness-usage.mjs` reads
the ledger: a re-probe that failed on the installed build prints first as `FAILED RE-PROBE`, one that
held counts as backed, and the rest show their last re-probe. The morning brief now reads that block
(see "Daily - the morning brief"); neither routine runs the re-probe itself.

## Weekly - the owner's part of the Tuesday report

From 2026-12-29 this is not a scheduled task. The scheduled task that did it, `weekly-owner-session`
(Tuesdays 09:15), is retired. The project's morning report on Tuesdays carries the part that is still
useful:

- **The week's plan**, in four or five sentences, the last one saying what is not being started.
- **At most three questions about direction.**
- **The owner's own requests that nobody has started.**
- **Feedback counts.** Counts travel and words do not: `--count` never asks the database for the
  message column, so what a person wrote stays behind the private operator access.
- **Freshness**: what `docs/STACK_FRESHNESS.md` tracks and has aged. Nothing auto-upgrades.

It leaves out alarms, failed checks and unfinished work, because the ongoing work follows those every
day, and usage numbers, because the owner watches those directly.

**The questions use the ask-test the repo already has, not a second one.** The invariant
`root/question-owner-names-reason-own-text` names when a question is the owner's. For this report the
test reads: *would the answer change what we build or in which order, in a way no model can derive
from the docs?* A technical question, a merge conflict, a "which first" the plan already answers, and
anything of the form "is this okay?" all fail it and are decided without asking, recorded where
the owner can revert them.

**Unanswered is not a stop.** Without an answer, the plan stands and the work goes on.

**Answers get recorded** by the ongoing work: direction in `docs/GOALS.md`, a rule or a plan
in its scoped doc, private context in `docs/private/`.

`.agent-workflows/orchestrator-week.md` stays as the procedure of the `/orchestrator-week` command,
for a full session on demand.

## Twice a month - the market review

What other live graphics products can do, what they released and plan, what their users struggle
with, and where NoaCG is ahead, equal or behind, measured against `docs/GOALS.md` and the
changelogs as they stand that day. The 5th is the full look, with one deeper comparison whose
subject changes each month; the 19th is a short one for the products that move fastest.

It replaced the local task `monthly-competitor-review` on 2026-12-29. It runs as a scheduled task on
claude.ai, in a cloud environment with no repository, keys or saved notes, because it reads the open
web. So it reads this repository as any visitor does, and each run looks back a little further than
the last one (35 and 18 days) instead of remembering it.

**It reports and never writes.** Its facts are checked at the source, and what it says NoaCG lacks is
checked against the code, before anything becomes an issue. A product's terms of use are followed: a
site that forbids automated reading is not opened.

## Monthly - quality and refactor review

Three to seven ranked proposals about the SOURCE, plus the Supabase advisor baseline, CI and e2e
cost, and context-window cost: the grandfathered-debt list in `docs/ARCHITECTURE.md`, lint
suppressions, oversized modules, duplication, dead code, verification gaps, the month's churn - each
with a measured cost, a size, and what would prove it did not break. Every run covers all four
areas, because the point of a fixed set is that a quiet area proves itself quiet.

**Deliberately code only.** The written surface - stale docs, contradictions, instructions that did
nothing - is each wave's retro (`.agent-workflows/orchestrator.md`, step 6). This one owns code and
hands any doc defect over. Two reviews that overlap get read as one, then neither.

It ends with one ranked prompt for the owner's next wave and files nothing; a month with nothing
worth a branch says so and prints no prompt. It is deliberately not merged with the market
review, though both produce ranked findings: two reviews in one prompt get
read as one, then neither.

## Every few days - the What's new update

Not a scheduled task on a machine: it is written as part of the ongoing work, after bigger changes
and every few days (owner, 2026-12-23). `npm run whats-new:draft` gathers what landed since the newest note and
what the CLI and Bridge changelogs say; the writer follows `docs/whats-new/README.md` and passes
`npm run check:whats-new`. When nothing big landed, nothing is written. The note lands through the
merge queue like any branch and is published without a review first. The scheduled task that drafted
it twice a week, `whats-new-twice-weekly`, is paused.

## What the table used to claim

Recorded because it is the failure mode this file exists to prevent, and it took a direct question
from the owner on 2026-09-08 to surface it. A table that describes routines nobody has checked
against the scheduler is worse than no table: it reads as a verified inventory.

- **`nightly-queue-night-report` was listed and never existed.** The table said so in its own text
  and the note was six days old. The night report now runs as part of the morning brief.
- **`configured-suite-cron-check` had a task directory but was never registered**, so it had never
  run once. Its live remnant is one line of silence detection inside the morning brief.
- **`monthly-quality-review` was scheduled weekly**, cron `0 10 * * 2`, and its own description
  called it weekly while this file called it monthly. It had been running four times a month. Now
  `0 10 15 * *`, as documented.

The check that catches this next time is cheap: list the scheduler on the owner's computer, compare it
to this table, and say which side is wrong. `/orchestrator-week` includes it when run by hand.

The three superseded tasks - `nightly-ci-morning-report`, `weekly-feedback-and-freshness`,
`weekly-orchestrator-review` - are **disabled, not deleted**, and their descriptions say what
replaced them. They are years of tuning that took real incidents to earn, and a disabled task costs
nothing; if a merged routine turns out worse than the pair it replaced, the old prompt is still
there. Listing the scheduler therefore shows more tasks than the table, the three disabled ones
among them, which is why the table above is the one that counts.

## The parked mail digest

`.github/workflows/feedback-digest.yml` would mail the inbox nightly instead. Built, tested and
scheduled, it stays **inert-green**: with its secrets absent it prints a notice and exits 0. Turning
it on needs a Gmail app password (two-step verification on, then
<https://myaccount.google.com/apppasswords>) and four `gh secret set` commands - `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `FEEDBACK_DIGEST_SMTP_USER`, `FEEDBACK_DIGEST_SMTP_PASS`. Parked
because that is five minutes nobody has spent, not because it is wrong.
`npm run feedback:digest:dry` shows what it would send, with no configuration at all.
