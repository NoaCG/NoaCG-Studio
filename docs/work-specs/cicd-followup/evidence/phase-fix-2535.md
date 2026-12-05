# fix-2535: the quarantined publish-guard spec

Owner-requested scoped flake repair during the cicd-followup run (#1967), started 2026-12-05.
Builder session on branch `claude/plan-cicd-followup-fix-2535`, from `main` at e41d6cd0.
Issues: #2535 (AC-2 fails after the tests before it, locally), #2371 (quarantine incidents),
#2768 (stale quarantine).

## What CI actually records

`e2e/configured/publish-guard.spec.ts` entered quarantine on 2026-11-14 from run
[43583442187](https://github.com/NoaCG/NoaCG-Studio/actions/runs/43583442187) (shard 1/4). The
test that failed there and passed on retry is **AC-5**, "only what changed is sent, each image
once, on both publish paths" (line 955), not AC-2. AC-2 passed in that run.

Since then the spec runs once per push to `main` in the configured suite's quarantine reading
(status `noacg/quarantine/e2e/configured/publish-guard.spec.ts`). Over the last 80 commits on
`main` (read 2026-12-05T21:30Z), 28 carry that status: 22 success, 6 failure. Every one of the six
failures is the same test with the same signature, first attempt failed, retry passed:

| Run | Shard job | Failing test | Signature |
| --- | --- | --- | --- |
| [47566661010](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47566661010) | 145819925870 | AC-5, line 955 | `publish-guard.spec.ts:1101:53` Expected: 3, Received: 0 |
| [47434175852](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47434175852) | 145407657795 | AC-5, line 955 | same |
| [47322086706](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47322086706) | 145004101003 | AC-5, line 955 | same |
| [47256410090](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47256410090) | 144784831620 | AC-5, line 955 | same |
| [47255128333](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47255128333) | 144780487507 | AC-5, line 955 | same |
| [47247715829](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47247715829) | 144755275007 | AC-5, line 955 | same |

Line 1101: a fresh output page opened on the production (`Desk P`) never reports a held version
(`readyOf(air).v.n` stays 0) for 60 s while the server holds version 3. In the passing retry of
run 47566661010 the same poll took 0.4 s (its trace). The failing attempts kept no trace (the
configured suite keeps traces on retry only).

CI rate of the spec since quarantine: 6 of 28 recorded readings failed, r = 0.214. AC-2 has no
recorded CI failure.

## #2535 (AC-2) locally

Reproduction attempt 1 (2026-12-05, this cloud worker, local Supabase stack from
`scripts/configured-stack.mjs`, Supabase CLI 2.111.0, one worker, retries 0), the issue's exact
command at e41d6cd0: 4 of 4 passed, AC-2 included (29.8 s).

(Investigation continues below.)

## A product race found on the way: a page's own save waits for the 30 s poll

**Observed.** Local full-file run (job j-0003, 2026-12-05T21:10Z, at 9840cacf): line 797 failed,
`production-status` never read "Updating outputs" within 30 s of the edit. Its trace: the edit's
save landed at 21:19:35.786 (`POST documents`, 200) and the automatic publish started at
21:20:03.256 (`PATCH control_shows`), right after the page's periodic read at 21:20:02.837, 27.5 s
later. In CI's passing retry of AC-5 (run 47566661010), the step "the pictured graphic saved and
published" also took 30.1 s. G3 section 3 says: "A publish starts as soon as this page's save of
the production is confirmed ... for a personal production when a sync pass ends synced, for a
team one when its save is no longer pending."

**Cause (src/components/home/useAutoPublish.ts, the effect that runs the publisher).** The
publisher starts only once the page is `active` (switch read, revision read), a moment after the
page opens. It learns of its own save from the sync phase:

- personal: `onSyncState` replays the current phase, so a subscriber joining while the edit's pass
  is pending or running sets `wasSaving`; but `savedAt` was initialised from the record as it is
  now, which already carries the edit, so when that pass ends synced `now === savedAt` and the
  save is dropped. The publisher's opening check had answered "wait for the local save"
  (`confirmedRevision` -> `{ wait: 'local' }`), so nothing publishes until the 30 s read, which
  then treats the save as another page's and may add the 20 s grace;
- team: `subscribeTeamState` does not replay and `wasSaving` starts false, so a team save already
  pending when the publisher starts ends unseen, the same miss.

Any edit made in the first seconds after a production page opens (before its push debounce and
pass end) hits it. It is the class "a save under way when the publisher starts is never
announced".

### Rules (written before the code)

- **F1** A save of this production that is not yet confirmed when the publisher starts (personal:
  the sync phase is anything but `synced` at that moment; team: its save is `pending`) is
  announced to the publisher (`saved`) when it is confirmed, exactly as a save made after the
  start is.
- **F2** When the publisher starts with nothing unconfirmed (personal: phase `synced`; team: no
  save pending), a later pass that confirms only other records announces nothing (G3: "a sync of
  another record lights nothing"), as before.
- **F3** Unchanged: the publisher's own decisions (single flight, newest wins, grace for another
  page's save, retries, refusals, red after 20 s); only which confirmations reach `saved()` changes.
- **F4** No extra server read in the steady state: at most one `saved()` per pass that confirms a
  change of this production, and none for a pass started with nothing of it unconfirmed.

Observable proof planned: a Node test over the save-detection rule as a pure function
(scripts/auto-publish.test.mjs), with the subscribe-mid-pass sequences for both paths, red on the
current code; and the local e2e (line 797) and AC-5's first settle back under a few seconds.

(The AC-5 output signature at line 1101 and #2535's AC-2 are investigated separately below.)
