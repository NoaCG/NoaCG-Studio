# Graphics that share the screen

Step 1 approved by the owner on 2026-12-15 with the four changes of the second opinion
([comment 7727356335](https://github.com/NoaCG/NoaCG-Studio/issues/3626#issuecomment-7727356335)), and
the overlap rule of [comment 7727403654](https://github.com/NoaCG/NoaCG-Studio/issues/3626#issuecomment-7727403654).
Step 2 is still a draft. Tracked in [issue #3626](https://github.com/NoaCG/NoaCG-Studio/issues/3626).
Split out of [show control](../show-control-surfaces/spec.md) by the owner's decision of 2026-12-14
on #3604 (item 4) and #3438. Outcome served: production, rundown and playout (docs/GOALS.md,
outcome 5). Builds on [OBS scene operations](../obs-scene-operations/spec.md), where PREVIEW first
drew other graphics beside its cue (#3381), and on [playout adjustments](../playout-adjustments/spec.md),
which measures where each graphic draws.

## Why

Several graphics are often up at once: a scorebug, a sponsor, a lower third. Today an operator learns
that two of them cover each other only on PROGRAM, after the Take.

- **Nothing moves and nothing replaces, by design.** Each new graphic in a production takes its own
  playout layer (`nextFreeLayer`, src/model/shows.ts 3570-3575, used at 982), so a Take adds its
  graphic on top of whatever is up. Two graphics replace each other only when they share a layer,
  and the page warns about that clash (`duplicateLayers`, src/model/shows.ts 3577-3590, read in
  src/components/home/ProductionPage.tsx 3716).
- **PREVIEW shows the cue alone in most cases.** It draws other graphics beside its cue only for an
  OBS scene and an All together folder (src/control/previewScene.ts 3-12 and 51-77; drawn as
  `preview-companion` frames by src/components/home/PlayoutMonitors.tsx 24-86, called from
  ProductionPage.tsx 3929-3945). For any other cue, a lower third that would land on the live
  scorebug looks clean in PREVIEW.
- **What it needs already exists.** A companion frame can already be drawn "as aired", with the look
  and machine state air holds (`live: true`, ProductionPage.tsx 3940-3945), and in paint order by
  layer (`z`, PlayoutMonitors.tsx 34-35 and 419). Each cue's drawn box is measured
  (`Measurement.paint`, src/control/cueAdjust.ts 37-42; kept per cue and per graphic in
  src/control/adjustGeometry.ts 57-86).

## Goal

PREVIEW is the picture the Take leaves: the previewed cue with what is already on air behind it,
and a short warning when the cue would cover, or be covered by, a graphic that is up. Later, and
only for graphics made to share, an operator can choose per zone whether a new graphic stacks with
the one there or replaces it.

## Non-goals

- Moving, resizing or reflowing any graphic to avoid another. Nothing moves.
- Taking a graphic off because another one went up, unless a later approved "replace" choice says
  so for graphics made to share. Nothing replaces by default.
- Blocking or delaying a Take because of an overlap. Overlap is allowed: operators often put
  graphics on top of each other on purpose. The warning informs; it never refuses.
- Changing what any Take, Out, All out or Update sends, on any adapter.
- PREVIEW on the exported controller, the OBS dock or Companion. The production page first.

## Owner decisions (2026-12-14, #3604 item 4 and #3438)

- **O1.** Graphics sharing the screen get their own spec, this one, approved separately.
- **O2.** The default stays as today: nothing moves, nothing replaces.
  Overridden for graphics on ONE layer (2026-12-26, #4554): a Take replaces what is up on its layer,
  in every production. Between layers nothing moves or replaces, as before.
- **O3.** First, PREVIEW shows what is already on air behind the previewed cue, with an overlap
  warning.
- **O4.** "Stack" or "replace" becomes an explicit per-zone choice, for graphics made to share.

## Derived decisions (mine, open to the owner's overrule)

- **D1. Behind means what PROGRAM shows, minus what the Take changes.** The graphics drawn behind
  are those up on air on the output the previewed cue airs on: its OBS scene's for a scene graphic,
  otherwise every graphic up, as the ordinary output and PROGRAM show them. (Checked: PROGRAM on the
  production page builds the whole production's payload with no scene scope, `useLocalPayload` in
  src/components/home/ProgramStage.tsx.) With no cue PREVIEW can draw, nothing is drawn behind,
  including an All together folder whose first cue is a clip or a control cue: the folder's own
  graphics are drawn as before. A graphic the Take takes off (a
  One-by-one step's `off` list) is not drawn. The previewed cue's own graphic is never drawn twice:
  a Take of it changes that graphic, it does not add one. The OBS scene rule stays as it is: one
  picture is one output.
- **D2. In force again** (2026-12-26, #4554): PREVIEW does not draw a graphic the Take replaces on its
  layer. What follows is the state from 2026-12-15 until then. **Removed** (owner, 2026-12-15). Two native graphics on one layer both stay up after a Take,
  so a graphic on the previewed cue's layer is drawn with it, as PROGRAM will show it. On one layer
  they paint in pool order, whichever was taken last: the output mounts every native graphic at
  boot in pool order, and a Take moves none of them (src/output/stage.ts).
- **D3. Graphics behind are drawn as aired, at full strength, in layer order.** The same `live: true`
  companion path the OBS scene case uses: air's look and machine state, never unsent edits. Not
  dimmed, because PREVIEW should match what PROGRAM will show.
- **D4. The overlap warning comes from measured boxes only.** It compares where the previewed cue
  paints with where each graphic drawn behind it paints: each one's measured paint box, placed by
  its look (`composeRect`). A graphic with no measurement adds no warning: the page never guesses an
  overlap. Every graphic sits at the stage origin at its own resolution, as the output stage puts
  it, so the boxes compare without scaling. The boxes come from a measurer of their own, one
  document at a time, into a part of their own: each graphic up with what air holds, the previewed
  cue with its saved values, never the draft. A box measured for older values stays until the new
  one lands; the line is information, so that lag is acceptable. One short line under PREVIEW names the graphics,
  for example "Overlaps Scorebug", whichever of the two is on top. A graphic PREVIEW cannot draw
  (a server cue, a control cue, an imported package) is neither drawn nor warned about.
- **D5. Nothing to approve, nothing stored.** Step 1 is a reading of state the session already
  holds. It adds no field to the show, no preference and no setting, so no persisted format changes.
  The overlap boxes never enter the session's `geometry` part, which Publish and the kept boxes
  read, so measuring them changes what no cue publishes.

## Step 1: acceptance criteria (PREVIEW behind the cue)

### AC-1: PREVIEW draws what is on air behind the previewed cue

With a graphic cue PREVIEW can draw, PREVIEW draws every graphic up on air on that cue's output (D1)
as a `preview-companion` frame with `data-live="true"`, in layer order, drawn as aired (D3). It leaves
out the previewed cue's own graphic, whichever cue put it on air, and a graphic the Take takes off (a
One-by-one step's `off` list). With nothing in PREVIEW (including preview-first mode before SPACE),
or nothing on air, PREVIEW is exactly as today. A graphic sharing the cue's layer is drawn, as
PROGRAM will show it.

Scenarios: the scorebug on air, a lower third previewed: PREVIEW shows both, the scorebug with its
aired score. The previewed lower third's graphic already on air with another cue: PREVIEW shows one
lower third, the previewed one. The on-air cue retaken or updated: drawn once, no companion of its
own graphic. A One-by-one folder step whose Take takes the previous strap off: that strap is not
drawn. Preview-first mode: before SPACE nothing is drawn; after SPACE the staged cue shows with what
is up behind it; SPACE again takes it as today. An OBS scene cue: the scene's graphics, as today. A
cue in no scene: every graphic up, scene graphics included (this replaces the #3381 assertion that
such a cue draws alone).
Check layer: a Node test extending `scripts/preview-scene.test.mjs` (`previewCompanions`); a journey
in `e2e/playout-folders.spec.ts`, where PREVIEW companions are already walked.

### AC-2: PREVIEW warns when the cue overlaps a graphic on air

When the box the previewed cue draws intersects the box a graphic drawn behind it draws (each its
measured paint box placed by its look: the look air holds for a graphic that is up, the cue's own
look for the previewed cue), one line under PREVIEW (`preview-overlap`) names each such graphic. It
never names the previewed cue's own graphic. While graphics are drawn behind, the page measures the
previewed cue and each of them in the background with their stored values, so an unadjusted graphic
gets a box. No measurement yet, no warning (D4).

Overlap is allowed. Operators often put graphics on top of each other on purpose, and that must stay
easy. The warning is information only: one quiet line under PREVIEW. It never shows a dialog or a
confirm step, never changes the Take button's look, and never disables, delays or changes a Take.
Nothing is moved or taken off air because of it.

Scenarios: a lower third measured across the bottom band and a sponsor bug in the bottom right corner,
both measured: the warning names the sponsor. The same lower third with only a top-left clock up: no
warning. A graphic up but not yet measured: no warning, and Take still goes. The warning showing:
Take goes at once, as without it, and both graphics are up on PROGRAM.
Check layer: a Node test of the intersection rule in `scripts/preview-scene.test.mjs`; the journey
of AC-1 extended to read the warning and Take while it shows.

### AC-3: Air does not change

Take, Out, All out, Update, ±, Next, a folder's Take and step, and an OBS scene's Take send exactly
what they send today, with or without graphics behind. Typing a value renders the page no more often
than today with a second graphic on air behind the typed cue. The SPACE mode decides and stages
exactly as today.
Check layer: `e2e/playout-air-contract.spec.ts` and `e2e/playout-folders.spec.ts` air assertions stay
green unchanged. The render-count test gains a second graphic on air. The two PREVIEW assertions that
a cue in no scene draws alone (`e2e/playout-folders.spec.ts` "Outside every scene", and
`scripts/preview-scene.test.mjs` "a cue outside every scene") change on purpose, in the same commit.

## Step 2: stack or replace per zone (not specified yet)

Specified only after step 1 has landed and the owner has answered the questions below. Until then,
no graphic carries a share setting and every Take behaves as today.

## Open questions for the owner (step 2 only)

1. **What is a zone?** Option A: the nine anchor zones playout adjustments already use (`Zone9`,
   src/model/adjust.ts 16-19), derived from where a graphic draws. Option B: a few named bands
   (lower third, top corners, full frame) a designer assigns. A is free of new vocabulary; B matches
   how operators talk.
2. **Who marks a graphic as made to share?** The designer, in the graphic (travels to every
   production and to exports), or the producer, per production (fits one show's layout).
3. **What does replace do on air?** Play the outgoing graphic's own Out animation before the new one
   comes in, or cut it.
