# The job runner - one queue per machine for browser-driving work and merges

Status: **steps 1, 3 and 5 BUILT (2026-08-25); step 2 revised on contact; step 4 not started.**
It replaces the "merge lock" idea from the same session - the queue IS the lock, and building
both would be two mechanisms for one job.

- `scripts/jobs-store.mjs` - the state and the arithmetic, unit-tested in `jobs-store.test.mjs`
  (in the build gate).
- `scripts/jobs.mjs` - the CLI and the drain loop. `npm run queue -- "<command>"` to enqueue,
  `npm run jobs` to see the queue.
- `scripts/hooks/session-start.mjs` prints the queue and what finished since the last session.
- `scripts/e2e-runs.mjs --wait` now gives up after 30 minutes instead of never.

## The problem, measured

`scripts/e2e-runs.mjs` deliberately is **not** a lock: it reads the OS process table, so a killed
run stops counting the moment its process dies, and there is no ticket to go stale. That design is
sound and this plan keeps it. What fails is everything around the *waiting*.

Three defects, which compound into "I came back hours later and nothing had progressed":

1. **The `--wait` loop has no cap and no tie-break.** `test:e2e:affected:queued` expands to
   `node scripts/e2e-runs.mjs --wait && node scripts/e2e-affected.mjs`. That waiter polls
   `activeRuns()` every 5 s, forever, and yields to any active run. The *other* waiter - inside
   Playwright's `globalSetup` (`e2e/_offline-guard.ts`) - has both a 30-minute cap and a proper
   FIFO tie-break (`blockingRuns`, added 2026-08-21 after exactly this stall). The fix landed on
   one waiter and not the other.

2. **The agent's shell tool caps at 600 s.** A foreground `:queued` command waiting behind a
   twelve-minute suite is killed at ten minutes with the wait still running, so the run never
   starts at all. Nothing reports this: the session sees a timed-out tool call, and the queue sees
   a job that never existed. This is the likeliest cause of the daily loss.

3. **Every waiter wakes at once.** When the slot frees, all pollers notice within 5 s and all
   launch Playwright together - the exact collision the module exists to prevent. They then land
   in `globalSetup`'s FIFO, one proceeds, and the rest burn the 30-minute cap.

And nothing anywhere shows a *queue*. `activeRuns` reports what is RUNNING, never what is WAITING,
so "correctly queued behind a long suite" and "dead ten minutes ago" look identical from outside.
That is why diagnosing it currently needs a person.

The resource being protected is RAM, not CPU or GPU. Measured on the Ryzen 7 5800H / 16 GB laptop
with two suites at once: 34 live `chrome-headless-shell` processes, 93% CPU, under 2 GB free.

## The design

Sessions stop waiting. They **enqueue and return immediately**, which removes defect 2 by
construction - no shell command outlives the tool that started it. One runner process per machine
drains the queue, which removes defects 1 and 3 because there is no longer a race: one process
decides what starts.

### State

One directory beside the existing dev-port tickets, so every worktree of this repo - and only this
repo - shares it: `<git-common-dir>/noacg-jobs/`. One JSON file per job, named by id.

```jsonc
{
  "id": "j-0007",
  "kind": "gate",             // gate | merge | sweep
  "command": "npm run test:e2e:affected",   // exactly what the runner spawns
  "checkout": "C:/claude/NoaCG-Studio/.claude/worktrees/...",
  "branch": "claude/some-branch",
  "after": ["j-0006"],        // ids that must finish green first; [] for none
  "enqueuedAt": 1756100000000,
  "state": "waiting",         // waiting | running | done | failed | timed-out | cancelled
  "startedAt": null,
  "finishedAt": null,
  "exitCode": null,
  "logPath": "<git-common-dir>/noacg-jobs/logs/j-0007.log"
}
```

A file per job rather than one queue file: two sessions enqueuing in the same second cannot lose
each other's write, and a half-written file is one unreadable job rather than a corrupt queue. The
runner skips anything it cannot parse and reports it.

### CLI

```
node scripts/jobs.mjs add "npm run test:e2e:affected"   # prints a job id, exits at once
node scripts/jobs.mjs add "npm run build" --after j-0007
node scripts/jobs.mjs                                    # running + waiting, with positions
node scripts/jobs.mjs --json
node scripts/jobs.mjs log j-0007                         # tail that job's output
node scripts/jobs.mjs cancel j-0007
node scripts/jobs.mjs --runner                           # the drain loop itself
```

