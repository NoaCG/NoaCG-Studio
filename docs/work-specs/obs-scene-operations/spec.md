# OBS scene operations

Status: agreed with the owner on 2026-12-09, after the owner's own test of OBS scenes in OBS.
Plan name `obs-scene-operations`. Not built. Child of `docs/work-specs/obs-scenes/spec.md`; it
amends three of that spec's rules, named under "Amended rules".

## Why

OBS scenes work: one rundown folder is one OBS scene with its own browser source link, and the
graphics follow the OBS cut. Operating them is still awkward. The owner's test found:

- The Live dock is the right idea, but its buttons feel slow and it does not say clearly which
  production it controls.
- With OBS Studio Mode on, the operator cannot see or prepare the Preview scene in the dock.
- The playout page's Preview and Program monitors are of little use with scenes.
- A graphic used in several scenes has to be taken once per scene.
- A new scene starts empty and every graphic needs a Take before the scene looks right.

Goal: one person can run an OBS production from the dock alone, and a second person can follow
and prepare graphics from NoaCG, without any new mode, selector or publish step.

## Evidence

- `src/components/home/LiveDock.tsx`, `src/control/liveDock.ts`: the dock is the production page
  drawn as a 300 px column. It lists the scenes on Program, or one picked scene when none is.
  Preview is not shown. The header shows the production name only.
- `src/output/main.ts`, `src/output/sceneScope.ts`, `src/control/obsSceneRows.ts`: every scene
  link already reports through Presence whether OBS has it on Program, in Preview or hidden. No
  event arrives before the first cut, so the state starts as unknown.
- `src/control/graphicVerbs.ts`, `src/control/markerSender.ts`: a button changes only when the
  server answers. `docs/work-specs/live-publishing/evidence/phase-9-latency-diagnosis.md`
  measured send to answer at 205 ms median and 1,005 ms at p95 on staging.
- `src/components/home/ProgramStage.tsx`, `PayloadStage.tsx`: both monitors build the whole
  production with no scene scope, so every scene's graphics are drawn on top of each other.
  `src/output/sceneScope.ts` `scopePayload` and the `settled` option are what a scene link uses.
- `src/model/obsScenes.ts`: a graphic put in a second scene becomes a copy with its own on-air
  state. One scene link added to several OBS scenes with "Add Existing" is one page and one
  state (obs-scenes D9), and its Presence entry lists the OBS scenes it was seen in.
- `src/control/folderPlayout.ts`: a folder can start all its cues on one Take. The dock has no
  scene-wide button (obs-scenes spec, Live dock rules).
- `src/app/router.ts`: `#/dock/<id>` holds one production id. `#/dock` with no id lands on the
  productions list.
- `src/components/home/ProductionPage.tsx`, `PlayoutPanel.tsx`: the header status opens the
  Playout panel. With OBS scenes on it still shows the whole-production "Browser source" link.
  The scene links and the dock link are in Playout settings only.

## Owner decisions (2026-12-09)

- **O1** No Live Production Mode. Automatic updates after the first publish are finished and
  switched on through `docs/work-specs/live-publishing` (its O1). Whether a production is live
  is derived from activity, never set by a button. Both belong to that track, not to this plan.
- **O2** No Preview and Program selector. The dock shows the Program scene and the Preview scene
  together and follows OBS by itself.
- **O3** One permanent dock link. The dock remembers its production on that OBS machine.
  Switching is an explicit press and is refused while something is on air.
- **O4** A graphics multiview with one card per scene replaces the two monitors when OBS scenes
  is on, and also opens in its own tab, where it is view-only.
- **O5** Shared collections: a collection with its own link, added to several OBS scenes with
  "Add Existing", is the normal way to share a graphic across scenes.
- **O6** A scene has a ready look. Graphics are base or on demand. A scene turns its base
  graphics on by itself, and the dock has one Ready button per scene.
- **O7** With OBS scenes on, the Playout panel drops the whole-production browser source link
  and carries the scene links, the dock link and the multiview link instead.
- **O8** Build order: dock basics, multiview, shared collections and Ready, permanent dock link.

## Derived decisions (revertible; each says how)

- **D1** A press shows "sending" on its button within one frame and confirms on the server's
  answer. A failed send says so on the button. Revert: remove the pending state.
- **D2** In a scene that is not on Program the buttons read Show and Hide; on Program they read
  Take and Out. The command is the same. Revert: one pair of words everywhere.
- **D3** Ready on the Program scene needs a second press within 3 s. Ready elsewhere acts at
  once. The dock has no scene-wide Out. Revert: change the guard in one place.
- **D4** A new graphic in a scene is base by default. Productions that exist when this lands
  keep every graphic's current on-air state; nothing turns on at upgrade.
- **D5** Adding a graphic that is already in one scene to a second scene asks once: "Share it"
  moves it to a shared collection, "Own copy" keeps today's per-scene copy.
- **D6** The multiview is for signed-in users who can open the production. A public or
  view-only share link is later work.
- **D7** The dock's remembered production is a new browser storage key. No existing key, route
  or link changes meaning: `#/dock/<id>` keeps working.
- **D8** The whole-production link and the template file stay reachable in Playout settings
  when OBS scenes is on, for a production that also feeds another playout system.

## Behaviour

### AC-1: The dock names what it controls

The dock header shows the production name and its team or "Personal", and "Not published" when
that is the case. The name is never cut off without a tooltip carrying it in full.
Check: a journey in `e2e/output-scene-link.spec.ts`.

### AC-2: A press answers at once

