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

Further attempts, all passing AC-2: the issue's command twice more at f0078a87 (jobs j-0004,
j-0005), the whole file once at 9840cacf (j-0003), and once at the recorded revision 32728fc6
(job j-0007) in its own worktree against a second local stack built from that revision's own
migrations (up to 0118), so old code met its own schema. 5 of 5. In the same morning as the issue,
a679c5d44 changed how a whole save confirms its body with partial writes off (the mode AC-2 runs
in); that is a candidate for having removed it, not shown. Not investigated further in this PR:
#2535 stays open, without a fix claimed.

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

### Rules (written before the code; corrected after the Rules review)

- **F1** A change of this production that the server has not confirmed when the publisher starts
  is announced to the publisher (`saved`) when a pass confirms it, exactly as a save made after the
  start is. Personal: "not confirmed" means the record's `updatedAt` differs from the identity the
  server last confirmed for it (`documents.body_updated_at`, which the page already reads when it
  opens, `storedRevision`), never the library-wide sync phase. Team: its save is pending when the
  publisher starts, and is announced when the pending state clears.
- **F2** When the publisher starts with this production confirmed (personal: `updatedAt` equals
  the server's identity; team: no save pending), a later pass that confirms only other records
  announces nothing (G3: "a sync of another record lights nothing"), as before. This holds also
  when other records, or another tab's adopted changes, are unconfirmed at the start.
- **F3** Unchanged: the publisher's own decisions (single flight, newest wins, grace for another
  page's save, retries, refusals, red after 20 s); only which confirmations reach `saved()` changes.
- **F4** No extra server read: the start compares with the identity the opening read already
  returned; at most one `saved()` per pass that confirms a change of this production.
- **F5 (named, unchanged)** The publisher's own catch-up pass (`catchingUp`) announces nothing; an
  own edit it happens to push is published by that same attempt, which reads the confirmed revision
  right after the catch-up (`autoPublish.ts` `attempt`). An own edit made after that read is
  announced by its own pass.

Rules review: fresh read-only `/so` session_017SdbwNTBFMUe8N5nt9YSCa on f0078a87, verdict AGREE
WITH CORRECTIONS, grade A; the corrections above (F1 personal by confirmed identity, F2 extended,
team "clears", F5 named) are its findings.

Observable proof planned: a Node test over the save-detection rule as a pure function that the
hook itself imports (scripts/auto-publish.test.mjs): both start-mid-save cases, the cases that
announce nothing, a failed pass and the catch-up, red on the current rule; and the e2e timing
(line 797, AC-5's first settle) from repeated runs with a trace showing the publish seconds after
the save.

### Rules found after coding

- **F6** A production page whose record revision is not known yet (G3 section 8: the record has no
  row yet because its first push is still waiting, or it was stored before 0117) reads the revision
  again as soon as this page's own save is confirmed (personal: a sync pass ends synced; team: its
  save is not pending), not only on the 30 s read. Only while the revision is unknown; the state
  replayed at subscription is not a save.

How it was found: with F1 to F5 in place, line 797 still failed once in two (job j-0008, trace
`out-797-fixed/...-repeat1`). Its trace: the revision read at 21:39:10.777 answered `[]`, because
the production had no `documents` row yet; this page created it at 10.787 (`POST documents`, 201).
The test publishes and reloads before the 2.5 s push debounce, so the page opened with the
revision unknown, kept Publish changes, and asked again only at 21:39:40.742, 30 s later. The
pre-fix failure (j-0003) shows the same: identity read at 21:19:32.879, row created at 33.130.
G3 section 8 says the page keeps Publish changes "until its next save"; that save was the page's
own, confirmed 30 s before the page noticed.

### Proof

- Node: `scripts/auto-publish.test.mjs` F1, F2, F4, F5 over `syncSaveWatch` and `teamSaveWatch`
  (`src/control/autoPublish.ts`), which the hook imports. Mutation: the old rule (baseline taken from the record at the start, team pending
  ignored) re-injected turns F1 and F4 red; restored, 16 of 16 pass.
- e2e, local (this worker, local stack, one worker, retries 0), line 797 twice with traces:
  - before both fixes: j-0003 failed (publish 27.5 s after the save);
  - with F1 to F5 only: j-0008, 1 of 2 failed (the F6 case above);
  - with F1 to F6: j-0009, 2 of 2 passed in 48.5 s (1.3 min before). Trace: save at
    21:42:08.168, revision read at 08.201, publish at 08.605; the second run 21:42:30.502,
    30.530, 30.927;
  - after review round 1 and simplify (6096245d): j-0012, `--repeat-each 5`, 5 of 5 passed in
    2.0 min; save to publish start 0.45, 0.42, 0.41, 0.45, 0.44 s in the five traces.
- Other Node tests on the changed modules: `scripts/playout-status.test.mjs` 16 of 16.
- `tsc --noEmit` and eslint on the changed files: clean.

### /check review round 1 (code-review, high, on 23d00d29)

Family: F2 ("a pass that confirms only other records announces nothing") and F4. Class: product
defect. Six findings, all confirmed against the code:

- the publisher's starting identity came only from the opening read, so saves confirmed while the
  publisher was off (switch off, its read pending, a restart) left it stale and a later
  other-record pass was announced (important);
- a catch-up pass never moved the identity, so the next other-record pass was announced
  (pre-existing on main, same class);
- another tab's change of this production, adopted here and confirmed by that tab, was announced
  as this page's save, skipping the grace that lets the saving page go first (pre-existing, same
  class);
