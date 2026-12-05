**V6 assessment complete. Implementation admission is pending the coordinator’s allocation check and independent state-rule review.** The same native thread is available with coordinator-verified GPT‑6.2 Sol and High effort. The Cloud host was reprovisioned, so I reconstructed `/workspace/noacg-vmix-portable-qual-9d4c` at the qualification SHA. Both checkouts are clean. This assessment consumed zero repair attempts.

| Ref | Exact SHA |
|---|---|
| Observed `origin/main` | `e41d6cd0591c3f52932f8dcb7337925405d50599` |
| V5 merge base | `6da76c942cc19136b67ed0235d8074733b129257` |
| Saved V6 product head | `29b3fdbfba8ea12a9c426861c12df4947159a1a1` |
| Qualification checkout | `8803578e85c905b2034f2d4fb35cf602138d6ace` |
| Fetched `origin/codex/plan-vmix-v6-build` | `7e8223f34ec1e153e718270b66a38525f8acea96` |

The fetched head adds only `docs/work-specs/bridge-vmix-adapter/evidence/portable-continuation-2026-12-05.md`. It requires V6 software verification, queue landing, and exact-merge release verification before V7. Licensed-host acceptance remains deferred. [Portable scope](https://github.com/NoaCG/NoaCG-Studio/blob/7e8223f34ec1e153e718270b66a38525f8acea96/docs/work-specs/bridge-vmix-adapter/evidence/portable-continuation-2026-12-05.md)

**Merge findings.** Dry merges of all three V6 heads against pinned `main` produced the same seven conflicts:

- `cli/package.json` and `cli/BRIDGE_CHANGELOG.md`. The draft’s `0.13.0` is already published for other work. Current `main` and the latest published Bridge are `0.14.0`.
- `cli/src/playout/protocol.ts`, `src/control/playoutProtocol.ts`, and `cli/src/playout/server.ts`. Reconcile the mirrored timed-vMix capability and guarded verbs with current audio, media-copy, OSC, and `gain-20` support. The shared editor now offers up to +20 dB, while AC‑12 specifies +6 dB for vMix. The adapter-specific limit needs explicit review.
- `src/components/home/ServerCueEditor.tsx` and `e2e/_fakeBridge.ts`. Carry live ending into the current inline clip controls and retain the fake’s current OSC support. The saved browser journey still clicks an Advanced toggle that current `main` removed.

**Smallest remaining wiring.** `ProductionPage.tsx` renders `ServerCueEditor` without its optional `liveEnding` prop. Supply it from the exact owned timed-vMix instance and route the saved Hold, Loop, or Clear choice through the existing `serverVerb` → `runVmixAndRecord` → `ending-player-held` path. Reuse its pairing, player, session, and generation guards. The accepted reply should update the live ending while preserving the cue and clock anchor. Exercise replacement or pairing invalidation while the reply is pending.

**Review and focused checks.** Before coding, use a fresh independent Rules-first `/so` to reassess the recurring playback-authority findings recorded in `phase-v6.md`, especially which observations authorize a write, reveal, or state update after interruption. Then run the existing controlled-clock AC‑12 cases in `cli/test/vmix.test.mjs`, Studio ownership and serialization checks in `scripts/server-verbs.test.mjs`, CLI and Studio TypeScript checks, and the focused `e2e/playout-cues.spec.ts` journey with live-ending and pending-invalidation coverage. The resolved full diff needs fresh independent review. [V6 rules and prior findings](https://github.com/NoaCG/NoaCG-Studio/blob/29b3fdbfba8ea12a9c426861c12df4947159a1a1/docs/work-specs/bridge-vmix-adapter/evidence/phase-v6.md)

**Allocation.** The historical PR that surfaced #2562 changed `ProductionPage.tsx`, a planned V6 path. The active #2562 repair’s file list was unavailable through public issue, PR, and branch reads. The confirmed paths in quarantine-bot PR #2871 and the tracked `e2e/configured/teams.spec.ts` flake are disjoint from V6’s identified paths. Any additional local repair allocations remain unverified. [#2562](https://github.com/NoaCG/NoaCG-Studio/issues/2562) · [#2537 files](https://github.com/NoaCG/NoaCG-Studio/pull/2537/files) · [#2871 files](https://github.com/NoaCG/NoaCG-Studio/pull/2871/files) · [#2715](https://github.com/NoaCG/NoaCG-Studio/issues/2715)
