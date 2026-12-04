# AC-3: the first cloud wave, 2026-12-03

**Verdict: pass.** A cloud coordinator ran `/orchestrator` from the branch that became #2794,
launched two rows as separate cloud sessions with `create_session` on `main` 4f26694, and
reported. Times are Helsinki (UTC+2).

| Time | Event |
|---|---|
| 21:19 | Wave opened; window to 02:00. Open P1 to P3 issues: 219. |
| 21:20 | Row A launched on #1630 (a missing test), row B on #2347 (CLI SVG import). |
| 21:27 | Row B: #2347 already fixed on `main`, checked in a browser, closed with a note. No PR. |
| 21:47 | Row A: #2792 merged through the merge queue. Its new test fails with the off-air calls disabled; the whole spec passed, 30 of 30. Left #2793 (P3). |
| 22:14 | `main` CI green on the merge commit: CI, configured suite, Quarantine, Push on main, Post-landing. Report written and archived to the private repository's `runs/waves/`. Open P1 to P3: 218. |

Worked as written: `create_session` from `origin/main`, `send_later`, `/check` and its stamp, the
job queue, PR creation, the merge queue, reading rows with `get_session` and `list_events`, and
pushing the archive to the private repository.

## Steps that did not work as written, and what changed

The coordinator listed thirteen; each is closed one way.

1. `gh repo clone` of the private repository is refused (GraphQL), and plain `git clone` has no
   credentials until the session is granted the repository. **Fixed:** `cloud-delegate.md` says
   to grant it with `add_repo`, then `git clone` into a real `docs/private` folder.
2. A `docs/private` link is not matched by `.gitignore`, so the stop hook saw untracked files.
   **Fixed** by the same step: a real folder is ignored.
3. The runner check counted a CI run queued since 2026-08-06 that never started. **Fixed:** #2794
   ignores a run older than 15 minutes, and that run (31123645874) is cancelled.
4. Row A landed in 27 minutes, before the 30-minute wake, so the coordinator took no repair
   ownership before the landing. **Fixed:** the first wake is 10 minutes after a launch.
5. The commit guard refused a report heredoc, written before a commit, that quoted the trailer
   rule. **Fixed:** `guard-command.mjs` checks only the commit and what follows it; tested.
6. The cloud session's own instructions ask for an attribution trailer that the repository
   refuses. **Dropped:** the refusal is the repository's rule, and its message says what to do.
7. The status write in `queue:merge` is refused by the cloud proxy. **Dropped:** the documented
   `cloud-queue-merge.yml` fallback worked.
8. `verification-dispatch.mjs` answered `UNRESOLVED`. **Dropped:** it is advice only, as
   `verify.md` says.
9. `queue-merge.md` step 5 names a tool a cloud session does not have. **Fixed:** the REST call
   that worked is named there.
10. `npm run jobs` shows a cloud-landed branch as not queued. **Dropped:** jobs are not a cloud
    ledger (`queue-merge.md`).
11. The session-start hook told cloud sessions to work in a worktree, which has no
    `node_modules`. **Fixed:** in a cloud session the hook says to work in its own checkout, and
    the command guard allows a branch there; tested.
12. Closing an already fixed issue was refused once by the auto-mode classifier, then went
    through on a later turn. **Fixed** after the second wave refused a row's auto-merge the same
    way: the row names the refused step and the coordinator finishes it (`orchestrator.md`).
13. A unit test of SVG import needs `DOMParser`, and jsdom is not installed. **Dropped here:**
    the row verified in a browser; a product test-environment change is its own work.

Not established by this wave: whether a cloud session honours `effortLevel` from the
repository's settings file (AC-5), since the wave started before that setting landed.
