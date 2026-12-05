# vMix run closeout

The vMix delivery effort concluded on 2026-12-05 after five independently
accepted phases. The original eight-phase specification still has unmet
acceptance criteria.

## Delivered and accepted

| Phase | Delivered capability | Merge | Independent acceptance |
| --- | --- | --- | --- |
| V1 | A production selects one playout system while preserving CasparCG | `4dab8e67af7d76d2e7f2cd180e36d14df9d151b4` | [AC-2](https://github.com/NoaCG/NoaCG-Studio/pull/2291#issuecomment-6722265444) |
| V2 | vMix settings, pairing and guarded Load and Unload of the production Browser input, with a released Windows Bridge | `a3f3e13caacb7bc8cbe4f00f8ffd5d694e489a44` | [AC-1, AC-3, AC-4, AC-5 and the V2 release obligation](https://github.com/NoaCG/NoaCG-Studio/pull/2293#issuecomment-6783585581) |
| V3 | Bridge media players, media-folder access and failure handling | `e9b0c550082c540c925e2cce25ffdee093d2d7b3` | [AC-7 through AC-9](https://github.com/NoaCG/NoaCG-Studio/pull/2368#issuecomment-6791326090) |
| V4 | vMix media cues and transport controls in the rundown | `1b7e067c537d567e119c5f886b22f521b2a80503` | [AC-10](https://github.com/NoaCG/NoaCG-Studio/pull/2378#issuecomment-6884369777) |
| V5 | Clip state and clock readback, scoped recovery after reload and the next released Windows Bridge | `6da76c942cc19136b67ed0235d8074733b129257` | [AC-11 and the V5 release obligation](https://github.com/NoaCG/NoaCG-Studio/pull/2564#issuecomment-6886474421) |

The V5 checker verified the executable and checksum for Bridge 0.12.0 from its
exact merge. Its accepted proof includes 195 Studio checks, 21 focused fake-vMix
checks, Windows browser job j-5261 with 46 passing cases, and the required
exact-merge CI, configured-suite, release and post-landing results. The accepted
V5 merge remains an ancestor of current main at the closeout inspection.
[V5 release](https://github.com/NoaCG/NoaCG-Studio/releases/tag/bridge-v0.12.0)

The current public Bridge release at closeout is 0.14.0. The acceptance status of
V6 and V7 remains unverified at this version.
[Bridge 0.14.0](https://github.com/NoaCG/NoaCG-Studio/releases/tag/bridge-v0.14.0)

## Preserved unfinished work

V6 remains unmerged on branch `codex/plan-vmix-v6-build`, PR #2575. Its last product
commit is `29b3fdbfba8ea12a9c426861c12df4947159a1a1`. This closeout adds only the
evidence record and its work-record reference. The branch and all product commits
are preserved.

The saved implementation covers guarded trim, fades, clip endings and level.
It has focused fake-vMix tests and historical native measurements. At the saved
commit, the live ending control still needs its ProductionPage wiring and normal
browser verification. Fresh independent review, reconciliation with current main,
required Windows verification, queue landing and the exact-merge Bridge release
remain outstanding. Earlier passing measurements apply to the commits identified
in their receipts. Final V6 acceptance remains open.
[Saved draft](https://github.com/NoaCG/NoaCG-Studio/pull/2575)

| Unmet scope | Acceptance still outstanding |
| --- | --- |
| V6, timed clip controls | AC-12 and V6's AC-6 Bridge release |
| V7, Play next and folders | AC-13 and V7's AC-6 Bridge release |
| V8, final operator round and guide | AC-14 and AC-15 |

Any future resumption starts with the saved V6 branch, current main and current
published Bridge versions. The draft's intended Bridge 0.13.0 version has already
been released by other work. A future release needs a newly chosen version and
the normal exact-merge release acceptance.

## Remaining verification

Issue #760 estimated trial expiry around 2026-11-28. No new licensed vMix session
was established for this closeout, so current licence availability is unverified.
The closeout used existing acceptance and release receipts. A future real-vMix
test needs an available licensed host and a fresh check that the operator is idle.
Program, Preview and transitions remain under the vMix operator's control.
[Trial note and parent work](https://github.com/NoaCG/NoaCG-Studio/issues/760)

The earlier #2573 and #2591 dependencies landed and passed their post-landing
checks. Windows queue jobs j-5323, j-5324 and j-5325 passed all eight requested
#2591 cases with exit code 0. Those dependency results are preserved separately
from V6 acceptance.
[Windows results](https://github.com/NoaCG/NoaCG-Studio/pull/2591#issuecomment-7084677583)

The V6 draft is preserved for a future implementation effort. Completing it needs
the remaining control wiring, fresh independent review, required Windows checks
and release acceptance. V7 and V8 remain later work under the original
specification. The delivery record retains the five accepted phases and the
unfinished criteria.
[Delivery closeout](https://github.com/NoaCG/NoaCG-Studio/issues/2289#issuecomment-7444771532)