Within 100 ms of a press the button shows a sending state. It then shows the new state when the
server answers, or a failure that can be pressed again. A second press while sending sends
nothing. One press pair produces exactly one command.
Check: a Node test beside `scripts/live-dock.test.mjs` for the state rule, and one journey that
counts commands with a delayed backend.

### AC-3: Program and Preview together

- The scene on Program is the first block, marked Program. With Studio Mode on, the scene in
  Preview is the second block, marked Preview. Other scenes are folded below and can be opened.
- The blocks follow OBS without a press, from the scene links' reports.
- A scene link that is on Program and in Preview at once is shown once, as Program.
- Before OBS has reported any position, every scene is listed unmarked under one line that says
  the OBS position is unknown.
- A press in the Preview block changes only that scene's graphics. Nothing on the Program
  scene's link changes.

Check: Node tests on `src/control/liveDock.ts`; a journey with two scene links whose reported
positions are driven by the test.

### AC-4: The dock matches the playout page

The dock uses the playout page's colours, type and state marks. At 300 px wide nothing overlaps
or scrolls sideways with 12 scenes and names of 40 characters.
Check: a blank-page browser spec that measures the layout; the owner judges the look.

### AC-5: The multiview on the playout page

- With OBS scenes on, the playout page shows one card per scene and per shared collection in
  place of the Preview and Program monitors. A production that also has graphics outside every
  scene keeps one Program card for those.
- A card shows the scene name, its OBS position, its graphics drawn as its link draws them, how
  many are on, a warning when its link is not loaded, and a control that copies its link.
- Clicking a card selects the scene in the rundown.
- A card outside the visible area builds no graphics.
- With OBS scenes off the two monitors are unchanged.

Check: a journey that compares a card's on-air graphics with the scene link's; a Node test that
the card and the link build from the same scoped payload.

### AC-6: The multiview in its own tab

A link in the Playout panel opens the multiview alone at its own address. It shows the same
cards, follows air and OBS position live, and has no control that changes air.
Check: a journey that opens the tab, takes a cue elsewhere and sees the card change.

### AC-7: Shared collections

- A scene folder can be marked shared. It keeps one link.
- The dock shows a shared collection as its own block, always visible, with the OBS scenes it
  was seen in. The multiview shows it as its own card.
- One Take or Out changes it in every OBS scene that contains the link.
- When a shared collection's link is loaded more than once at the same time, the Playout panel
  and the dock say so and name "Add Existing" as the fix.
- Adding a graphic to a second scene asks as in D5. Existing per-scene copies stay as they are.

Check: Node tests beside `scripts/obs-scenes.test.mjs` and `scripts/obs-scene-copies.test.mjs`;
a journey for the D5 question.

### AC-8: Base graphics and Ready

- Each graphic in a scene is base or on demand, set in the rundown.
- Adding a base graphic to a scene, or making a folder a scene, turns its base graphics on.
  When that scene is on Program the page asks first.
- Ready turns on every base graphic of the scene and turns off every on-demand graphic, as one
  press, guarded as in D3.
- A multiview card and a dock block say "Not ready" while a base graphic is off.
- All out on the playout page is unchanged.

Check: Node tests on the scene rules; a journey for Ready on a hidden scene and on Program.

### AC-9: The permanent dock link

- `#/dock` with no id is the permanent link. On first use it lists the account's published
  productions and the operator picks one. The pick survives an OBS restart.
- Opening, editing or publishing any production anywhere else never changes the pick.
- A switch control in the header opens the list again. Switching is refused, with the reason,
  while a graphic of the current production is on air.
- When no scene link of the picked production reports in while another production's links do,
  the dock says OBS is showing another production.

Check: a journey that picks, reloads, edits a second production in another page and sees the
dock unchanged; a Node test for the refusal rule.

### AC-10: The Playout panel with OBS scenes on

- The whole-production "Browser source" row is not shown. Each scene row carries a control that
  copies its link.
- The panel has a row for the Live dock link with Copy, and a link that opens the multiview.
- Playout settings keeps its scene links and dock link, and carries the whole-production link
  and template file (D8).
- With OBS scenes off the panel is unchanged.

Check: a journey in the playout panel's existing E2E file.

## Amended rules of `obs-scenes`

- "The dock has no scene-wide Take" becomes: the dock has Ready (AC-8) and no scene-wide Out.
- "The dock follows only Program" becomes AC-3.
- "One copy per scene" stays available and stops being the only way (AC-7).

## Preserved behaviour

- A graphic on air is never swapped or restarted by any of this.
- A scene link draws settled whether or not OBS shows it, and never falls back to the whole
  production.
- Existing scene links, dock links and Companion keys keep working without a change in OBS.
- Nothing new appears for a production that has OBS scenes off.
- The full playout page still works as an OBS dock.

## Non-goals

- Live Production Mode, automatic updates and the derived "live now" status (O1).
- Reading or switching OBS scenes through obs-websocket or the Bridge.
- OBS video in the multiview.
- Control from the multiview tab, and sharing it without sign-in.
- Entrance animations on a cut to Program.

## Phases

1. **Dock basics**: AC-1, AC-2, AC-3, AC-4, AC-10.
2. **Multiview**: AC-5, AC-6.
3. **Shared collections and Ready**: AC-7, AC-8.
4. **Permanent dock link**: AC-9.

Each phase lands on its own and leaves the product complete. `docs/OBS_SCENES.md` is updated in
the phase that changes what it describes.

## Open questions

- AC-3: OBS reports no position before the first cut. If a real production shows this is in the
  way, a later plan may read the position another way.
- AC-5: the cost of many scene cards drawing at once is not measured. Phase 2 measures it with
  12 scenes before it lands and records the number here.

## Phase notes

None yet.
