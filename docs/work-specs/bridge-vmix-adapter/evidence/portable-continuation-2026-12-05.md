# Portable V6 and V7 implementation

## Goal

Complete V6 and V7 software using fake vMix and portable verification while a
licensed real-vMix host is unavailable. The preserved V6 implementation starts at
`29b3fdbfba8ea12a9c426861c12df4947159a1a1`. Its closeout record is at
`8803578e85c905b2034f2d4fb35cf602138d6ace` on `codex/plan-vmix-v6-build`.

The software milestones proceed in order, V6 followed by V7. V6 needs independent
software verification, normal queue landing, release verification and exact-merge
checks before V7 starts. Real-vMix acceptance remains pending for both phases.
The earlier five accepted phases and their receipts retain their original scope.

## Scope and decisions

- Complete the existing V6 work on its preserved branch and PR #2575. Reconcile
  current main and current file allocations in an owned worktree before editing.
- Preserve the original feature requirements, mixer-command restrictions,
  CasparCG behavior, state rules, independent review and repair limits.
- Use fake vMix TCP and controlled clocks for hardware-independent behavior, and
  focused browser checks for the production's normal controls. Use the executing
  cloud worker's resource profile and existing queue and verification procedure.
- Keep CI workflows, selection policy, budgets, retry rules, quarantine and
  existing assertions intact. Whole suites remain in the normal Actions flow.
- Each usable software milestone still needs its own Bridge release from its
  exact merge under the current independent Bridge version procedure. Inspect
  main and published versions when choosing the version. Release notes and the
  verification record identify real-device validation as pending.
- V7 may proceed after V6's software milestone passes. The original AC-12 and
  AC-13 hardware requirements keep their unverified status until performed on a
  licensed Windows host. Software evidence has its own explicit scope.
- The final V8 real-production rehearsal and full operator guide remain later
  work. Update incremental Bridge documentation for each implemented milestone.

## V6 software acceptance

1. Finish trim, fades, clip endings and per-cue level under the existing AC-12
   contract and the Rules in `phase-v6.md`. Complete the production-page live
   ending control through the normal cue editor, with exact instance, pairing
   and stale-response guards.
2. Fake TCP and controlled-clock checks prove stopped selection and confirmed
   seeking before Play, in-range playback before reveal, Hold/Loop/Clear at the
   boundary, untrimmed automatic Clear, pause/resume timing, fade endpoints and
   level reset. Cover delayed and contradictory reads, refused or unknown writes,
   external takeover, scoped mute restoration and stale scheduled work.
3. A focused normal browser journey proves the visible controls and live ending
   changes, including invalidation while an action is pending. Preserve the
   existing CasparCG and vMix regression assertions.
4. Fresh independent review assesses the final full diff and state rules.
   Existing repeated-family reassessment and bounded repair rules apply.
5. Normal CI, configured selection, merge queue and exact-merge checks pass.
   Independently verify the released Windows executable and checksum against the
   landed commit through the existing release workflow and artifacts.

## V7 software acceptance

1. State the observable sequence rules before implementation and obtain fresh
   independent Rules review. Preserve V6's verified player and timer authority.
2. Fake TCP and controlled-clock tests prove Play next and Play-through folders
   advance in order, with each entry's own trim, fade-in and level. State names
   the current entry and queued entries. Loop the folder returns to the first
   entry after the last. Out ends the run and retires all pending work.
3. Refuse an entry with no usable length before authorizing its playback. Test
   interruption, takeover, uncertain writes, paused time and stale queued work
   against an oracle derived from the Rules.
4. Focused normal browser journeys prove sequence and folder controls while
   preserving existing assertions. Complete fresh independent full-diff review,
   normal CI, configured selection, queue landing and exact-merge checks.
5. Publish and independently verify V7's own exact-merge Windows Bridge release,
   with incremental documentation and device-validation status.

## Deferred real-vMix acceptance

- V6 still needs Program snapshots proving no frame before the trim's in point,
  measured Pause error at the out point, a visible fade to black, the actual
  SetVolumeFade curve and measured +6 dB gain under the final released code.
- V7 still needs a real three-file folder playing through and looping, with the
  gap between files measured.
- V8 still needs the complete production round with the released executable and
  its final operator guide.

Those measurements require a licensed, freshly qualified Windows/vMix host.
The operator retains Program, Preview and transitions. Use owned synthetic
fixtures and verify restoration of local vMix settings before completing device
acceptance. The original closeout and historical observations remain available.