`add` starts the runner if it is not already alive. "Alive" is decided the way this repo already
decides such things - by looking for the process in the OS table, not by a lock file - so a
crashed runner leaves nothing behind to clean up.

### Capacity policy - a BUDGET, not a job count

**One runner is an election, not a throughput limit.** The runner is the scheduler; jobs run as
separate processes beside it. Two runners would both read the queue, both see the same free slot
and both start the same job - the exact collision the queue removes. Parallelism is the budget
below, and that is the only knob worth turning.

Jobs are weighted in **suite-equivalents**, because counting them was the crude part:

| job | cost | why |
|---|---|---|
| e2e suite, sweep, bench, anything queued `--kind sweep`, or any job seen launching a browser | **1.0** | a dev server plus four browser workers; two at once measured 34 browser processes, 93% CPU, under 2 GB free |
| anything unrecognised | **0.5** | assumed to be a dev server at most, never free; one that opens a browser is re-queued at 1.0 - see the asymmetry below |
| `npm run build` | **0.75** | no browser, but measured at 2.8 GB peak against a browser run's 3.8 (2026-10-09) |
| `node --test`, lint, `tsc`, `check:*` | **0.4** | CPU, little RAM, no browser |
| a landing (`auto-merge`) | **0.15** | almost entirely `gh run watch`, waiting on GitHub's network |