- the team F6 re-read ran on every team-state notice while the revision was unknown, not only when
  this production's save stopped pending (important);
- F6 ignored a pass that wrote the row but ended `error` (nit);
- the trial's count and exclusion were not written down (nit; section below).

One rule fixes the first three: `synced` means every local change is confirmed, so it always moves
the identity (in the hook while the page may publish, and in `syncSaveWatch`), and only a pass this
page ran (`syncing`, not a catch-up) can be its own save. New Node cases for the catch-up and the
other tab. With `main`'s original rule re-injected, F1, F2 (other tab), F4 and F5 fail; restored,
17 of 17 pass.

## Trials on CI runners

**Pre-fix measurement**, written here after the run (the count was chosen before it: 7 whole-file
repeats, the most that fit the trial's 75 minutes at the CI history's ~8 min a file). `npm run
trial:publish-guard-measure`: `endurance.yml` on this branch at 9840cacf (no product change), one
ubuntu-latest runner, local Supabase, one worker, retries off, the whole file in order 7 times
except "two members" (it needs the teammate account, which the trial does not make; it has no
recorded failure). Run [47570221179](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47570221179):
**77 of 77 passed** (1.1 h). AC-5 passed 7 of 7, line 797 7 of 7 (53 s each, the 30 s wait
included).

So neither the AC-5 signature nor #2535's AC-2 reproduces with the file alone, on CI or here. The
CI failures happen in a configured shard, after the other specs of that shard ran in the same
worker with the same account, and the retry (a fresh worker) passes.

### /check simplify (four cleanup passes)

Applied: the watch split into `syncSaveWatch` and `teamSaveWatch` (no union types), the team
re-read driven by `teamSaveWatch` instead of a second hand-written edge, one `teamPending` and one
`updatedAtOf` lookup, and the record read only on `synced`. Skipped, with reasons: reporting pushed
record ids from `runSync` (a change to the shared sync engine outside this diff and its reviewed
Rules, and it still could not tell a catch-up or another tab's write apart); dropping the identity
update on every synced state or the team subscription once the revision is known (an O(1) store
read per notice).

## Stability brief (written before the post-fix runs)

Two conditions, each with its count fixed here.

**(1) The file alone on a CI runner** (`npm run trial:publish-guard-measure`, the same trial as the
pre-fix measurement: endurance.yml, local stack, one worker, retries off, the file 7 times in order
less "two members"). Pre-fix this condition measured 0 failures in 77 runs, so it has no rate to
size a count from; it is run once at the reviewed head as the same-condition regression check:
**N = 7 file repeats (77 runs), pass = 77 of 77.** It also shows whether the 30 s waits are gone on
a CI runner (line 797 took 53 s a run pre-fix).

**(2) The condition the CI failures happen in: the full configured suite** (configured-suite.yml,
four shards, the spec in a shard after its neighbours, the same account), dispatched on this branch
at the reviewed head with `node scripts/candidate-dispatch.mjs`. Rate from CI history since
quarantine: r = 6/28 = 0.214 (readings of this spec on main, above). N must satisfy
1 - (1 - r)^N >= 0.95, so N >= ln(0.05) / ln(0.786) = -2.996 / -0.2408 = 12.4: **N = 13 dispatches,
pass = publish-guard passes on the first attempt in all 13** (a retry pass counts as a failure, as
the quarantine reading does). 1 - 0.786^13 = 0.956. Each run is about 15 min; dispatches run one
after another (one pending run per branch).

What this can and cannot show: AC-5's mechanism is not established (not reproduced in isolation,
here or on CI). This PR fixes the publisher defect it found and does not claim AC-5. (2) measures
whether AC-5 still fails in its own condition with these fixes in; any failure there is reported
as AC-5 unresolved, not retried away.

