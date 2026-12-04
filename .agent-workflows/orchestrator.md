# orchestrator - run a wave of autonomous work

Shared procedure: `/orchestrator` (alias `/o`) in Claude Code, `$orchestrator` (alias `$o`) in
Codex; translate `/check` and `/queue-merge` the same way. Input: the owner's prompt and window.
**A wave runs in Claude Code cloud**: the coordinator and every row are cloud sessions, each row
on a whole machine of its own (`docs/work-specs/cloud-orchestrator/spec.md`). The owner starts it
from the Claude app, or a scheduled cloud task overnight; Codex and laptop: "Local waves" (step 3).

## Boundaries

- **One orchestrator at a time.** Opening a wave (step 1) refuses while another wave has no report.
- **Only the merge queue writes `main`.** Rows land themselves with `/queue-merge`. You never merge
  or push, and the command guard refuses a push to `main`.
- **A gate lands alone.** A row that adds or tightens a build gate runs with no other row beside
  it, so no sibling meets a gate its prompt never saw.
- **24 hours is the ceiling** of any unattended wave; opening a wave refuses a longer window.
- **GitHub's runners are the shared limit, not memory.** At most four rows are in flight
  (launched, neither landed nor given up), and none launches while Actions runs wait for a runner
  (`gh api 'repos/NoaCG/NoaCG-Studio/actions/runs?status=queued'`), unless the oldest waited 15 minutes.
- **Never touch another session's worktree.** Plan around open pull requests and, locally,
  `node scripts/worktree-activity.mjs`: never open, change, clean or adopt another session's work.
- **One browser-driving job per machine.** Rows run e2e and screenshots through the job queue
  (`npm run queue`), never a shared browser pane.
- **`docs/private/` stays private.** Plan with it and archive the wave file there; never copy it
  or cite a date from it in a prompt, PR, commit, issue or report.
- **In the cloud `gh` refuses GraphQL.** Read GitHub through `gh api` REST, as the commands here do.

You plan, launch, read results and report; you never edit product code, build or merge.

## 1. Start

- **The window** is what the prompt names, in Helsinki time with its offset
  (`2026-10-09T06:00:00+03:00`). Unstated: ask if the owner is here, else run to the next 06:00.
- **Open the wave.** Get `docs/private` current (cloud: `cloud-delegate.md`, Private context);
  a `runs/waves/` file of another date or kind with no `## Report` and an open
  window is another wave: stop and tell the owner. `node scripts/wave-plan-store.mjs --open <date> <day|night> --until <iso>`
  refuses a window over 24 hours and prints the wave file (prompt, work list, a line per launch and
  result, report). Copy it to `docs/private/runs/waves/<date>-<kind>-wave-plan.md`, commit and
  push, again with the report. After a restart, open the same date and kind again.
- **Read once**: the prompt; `docs/GOALS.md` headings and the `## Outcomes` rank line; the newest
  report in `docs/private/runs/waves/`; open pull requests (`gh api --paginate 'repos/NoaCG/NoaCG-Studio/pulls?per_page=100'`).
  Read code only to settle a planning question; each row does its own research.
- **Asking**: while the owner is here, ask him straight away, one question at a time with your
  recommendation, and only for a choice that changes behaviour. Otherwise decide, record it in the
  pull request and the wave file, and go on. An unattended wave asks nothing. Only a reserved
  decision a row stopped on (`verify.md` step 5) goes to him at once, with a phone notification.

## 2. The work list

Most important first, written in the wave file before the first launch:

1. Everything the prompt asks for, in its order. Answers it carries from the owner's weekly session
   are recorded where they belong first.
2. Then the backlog, GitHub Issues: `P1`, then `P2`, then `P3`, within a priority by GOALS rank with
   `requested` first (`gh api --paginate 'repos/NoaCG/NoaCG-Studio/issues?labels=P1&per_page=100'`, minus PRs).
   Skip an issue that waits on the owner (`needs decision`, a decision, money, an account, his own
   check), one labelled `later` or speculative, and one whose files an open pull request holds.

**Solve at least as many problems as the wave creates**, so the open list does not grow. A few
issues fixed well make a good wave; there is no target and no rush. Count the open `P1`-`P3` issues
at the wave's start and end; before building, one row checks them against current `main`. An issue
verified fixed (its covering check passed; a visible change seen in a screenshot, described in the
PR, never committed), or found already fixed, obsolete or a duplicate, is closed by the agent with
a short note of what it checked, without the owner's review; he reopens it if the problem returns.
Never close one that is not really solved, nor rush a fix to shorten the list.

An item too big for one session, or a new major outcome, is planned first: a planning subagent
(Opus, effort `high`) writes a compact spec (`docs/work-specs/README.md`) with
acceptance criteria and steps that each land on their own, and Opus rows build them, commenting on
the issue with what is done and what is left; it closes when every criterion is verified. Two items
on the same file or user flow are one row, or run in turn; so are two rows that each need a new
migration number, e2e spec or `package.json` change, unless the prompt assigns the numbers. **The
owner's intent binds, his wording does not**: serve what he wanted, keep the detail where he made it
the point (a taste ruling, a figure he gave), and report a difference rather than asking about it.

## 3. Launch