A job may also declare its own cost - `npm run queue -- "<command>" --cost 0.5` - anywhere between
a landing's 0.15 and a whole suite, except that a job holding the browser slot is never priced
below 1.0 (#931). The number is written onto the job record, so the listing, the
budget and the RAM floor all read the same figure and a retry inherits it. It is the only way to
price work the classifier has no way to recognise, and the floor of 0.15 is there because the same
number is the RAM admission threshold: left open, a job could waive that check on itself.

Heavy work is classified by `command-match.mjs` - the repo's ONE named list of what starts
browser work, read by the guard hook and the process detector too, so a script that is heavy here
is heavy everywhere rather than in a second opinion that can drift. Command text cannot see
through a wrapper, so on Windows the runner also reads each running light job's process tree
every 15 s: a job with a browser or a Playwright test run below it is stopped and re-queued as
`--kind sweep`, keeping its place, so the browser slot and the full floor apply. Its command is
remembered in `browser-commands.json` beside the jobs (the newest 50, each for 7 days), and the
same command queued again without a `--kind` starts as browser work, and the guard hook treats it
as browser work typed into a shell too; once its entry runs out it is
light and watched again, so a script that stopped opening a browser is not held to the slot for
ever, and `--kind gate` says so sooner.

**The asymmetry decides the default, and it cuts both ways.** Charging an expensive job too little
puts two dev servers and eight browser workers on a 16 GB laptop. Charging a cheap one too much
stops it running at all: on 2026-09-09 a renderer walk (j-0888) was charged a suite, and because
the RAM floor scales with the cost it demanded 4 GB free and sat refused for about three hours
while six other branches landed. So an unrecognised command is assumed to open ONE browser - never
free, never a battery - and anything genuinely suite-sized is either on `command-match.mjs`'s
list, queued `--kind sweep`, or given a `--cost`.

Read j-0888 as the weaker evidence it turned out to be, though. Its script landed the next day as
`scripts/ograf-external-walk.mjs`, and it opens two pages and spawns two servers - heavier than
the walk this default assumes, and the same commit listed it in `SWEEP_SCRIPTS`, so it prices at
1.0 today. What it still proves is that a session which KNEW its job was small had no way to say
so. Whether 0.5 is the right guess for an unknown command is open, and it is the number to move if
the logs say otherwise.

Budget, recomputed before every start and never cached:

- **Modest (weekdays 08:00-16:00 Helsinki): 1.0.** The owner's working day, when he uses the
  laptop for light work and other agent sessions (owner, 2026-10-09).
- **Full (every other hour, weekends included): 2.0.** The one browser job with a build beside it,
  or two builds, as far as the RAM floor lets them in.
- **Alone: full, whatever the clock.** When at most one agent session is live - whoever is
  driving the queue - nobody else is competing for the machine. Live means Claude Code's own
  session inventory lists it and it is busy, or it or its subagents wrote a turn in the last 15
  minutes, or a Codex session log moved in that window. A session whose process descends from a
  running queue job is the queue's own. An inventory that does not answer, or lists nothing,
  means "cannot tell", which gets the modest budget. The clock
  and the session signal are injected into `schedule`, so the tests pin both; `npm run jobs`
  prints the budget in effect and why on one line.
- **One browser-driving job per machine, whatever the budget.** A job `command-match.mjs` knows
  drives a browser, or one queued `--kind sweep`, waits while another runs in the queue or
  outside it. Before 2026-10-09 the night budget admitted two Playwright runs at once; a
  `:queued` one then waited inside its slot for the other.
- **A free-RAM floor overrides the clock in both directions.** Below the floor nothing new starts,
  however many slots the schedule allows. The floor scales with the job's cost, and one scheduling
  pass subtracts what it has already let through, so two jobs cannot both be admitted against the
  same free-memory reading. **Since 2026-09-16 there are two floors and presence picks one**:
  3.5 GB while nobody is at the machine, 4.0 GB while somebody may be - see "What a job actually
  costs in RAM" below for where those numbers come from and "Presence" for how it is declared.
  `NOACG_JOBS_FREE_MB` still overrides, and pins both.
- **Work started outside the queue still counts.** Another coding agent - Codex, or a hand-run
  command - never touches `jobs.mjs` and is invisible to the queue, but it IS visible to
  `activeRuns()`, which only ever reports browser work. Each such run costs a full
  suite-equivalent, subtracted before anything starts. Cooperation is an optimisation here; the
  process table stays the source of truth.
- **Landings are serial by their own rule, not by the budget.** Two merges never overlap however
  cheap they are, and a landing never runs beside anything in the SAME checkout - it rewrites the
  tree a suite there would be reading. Beside a suite in a different worktree it is harmless,
  which is the whole point of the 0.15. That 0.15 prices a landing's RAM floor only; a landing
  takes NO share of the budget, whether it is being admitted or already running
  (`budgetShareOf`), so a running `land-watch` never holds a suite out.

Full = 2.0 is at the memory wall rather than conservative: past it a RAM-bound box pages, and
every job slows down together, so more parallel stops being more throughput. Raise it only
against measurements ("What a job actually costs in RAM" below).

### Per-job cap

Every job carries a hard cap (default 45 min, `--cap` to override). On expiry the runner kills the
process **tree** - the whole tree, because killing only the shell is a documented way to orphan a
paid bench run that then holds a slot invisibly - records `timed-out`, keeps the log, and moves on.
Nothing sits forever, which is exactly the property the current `--wait` loop lacks.

### Visibility

- `node scripts/jobs.mjs` prints running jobs with elapsed time, and waiting jobs with their
  position and the reason they wait ("capacity 1/1", "waiting on j-0006", "RAM 3.1 GB free").
- **The SessionStart hook prints the same summary**, plus everything that finished since the last
  session: green, red, timed-out, and which spec failed. That is what turns "why has nothing
  progressed" into something answerable without asking an agent.
- If there are waiting jobs and no live runner, SessionStart says so and restarts it. A runner
  that dies is therefore a delay, never a stall.

## Auto-merge rides the same queue

This is the part that gets the mornings back. A branch that is ready to land enqueues two jobs:
the gate, then the merge that depends on it.

```
node scripts/jobs.mjs add "npm run test:e2e:integration" --branch <b>
node scripts/jobs.mjs add "safe-merge <b>" --after <that-id> --kind merge
```

Because `kind: merge` never runs two-wide, whatever the clock says, **merges are serialised by
construction**. No separate lock exists or is needed.

Guardrails, because nobody is watching at 03:00:

- Only a `clear` verdict from `scripts/merge-order.mjs` auto-merges. `caution` and `hold` stop and
  wait for the morning - those are exactly the cases the old collisions came from (a stacked branch
  jumping its ancestor, two branches minting one migration number).
- The gate must be green on the **integrated** SHA - main merged into the branch - never on the
  pre-integration commit. A clean `git merge main` is not proof the integration worked.
- `git merge --ff-only` stays the final arbiter. If anything landed while the gate ran, git
  refuses before anything is published.
- **When main moves under it mid-gate it re-integrates and re-verifies**, at most `--attempts`
  times (default 3). A serial queue loses that race constantly on a busy day - the second real
  landing lost it to a branch that landed during its own ten-minute CI run, and before the retry
  existed the job simply failed with nothing re-queuing it. There is no shortcut: a new main is a
  new tree, and a clean merge is not proof the integration worked, so each retry is a full
  re-verification. Bounded, because an unbounded retry is a machine that never lands anything
  while looking busy. Only this refusal retries; every other one stops dead.
- Publishing past `main` is never enqueued. `npm publish`, production migrations and anything
  costing money stay owner-triggered.
- **A green gate says nothing about migrations applying to a fresh HOSTED project.** CI's
  migration evidence comes from the local-stack nightly, and the CLI's local image ships
  `pgcrypto` already reachable - which is how three unqualified `gen_random_bytes` call sites
  passed every run and still failed a from-scratch hosted apply. "CI is green" and "a self-hoster
  can stand this up" are unrelated statements; this gate must never be cited for the second.

Morning report: what merged, what did not, and why - in the SessionStart summary.

### Every refusal says which one it is

Measured over the seven days to 2026-09-04: 51 merge jobs did not exit 0, and **37 of them carried
no refusal kind at all**. The queue reported each of those as "auto-merge refused it (exit 1) -
read the log for which check said no", which is a true sentence that hands a person a log file and
a guess. That is why merges were being shepherded by hand.

So `auto-merge.mjs` states a `kind` on every refusal (`REFUSAL` in that file; the queue reads it
back with `classifyRefusal`), and `refusalGuidance` in `scripts/jobs-store.mjs` is the one place
each kind's sentence and its answering command live - the listing, the give-up reason and a
session's own start banner all read it, so they cannot say three different things.

Three groups, and the grouping is the whole point:

| | Kinds | What happens |
|---|---|---|
| The queue recovers | `order-blocked`, `stale-pin`, `shards-skipped` | Held, re-pinned, or handed one dispatched full CI run - each **once**, then it escalates |
| A person decides | `order-caution`, `dirty-tree`, `merge-conflict`, `ci-red`, `preflight-1` | Failed with the reason on the record, and **no command offered** - a verdict must not be dressed up as something to re-run |
| The machine failed | `main-fetch`, `main-churn`, `push-failed`, `worktree-unavailable`, `no-main-worktree`, `ff-refused`, `order-no-verdict` | Failed, with `requeue` named - re-running is honest when nothing was judged |

**Phase 3 needed splitting, not naming.** One exit code carried three faults - a red run, a damaged
run, and a green run that skipped every E2E shard - under one sentence, eight times in that week.
Only the last has a mechanical cure (a `workflow_dispatch` has no push base, so it runs the full
suite), and it was the commonest. `planPhase3Refusal` tells them apart from the gate's own output,
which is why phase 3 is run captured rather than only inherited.

**A refusal now has an address.** The job record carries the `checkout` it was queued from, so
session start tells that worktree's session what happened to its branch - the other half of the
existing "THIS WORKTREE'S BRANCH HAS LANDED" line. The seen marker is per checkout, because one
machine-wide marker meant the first session of the day consumed the report for all of them.

**The transition is slow by construction.** A landing runs the copy of `auto-merge.mjs` in its own
branch's checkout, so branches cut before this refuse the old way and `classifyRefusal`'s prose
fallbacks are what read them. The runner half - the recovery, the banner - helps every branch from
the moment a current runner is draining.

## Failure modes this must survive

| Failure | Behaviour |
|---|---|
| Runner killed mid-job | Job stays `running` with a dead pid; the next runner start reaps it to `failed` and logs it |
| Machine reboots | Queue survives on disk; `waiting` jobs run, `running` jobs are reaped as above |
| Two runners race to start | Both check the process table, the loser exits; a duplicate start wastes a process, never duplicates a job |
| Unparseable job file | Skipped and reported, never blocks the queue |
| A job that never exits | Killed at the cap, whole tree |
| Another agent hogs the box | Counted via `activeRuns()`; capacity drops and the queue waits rather than thrashing |

## Tests

Node's built-in runner, beside the existing `scripts/*.test.mjs`:

- capacity arithmetic at both clock windows, at the RAM floor, and with unqueued outside work
- dependency ordering (`--after`), including a dependency that fails
- reaping a `running` job whose pid is gone
- the cap killing a whole process tree, not just the shell
- two concurrent `add` calls producing two distinct jobs and exactly one runner
- `merge` jobs never running two-wide, even at night

The clock and the free-RAM reading are injected, so no test depends on wall time or on how much
memory the machine happens to have.

## Rollout

1. **DONE.** `jobs.mjs` + `jobs-store.mjs` + tests - `add`, list, `log`, `cancel`, the runner,
   capacity, dependencies, reaping, and the tree kill.
2. **REVISED - do NOT repoint the `:queued` scripts.** The original plan said to make
   `test:e2e:*:queued` enqueue and return. That is wrong on contact with the callers: safe-merge
   Phase 3 Route B runs `npm run test:e2e:integration:queued` **for its verdict**, and a command
   that returns a job id instead of a pass/fail silently turns the gate into a no-op. Two
   different needs, so two different commands:
   - **needs the answer now** (a gate, a human watching) -> the `:queued` scripts, unchanged
     except that they can no longer wait forever (step 5);
   - **will come back for it later** (an agent, an overnight sweep) -> `npm run queue -- "<cmd>"`.

   The guard hook already tells these apart correctly - `node scripts/jobs.mjs add "npm run
   test:e2e:affected"` is allowed while `npm run test:e2e:affected` is refused - so enqueuing
   needed no change to `command-match.mjs`.
3. **DONE.** SessionStart prints running/waiting with reasons, what finished since the last
   session, and a loud line when there are waiting jobs but no runner.
4. **BUILT, DELIBERATELY NOT AUTOMATIC.** `scripts/auto-merge.mjs --branch <b>` does the boring
   path of the safe-merge workflow as one command, and `npm run queue:merge -- <branch>` queues
   it as a `merge` job. Because a merge job never runs beside anything, queueing several drains
   them strictly one at a time - which is the "wake up and they are landed" case.

   **What it refuses**, changing nothing further, is the whole design: any verdict that is not
   `clear`; any failed preflight check in phase 1, 3 or 4; a dirty worktree either side; a branch
   with no worktree; a CONFLICT integrating main (aborted, tree restored); a red, missing,
   damaged or shard-skipping CI run; and main moving under it at any point. It never
   force-pushes, never resets, never deletes anything, and the only merge it makes into main is
   `--ff-only`. `--dry-run` stops before the first state change.

   **Sessions queue their own landings now** (the queue-merge workflow, owner 2026-08-25):
   queueing is the finished session's own declaration that the work is done, so waves land
   unattended through this path. The safe-merge adapter keeps `disable-model-invocation: true`
   because the hand-run flow still starts with a human - it is the exception path for refusals
   a person has to judge. Everything past `main` stays owner-triggered.
5. **DONE.** `--wait` gives up after 30 minutes - matched to `QUEUE_TIMEOUT_MS` in
   `e2e/_offline-guard.ts`, which has capped the other waiter for the same resource since
   2026-08-21 - and points at the queue instead of stalling.

## Presence

**Who is at the machine is the one scheduling input this box cannot read for itself.** Free memory,
the clock and the process table are all measurable. Whether somebody is sitting in front of the
laptop is not - `ram-reclaim.mjs` established that much, since `MainWindowHandle` reads 0 even for
apps with a visible window. So presence is DECLARED:

```
npm run jobs -- presence away      # nobody at the keyboard: the floor drops to 3.5 GB
npm run jobs -- presence present   # back at the desk: 4.0 GB again, at once
npm run jobs -- presence           # what the scheduler currently believes, and until when
```

It is a file beside the jobs (`presence.json`), not an environment variable, because the runner
re-reads it on every scheduling pass. That is the difference that matters: a runner keeps the
environment it was spawned with, so the old way to loosen the floor was to stop the runner and
start another one by hand - the person who wanted more memory had to stop the thing using it.

**A declaration expires after twelve hours.** An `away` left set on Friday evening is not knowledge
on Monday morning; it is a stale guess, and acting on it spends the machine out from under whoever
just sat down. Anything the store cannot read as a live declaration - no file, a torn write, a
misspelt state, an expired window, a caller that passes no presence at all - reads as `present`,
which is the answer that cannot hurt anybody.

**Without a live declaration, the owner's schedule decides** (`presenceAt`, since 2026-10-15): at
the computer on weekdays from 07:00 to 17:00 Helsinki time, away otherwise. Nothing has to be set
before a night or a weekend; a declaration still overrides the schedule both ways. The same state
picks the launch floor coordinators read on the `Schedule:` line: no more sessions or rows under
4 GB free while he is present, under 1.5 GB while he is away. That floor is what is left for the
person at the keyboard, not what a job needs, so it is separate from the job floors above.

**A job held by the stricter floor says what would release it**, so a wait during a day wave is
answerable rather than silent:

```
#1  j-1187  only 3.5 GB RAM free, needs 4.0 - the machine is marked in use, which keeps a
            gigabyte free; `npm run jobs -- presence away` starts it now
```

Presence moves the floor and nothing else. The concurrency budget above is the clock's and the
live sessions': an away working day runs the modest budget, never more because nobody is home.

## What a job actually costs in RAM

**Measured 2026-10-09, 12:30-13:10 Helsinki**, after whole suites stopped running locally (#852),
on the same laptop with the owner working and other agent sessions live. Each job ran through
the queue while a sampler read its process tree every 3 s (`Get-CimInstance Win32_Process`:
working set and private bytes summed over the tree). Durations are the queue's own records for
the 14 days to 2026-10-09.

| Job | Peak working set | Peak private | Processes | Duration (this run; 14-day median, p90) |
| --- | --- | --- | --- | --- |
| Targeted e2e, one spec (14 tests, 3 workers) | **3.8 GB** | 4.4 GB | 24, 12 browser | 1.0 min; 0.7, 2.9 min over 660 runs |
| `npm run build` | **2.8 GB** | 2.9 GB | 62 | 6.6 min; 5.4, 9.2 min over 175 runs |
| `node --test`, three script test files | 0.2 GB | 0.1 GB | 6 | 10 s |
| Landing (`land-watch`) | 0.1 GB | 0.1 GB | 6 | 29 min this one; 9.6, 30.1 min over 335 |

The targeted run took free memory from 4.1 GB to 1.3 GB, which is why the modest budget is one
suite-equivalent and a build is priced at 0.75. The playwright worker count follows free memory
(`scripts/e2e-workers.mjs`), so with more free memory the same run uses more of it. At the 3.5 GB
away floor it now picks two workers, which took 2.0-2.1 GB on 2026-10-10 and so leave about 1.4 GB
free (#855).

**Measured 2026-09-16, 13:30-13:45 UTC**, on the 15.9 GB laptop (16236 MB visible), with six agent
sessions live and the owner away. Taken with `Get-CimInstance Win32_OperatingSystem` for free
physical memory and `Get-Process` working sets, sampled every 5 s across a running queue job. This
section exists because the store asked for it for a week: the 4 GB floor called itself a starting
point and nothing had measured what a run costs.

| What | Measured |
| --- | --- |
| Total physical memory | 16236 MB |
| Free, six sessions live, no queue job | 6.4-6.7 GB |
| Free, same six sessions, one walk running | 5.0-6.2 GB, low sample 4988 MB |
| One browser walk (`save-to-air-bench`, cost 0.5) | **~1.4 GB peak** - 965 MB across five `chrome-headless-shell` processes, plus a ~0.4 GB dev server |
| Six agent sessions and their subprocesses | 3310 MB working set, ~550 MB each |
| Desktop apps that are not agent work | 3114 MB - the Codex/ChatGPT app 1020, Wispr Flow 583, Antigravity, WD Discovery, the scanners |

**What that says about the floor.** The floor times the job's cost should be what the job takes.
A walk measured 1.4 GB at 0.5, so a suite-equivalent is about 3 GB - which was the away floor then,
3072 MB (3584 MB since). Every cost class then lands on its own measurement rather than a guess: a walk is charged
1536 MB against a measured 1.4 GB, and a landing 461 MB against the few hundred megabytes
`gh run watch` uses. The 2026-09-09 reading of two suites leaving "under 2 GB free" on a box that
idles near 6.5 GB agrees - about 2.3 GB a suite, so 3072 keeps a margin.

**What the extra gigabyte in the 4096 floor is.** Admitting a suite at exactly 4096 leaves about
1 GB free, and that gigabyte is the room the person at the keyboard gets. It is not part of the
job's cost, which is why it is dropped the moment nobody is there. The owner's "I need 4 GB of RAM
probably, maybe" (2026-09-15) is about his own working room, not about what a run needs.

**How to retune this.** Re-run the measurement rather than re-deriving it: sample free memory
while a known-cost job runs, and read the browser family's working set at its peak. The number to
move is `POLICY.freeMemFloorMb` in `scripts/jobs-store.mjs`, and a new measurement replaces the
table above with its own date.

## Tuning

`NOACG_JOBS_FREE_MB` overrides the RAM floor for a runner and pins BOTH presence states - an
explicit operator override is not something a presence flag should be able to loosen or tighten. A
runner keeps the environment it was started with, so change it and restart the runner. Presence
itself needs no restart; that is the whole reason it is a file.

To lower the away floor for a window without a restart, `npm run jobs -- floor <GB> --for <hours>h`
writes `floor.json`, which the running runner re-reads each pass. It moves only the away floor,
expires within twelve hours, refuses anything under 2.8 GB (one browser worker's worst measured
take plus the gigabyte #855 keeps free), and `floor off` ends it. `npm run jobs -- floor` shows the
floor in force and until when; a runner started with `NOACG_JOBS_FREE_MB` ignores the file.