### Stability results (recorded after the runs)

**(1) met.** Trial [47578101755](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47578101755)
at 6e25f921 (the reviewed code; later commits change only this file and the merge of `main`):
**77 of 77 passed** in 53.4 min (pre-fix 1.1 h). Line 797 took about 31 s a run (53 s pre-fix).

**(2) met.** 13 configured-suite dispatches at fd463b20 (the same code as 6e25f921), one after
another except runs 3 and 4, which overlapped (a dispatch the script misread as failed), 4 shards, the workflow's own worker count. publish-guard passed on the first attempt in
all 13, 0 failures and 0 retries:

| # | Run | Run result | publish-guard first attempt |
|---|---|---|---|
| 1 | [47578492688](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47578492688) | success | 0 failures |
| 2 | [47580280813](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47580280813) | success | 0 failures |
| 3 | [47582073802](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47582073802) | success | 0 failures |
| 4 | [47582088800](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47582088800) | failure (1) | 0 failures |
| 5 | [47585301387](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47585301387) | success | 0 failures |
| 6 | [47587066135](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47587066135) | success | 0 failures |
| 7 | [47588704389](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47588704389) | success | 0 failures |
| 8 | [47590341131](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47590341131) | success | 0 failures |
| 9 | [47591970023](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47591970023) | success | 0 failures |
| 10 | [47593646211](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47593646211) | success | 0 failures |
| 11 | [47595207623](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47595207623) | success | 0 failures |
| 12 | [47596753555](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47596753555) | success | 0 failures |
| 13 | [47598436929](https://github.com/NoaCG/NoaCG-Studio/actions/runs/47598436929) | success | 0 failures |

(1) Run 4 failed on another spec only: `operator-outage-not-unpublished.spec.ts`, quarantined
since 2026-12-04 under #2371, failed and then passed; it is not in this PR's selection.

Reading: at the pre-fix rate (0.214), 13 clean runs had a 4.4% chance. So AC-5 most likely no
longer fails in its own condition with this fix in. Its mechanism is still not shown (see below),
so this PR does not claim AC-5 fixed. The quarantine releases the spec only after its 20 passes
on `main`.

## AC-5 (the CI flake): what was tried, and what remains

- Alone: 2 of 2 locally (j-0002); in the whole file: 1 of 1 locally (j-0003; the later j-0010 was
  refused by the job queue and ran nothing) and 7 of 7 on a CI runner (trial 47570221179).
- The six failing CI attempts kept no trace (the configured suite keeps traces on retry only), and
  their error context shows only the production page. In the passing retry's trace the output
  booted in about 1 s (`control_output_resolve` at +0.8 s, ready at once).
- Ruled out by reading `src/output/main.ts`: the output publishes `__noacgLive` right after its
  first resolve answers a published payload; nothing else is awaited, and its self-reload for a new
  build waits 5 minutes. So 60 s at 0 means the first resolve did not answer a stamped published
  payload in that minute, or the page was not answering evaluate, in the shard's conditions only.
- Not established. The spec stays quarantined. Condition (2) then ran 13 of 13 clean in AC-5's
  own condition (results above), so the failure most likely went with this fix, unproven.

Nits from the final review, left with reasons: the spec's comment at line 834 still says the
revision becomes known at the next 30 s read (now also on this page's own save); editing the
quarantined spec would put it into this PR's selection for a comment. A server identity of null
with the revision known starts the personal watch unknown, so the first own pass announces once
(rare; `saved()` still checks `confirmedRevision`).
