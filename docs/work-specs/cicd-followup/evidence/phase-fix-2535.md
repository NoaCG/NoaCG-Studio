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
