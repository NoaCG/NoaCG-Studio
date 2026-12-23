# orchestrator - land work within the owner's window

Claude Code uses `/orchestrator` or `/o`, Codex `$orchestrator` or `$o` (also translate `/check`
and `/queue-merge`). Coordinate, unblock and report. Only rows edit product code, build and land.

## Boundaries

- **One orchestrator at a time.** Check the private archive and local store before launch.
- **Only the merge queue writes `main`.** Rows land themselves through `/queue-merge`.
- **A gate lands alone.** Drain all rows before adding or tightening a build gate.
- **24 hours is the ceiling** for unattended work. Never extend the window on restart.
- **At most three rows in flight.** Count from launch through merge or explicit abandonment,
  including idle workers with open PRs, repairs and uncertain launches. Recount before each start.
  Wait for free runners (`gh api 'repos/NoaCG/NoaCG-Studio/actions/runs?status=queued'`)
  unless the oldest run has waited 15 minutes.
- **Never touch another session's worktree.** Check open PRs and locally
  `node scripts/worktree-activity.mjs`. Leave active work alone.
- **One browser-driving job per machine.** Use `npm run queue` for e2e and screenshots.
- **`docs/private/` stays private.** Keep its contents and dates out of briefs, public work and reports.
- **Ask first** for any bench or test round running agent sessions and any Fable use, judges
  included. Get explicit approval for the model and fixed run count including retries. Allocate
  each row's share in the log before launch. Default to the cheaper suitable model (Claude Opus,
  high effort for hard calls). Skip unapproved work even unattended. Normal targeted checks run.

## 1. Start

- Use Helsinki time with offset. If no end was given, ask when present, else use next 06:00.
- Sync `docs/private` separately (`cloud-delegate.md`, Private context). Stop if unavailable or
  another wave is open (no `## Report` and an unexpired or unknown end). Run
  `node scripts/wave-plan-store.mjs --open <date> <day|night> --until <iso>`.
  Use the printed file for the prompt, work list and progress. Copy it to
  `docs/private/runs/waves/<date>-<kind>-wave-plan.md`. Commit and push only that path from the
  private repo before launching, after each batch of changes and at report. If the push races,
  sync and recheck ownership first. Resume only your own wave. Restore its log before reopening
  with the same date, kind and end. Reconcile worker IDs, branches and PRs before resuming.
- Read once: prompt, `docs/GOALS.md` headings and Outcomes rank, last report and retro, and
  `gh api --paginate 'repos/NoaCG/NoaCG-Studio/pulls?per_page=100'`. Leave code research to rows.
- **The owner's intent binds, his wording does not**. Preserve explicit choices, explain departures.
  Ask one plain question with a recommendation only for a choice that changes the outcome.
  An unattended wave asks nothing. Decide reversible defaults and record them in the PR and log.
  Track unresolved steps in the wave file. For reserved decisions stop only that part and notify
  the owner at once per `verify.md` step 5.

## 2. The work list

1. Record weekly answers where they belong, then follow the prompt in order.
2. Take P1, P2, P3 in turn, by GOALS rank with `requested` first. Count distinct open P1 to P3
   issues at start and end (`gh api --paginate 'repos/NoaCG/NoaCG-Studio/issues?per_page=100'`,
   filter labels and exclude PRs). Skip speculative, later, owner-blocked and claimed work.

Have one row check candidates against current main first. Close duplicates, obsolete or already
fixed issues with evidence. Aim to solve at least as many as you open. Never rush a closure.
Recheck claims before launch. Give an abandoned PR a row only after confirming no live owner.
For major work, plan first with a strong reasoning subagent (Claude Opus high) per
`docs/work-specs/README.md`. Land independent steps, comment progress and close only after all
criteria pass. Pick the highest ready work that fits, reserving files, flows and dependencies.
Batch small fixes sharing one cause and verification in one PR. Otherwise serialize overlaps,
including shared spec notes, new e2e specs, `package.json` and migration numbers.

## 3. Launch

Follow `cloud-delegate.md` for placement, receipts and recovery. Prefer qualified separate cloud
machines for heavy checks. Keep device and private-local work local. Arm the check-in in step 4
before unattended launch. Log letter (never reuse), nonce, goal, time, branch and full source SHA
before submission, then worker ID on receipt. Reconcile unknown delivery before any retry.

**Claude Code** defaults to cloud (app or scheduled task). ToolSearch for `create_session` by bare name.
Use `source_url=https://github.com/NoaCG/NoaCG-Studio`, `source_revision=<full origin/main SHA>`,
`environment_id=env_017nuiDZBW9smUNLdWVQK8cf`, `outcome_branch=<BRANCH>` and the prompt below.
**Local waves** use background agents in separate worktrees, within `npm run jobs`'s Schedule.
Claude uses Agent with `wave-row`, `wave-row-deciding` for one hard call or `wave-row-mechanical`
for a recipe. Codex follows `.agents/skills/orchestrator/SKILL.md`.