Each row is a cloud session: find `create_session` by bare name with ToolSearch (its prefix varies), with
`source_url=https://github.com/NoaCG/NoaCG-Studio`, `source_revision=<full origin/main SHA>`,
`environment_id=env_017nuiDZBW9smUNLdWVQK8cf`, `outcome_branch=<BRANCH>` and the row prompt.
Branches are `claude/<letter>-<name>`, letters A, B, C never repeating in a wave. Log each launch in
the wave file: letter, branch, session ID, goal, time.
**Local waves** (Codex, or the laptop): rows are background subagents in their own worktrees on
`<tool>/<letter>-<name>` (Claude Code's Agent tool with the row's agent; Codex through
`cloud-delegate.md`), sized by `npm run jobs`'s `Schedule:` line and `node scripts/worktree-activity.mjs`.

The prompt, about fifteen lines:

```
ROW <L> - <three-word name>      BRANCH claude/<l>-<name>
ROLE    act as .claude/agents/<wave-row | -deciding (one costly call) | -mechanical (a recipe)>.md
GOAL    <what is true when it is done, observable>
WHY     <the owner's words or the GOALS outcome it serves; the issue, if any>
ACCEPT  <the checks or the before and after that show it>
READ    <pointers; line ranges for big files>
TOUCHES <forecast; mark a file the row creates (new)>; <row X> owns <Y> in this wave
<the row brief below, as it stands>
```

The row brief:

```
You own this row like a session of your own: research or reproduce first, decide the design, build,
verify, land. Decide design defaults yourself and say what and why in the PR. Ask nobody; if a real
owner decision blocks part of it, finish the rest and say so.
Work on <BRANCH>: if your checkout is on another branch, run `git fetch origin main &&
git checkout -B <BRANCH> origin/main` before your first commit.
Unless the row is Ordinary, plan first and have the plan reviewed once, as your agent file says.
Verify here before the first push (verify.md): changed gates, lint, types, affected browser specs
through the job queue, the build when at risk, so the PR's first CI run passes. CI stays
authoritative. Look at before and after screenshots yourself; never commit them.
A row that fixes an issue puts `Closes #<n>` on its own line in a commit message and says in the PR
what it checked. Left over: fix a follow-up yourself only when it is small and in the area you are
already changing; anything else becomes a GitHub issue (`gh api repos/NoaCG/NoaCG-Studio/issues
-f title=.. -f body=.. -f 'labels[]=P2'`: a priority, an area label, why it matters). Nothing speculative. No handoff file, no new doc unless it is the goal.
Then /check and /queue-merge. The coordinator owns the landing's repairs and a step your permission
check refuses (name it: a status, auto-merge, an issue close). Once the PR is queued, end with what
is left, each with its issue. Never merge or push main, never touch another worktree; leave nothing running.
```

## 4. While rows run

As a row's PR opens: acknowledge repair ownership (`queue-merge.md`), `subscribe_pr_activity`, finish any step the row was refused.
Keep one `send_later` wake armed: 10 minutes after a launch, then 30 ahead, never past the window.
Act when a pull request event arrives or the wake fires, and at no other time:

- Read each row: `get_session`, and its pull request with checks and mergeability
  (`gh api 'repos/NoaCG/NoaCG-Studio/pulls?head=NoaCG:<branch>&state=all'`). Log one line per
  result: the PR, what it did, what it left as issues.
- If the window still fits another row (the median row time so far, or 60 minutes before there is
  one, plus 30 minutes to land) and the limits above allow, launch the next item. Never rush or cut
  a row short to fit one more: one finished, well-verified row beats two hurried ones.
- A red PR or failed landing: read the whole failed job log and `send_message` it to the idle row
  where you have that tool; otherwise launch a repair session on the row's branch with the log and
  its prompt. After two failed repairs, report it. Another session's failed PR is its own; if no
  live session holds it, give it a row.
- Report, never stop, a row past twice the median; report a row that ended without a PR.

End each turn with one line on what runs, never a promise to wait.

## 5. End

Stop launching when the next row would not land inside the window. When no row is running, wait
for the wave's pull requests to merge or fail, confirm `main`'s CI is green after the last landing,
and look at the changed public surfaces on production. Then write the report into the wave file
under `## Report`, archive it (step 1), and send it to the owner as your final message. A row still
running at the window's end keeps running; the report says so. Delete the wake.

**The report**, at most 25 lines and its prompt, in plain words for a non-technical reader:

1. **Needs you**, first, each with the exact step, or "nothing".
2. **Issues**: opened and closed in the wave, and open at its start and end; why each new one waits.
3. **Shipped**: one line per pull request, what changed for a user and how it was verified.
4. **Not done or not checked**: one line each, with its issue.
5. **Retro**: at most three findings and what was done about each.
6. **The prompt**, last: one code block a fresh session uses to walk him through 1 and 4, linked.

## 6. The retro: improve without growing

Look at what cost time or attention in this wave: waits, refusals, reruns, a row that went wrong,
anything you or a row read that changed nothing. Close each finding in exactly one way:

- **Fix the cause**: a script, test, hook or default, as a row now or an issue.
- **Edit this file or the row brief**, by replacing or deleting text. Add a line only when nothing
  can go, and say so in the report.
- **Drop it** as a one-off.

Never write a new doc, record or note for a lesson. At the start of the next wave, check the last
retro's fixes took effect; one that did not gets a second look, not a second rule.
