# fix-2405 (outage half): operator-outage-not-unpublished.spec.ts

Builder notes for the flake repair of `e2e/configured/operator-outage-not-unpublished.spec.ts`
(7 quarantine entries, latest 2026-12-04, run 47322498194). The other spec named in the same
brief, `production-data-key-tick.spec.ts` (#2405, #1874), fails for a different reason and is
repaired in its own PR; its notes are `phase-fix-2405.md`.

Row class: **test-only** (the spec and one `trial:` script). No product, backend, migration or CI
change.

## Every recorded entry

| Entry | Run | Where | Test | Signature |
| --- | --- | --- | --- | --- |
| 1 (2026-10-21) | 39619250773 | hosted staging, older spec | operator page (`:53`) | publish never started (`_publish.ts:13`); hosted tier, not this cause |
| 2 (2026-11-11) | 42945843116 | configured-suite, main | old control link (`:118`) | `page.evaluate: Execution context was destroyed` at `:164:34` |
| 3 (2026-11-13) | 43449608414 | CI PR selection | old control link | same |
| 4 (2026-11-19) | 44487794172 | configured-suite, main | old control link | same, `:164:34` |
| 5 (2026-11-21) | 44852336249 | configured-suite, main | old control link | same, `:164:34` |
| 6 (2026-11-27) | 45972837538 | configured-suite, main | old control link | same, at the visitor's poll `:176:35` |
| 7 (2026-12-04) | 47322498194 | configured-suite, main | old control link | same, `:164:34` |

Entries 2 to 7 are one failure: every one is the same error from `page.evaluate` inside an
`expect.poll` that waits for the old link to forward. Entry 1 is a different test on the hosted
staging tier from before the old link was a redirect; nothing since repeats it.

## Root cause (test synchronization)

`OldControlLink` forwards with `window.location.replace(pathname + '#/production/<id>')`. That
drops the `?control=` query, so it is a real navigation: a new document. The spec waited for it
with `expect.poll(() => member.evaluate(() => location.hash))`. An `evaluate` that is in flight
when the new document commits rejects with "Execution context was destroyed", and Playwright's
`expect.poll` calls its callback outside its retry (`invokePollMatcher`, playwright 1.61.1: only the
matcher's failure is retried, a throwing callback ends the poll). So whenever one poll tick
overlapped the commit, the test failed; the retry passed.

The product did what its rule says (docs/work-specs/retire-hosted-control/spec.md AC-1, AC-2): it
forwarded, dropped the query, and the retry saw the production page. No product behaviour breaks a
documented rule, so the fix is in the test.

## Fix

Read the address from the page, not from inside it: `expect(page).toHaveURL(url => url.hash ===
'#/production/<id>')` at both polls, then `new URL(page.url()).search` for the "old query is gone"
check. `toHaveURL` reads the browser's committed URL and is unaffected by a navigation. Every
assertion stays: the hash, the empty query, the production page, its name, the asked-again count,
and the signed-out visitor's landing.

## Regression proof (fault injection, local stack)

Local Supabase 2.111.0 (`supabase start -x studio,edge-runtime`), `playwright.live.config.ts`,
one worker, retries off.

- Injection: a temporary line in `OldControlLink.tsx` that busy-waits 1.5 s right after
  `location.replace`, so the old document's main thread holds any `evaluate` until the new
  document commits.
- Old spec with the injection: fails with `page.evaluate: Execution context was destroyed, most
  likely because of a navigation` at `operator-outage-not-unpublished.spec.ts:164:34`, the
  recorded signature to line and column.
- Fixed spec with the same injection: passes (27.1 s).
- Vacuity check: with the injection removed and the forward mutated to keep `?control=` in the
  address, the fixed spec fails at "the old query is gone from the address" (Received
  `"?control=..."`). Reverted.

## Stability brief (written before the run)

Conditions: `endurance.yml` on this branch, `ubuntu-latest`, local Supabase stack, retries off,
one worker (the configured config's count), `npm run trial:operator-outage-old-link` (the old
control link test alone, 75 runs a dispatch).

Rate from CI history since the first report: configured-suite on `main` ran 577 times from
2026-10-31 to 2026-12-05 and recorded this failure on 5 of them (entries 2, 4, 5, 6, 7), so
r = 5/577 = 0.00867. Failures during quarantine windows were not recorded, so this is a lower
bound and N is on the safe side.

N must satisfy 1 - (1 - r)^N >= 0.95, so N >= ln(0.05) / ln(1 - r) = -2.9957 / -0.008703 = 344.2,
N >= 345. **N = 375**: five dispatches of 75, one after another (the workflow keeps one pending run
per branch), giving 1 - 0.99133^375 = 0.962. Zero failures across all 375 is the pass.

Results (endurance.yml, `trial:operator-outage-old-link`, 75 runs each, retries off, one worker):

| Trial | Run | Head | Result |
| --- | --- | --- | --- |
| 1 | 47570031228 | 6432abde | success, 75 of 75 passed |
| 2 | 47592577208 | b5fb2685 | success, 75 of 75 passed |
| 3 | 47598783471 | b5fb2685 | success, 75 of 75 passed |
| 4 | 47603186989 | b5fb2685 | success, 75 of 75 passed |
| 5 | 47607494171 | b5fb2685 | success, 75 of 75 passed |

**375 of 375 passed, zero failures: the brief's pass.** Trials 2 to 5 ran on the head after the
first merge of `main`; the spec and the trial script are the same at both heads, only `main`'s
other changes came in. The final head adds a second merge of `main` (a `package.json` conflict
between `trial:` script lines) and this record, nothing else.

## Release

Not by hand. The spec leaves quarantine by its 20 consecutive passes on `main`
(`scripts/e2e-quarantine.mjs`, RELEASE_AFTER).