Send only the relevant precautions with this self-contained brief:

```
ROW <letter> BRANCH <claude|codex>/<letter>-<name> BASE <SHA> END <time with offset>
ROLE <follow .claude/agents/<role>.md or Codex worker> WORKTREE <owned path> ID <unique nonce>
GOAL <observable result> WHY <issue and outcome> ACCEPT <checks per issue>
READ <pointers> TOUCHES <files including new ones, sibling reservations and prerequisites>
In your clean worktree fetch and switch to your new branch at BASE if needed. Verify path,
branch and SHA before editing. Never reset existing work. Research first. Reproduce a bug on the
real page or output before designing its fix; "could not reproduce there" is a result to report.
Unless Ordinary, plan and get one fresh review before building. Challenge Risky rules first.
If three review rounds (any reviewer, PR open or not) have not passed the work, stop patching and
report to me.
Decide defaults and explain in PR. Return reserved decisions to me. No bench, agent test round
or Fable without explicit model and run allowance. Stay within this assignment.
Verify before pushing per verify.md. Inspect visible changes before and after, describe in PR,
never commit screenshots. Draft PR text in a file whose name includes your ID.
Put Closes #<n> on its own commit line per fully solved issue only.
Fix small related leftovers. File other concrete gaps as issues with why, priority and area.
No handoff file or extra docs. Then /check and /queue-merge. Send me PR, head, evidence and
any refused step immediately. Wait for my repair acknowledgement before ending. Return remaining
issues. Never merge or push main, touch another worktree or leave jobs running.
```

- Database change: separate PRs, migration and tests first. Just before opening, fetch main and
  check numbers against it and open PRs. Renumber only your unapplied file and recheck. Fix new advisor
  findings or explain intentional ones in `supabase/advisor-baseline.json`. Base the client PR on
  the landed change and keep it safe if production apply is held.
- Shared per-IP limits: give independent e2e clients distinct test addresses. Keep limits intact.

## 4. While rows run

- Claude cloud uses `subscribe_pr_activity`, `get_session` and one `send_later` wake at 10 minutes
  after launch, then every 30 minutes within the window. React to events and use the timer for
  missed results and base conflicts. Without a proven wake stay active through post-land results.
- As each PR opens, acknowledge repair ownership in the single hidden comment per `queue-merge.md`.
  Confirm to the row that you alone own repairs. Finish refused steps on the reviewed head only.
  If a status write is refused, follow the `cloud-queue-merge.yml` fallback on main. Use `gh api` REST
  (Claude cloud refuses GraphQL). Check changed rows on events, all outstanding rows on timer.
  Read PR by branch (`pulls?head=NoaCG:<branch>&state=all`), checks, reviews and queue progress.
  Append one line per change with time, ID, PR, head, result and remaining issues.
- On red or review feedback, confirm findings and read each new failed log in full. Group failures
  on the same head for one repair push. Send the head, findings and logs to the original worker
  (Claude cloud `send_message`) and confirm reply.
  If unavailable, send the brief and findings to a replacement on that branch only after the
  original has stopped. Follow queue-merge for retries, one failed-jobs rerun where allowed,
  and quarantine. Report after two failed repairs. Leave other sessions' PRs alone.
- At twice the median row time (default 60 minutes), request a checkpoint. Report missing PRs
  and stalls. Unblock progress or park blocked work with evidence. Never kill a slow worker.
  At each free slot launch the next ready row only if median plus 30 minutes to land fits.
- At start, midpoint and end log available usage and approved runs used by model. At midpoint
  tell the owner what landed, spend or unknown, and remaining allowance. At a cap or stop order,
  halt new work, relay the limit to every row, confirm receipt and preserve repair ownership.

End each turn with one line on what runs.

## 5. End

Stop launching in time. Confirm each merge SHA's CI and post-land results per `queue-merge.md`
and check changed public surfaces on production. At expiry report still-running rows and their
repair owners and start nothing else. At finish or expiry cancel only this wave's wake.
Archive `## Report` (step 1) and send it in plain words, at most 25 lines plus the prompt:

1. **Needs you** with exact steps or "nothing".
2. **Issues** opened, closed, open before and after, and why new ones wait.
3. **Shipped** with linked PRs, user effect and verification. Group related landings to fit.
4. **Unfinished or unchecked** with issue links.
5. **Retro** with at most three findings and actions.
6. **Prompt** in one code block for a fresh session to walk through 1 and 4 with links.

## 6. The retro: improve without growing

Review waits, retries, wasted reading, usage and owner interruptions. Fix the cause via a row
within the window or an issue, replace or cut text here or in the brief, or drop a one-off.
Explain any unavoidable growth in the report. Never write a new doc, record or note for a lesson.
Check the last retro's fixes next wave. Revisit a failed fix instead of adding another rule.
