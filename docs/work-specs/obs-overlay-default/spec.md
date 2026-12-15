# OBS: one overlay link by default, and one cue in several scenes

Answers issue #3439. Approved by the owner on 2026-12-14 with its own recommendations, AC-8 included (owner comment on #3439). Related: the agreed OBS scenes plan
([obs-scenes](../obs-scenes/spec.md)) and its child
([obs-scene-operations](../obs-scene-operations/spec.md)), whose rules this amends where named.
Outcome served: production, rundown and playout (docs/GOALS.md, outcome 5): one reliable workflow
that plays out wherever the production runs, with as little friction as possible (North Star).

## Why

Most OBS productions want what a CasparCG channel gives: one graphics layer above every scene.
NoaCG already has that link, but does not offer it as the way to use OBS:

- The whole-production link (`/output?production=<slug>`) is the Playout panel's "Browser source"
  row (`src/components/home/PlayoutPanel.tsx:233`, `OutputLinkRow.tsx`). It is a bare link and a
  template file, with no OBS words or steps. Once a scene exists it leaves the panel for Playout
  settings (`ProductionPage.tsx:5363-5371`, `ObsScenesSettings.tsx:81-90`).
- The only OBS guide is for scenes mode (`docs/OBS_SCENES.md`); it mentions the whole-production
  link in passing, "for another playout system, or a production without scenes".
- No control picks OBS. The `obs` output profile is presentation only and reads "Browser source"
  (`src/model/outputSetup.ts:1,15`). The panel's switches are vMix, CasparCG and OBS scenes
  (`PlayoutPanel.tsx:291-293`).
- One source in every scene is also the safest air: OBS shows a stale frame of a browser source
  whose scene comes back on air (`docs/OBS_ON_A_REAL_HOST.md` §11, obs-scenes D9). A source that
  is in every scene never goes off air. Add Existing passed on real OBS on 2026-12-10
  (obs-scene-operations, Unverified).

In scenes mode, a graphic needed in several scenes costs one copy per scene:

- A scene is a folder marked as an OBS scene; a cue lives in one folder
  (`src/model/obsScenes.ts:94-108`, `src/model/showFolders.ts:70`).
- A write that puts a graphic in a second scene makes a pool copy "<name> · <scene>"
  (`obsScenes.ts` `separateSceneGraphics`, `sceneCopyId`; obs-scenes D3 and AC-3). Each copy is
  taken, edited and updated on its own.
- The published scene already lists graphic names (`obsScenes.ts:17-26`), and a scene link builds
  the graphics its scene names (`src/output/sceneScope.ts:28-38`). Air is keyed by graphic name
  (`src/model/shows.ts:78-83`). So one graphic named by two scenes would draw in both links from
  one air state: the copies exist only because the record forbids it.

## Goal

Someone who plays out in OBS gets one overlay link and three short steps, and is on air without
learning scenes. Someone who chooses scenes mode puts one cue in several scenes, takes it once,
and edits it once.

## Non-goals

- Creating, reading or checking OBS sources or scenes (no obs-websocket, no Bridge, obs-scenes D1).
- A new playout mode or chooser beyond what Q1 settles.
- Converting existing per-scene copies. They keep working as they are.
- A different placement or different values for one cue per scene (Q2).
- Changing CasparCG, vMix, SPX or the export targets.
- Entrance animations on a cut to Program in scenes mode (obs-scenes D2 stays).

## Key decisions

**The owner's (issue #3439, Direction)**

- **O1** Choosing OBS gives one overlay link and short setup steps: put it in an overlay scene and
  add it to every scene with OBS's "Add Existing" (or a nested scene).
- **O2** In scenes mode, one cue can belong to several scenes, with no copies.

**Mine (derived, revertible)**

- **D1** OBS scenes off is the overlay. That is already how a new production starts, so the
  default needs no new state: the Browser source row gains the OBS steps, and the OBS scenes switch
  stays the option. Revert: none needed beyond Q1's answer.
- **D2** The steps, in the product and in the guide: (1) in OBS make a scene "NoaCG overlay" and
  add a Browser source with this link, at the production's size, with "Shutdown source when not
  visible" and "Refresh browser when scene becomes active" off (the settings `docs/OBS_SCENES.md`
  already gives); (2) in every other scene, Add Existing and pick that source, or add the overlay
  scene as a Scene source; (3) keep it at the top of each scene's source list. The row shows them
  folded under one line, so the panel stays short.
- **D3** The guide leads with the overlay: `docs/OBS_SCENES.md` becomes the OBS guide, overlay
  first, scenes mode after it as the option for graphics that must follow the cut by themselves.
- **D4** One cue in several scenes keeps its home folder and gains an optional list of further
  scene ids. It shows in each further scene as the same row, marked with where it lives. An
  additive optional field: no version bump, a missing list reads as today.
- **D5** Such a cue is one graphic with one air state, one placement and one set of values. A Take
  or Out anywhere (rundown, dock, Companion) changes it in every link of its scenes.
- **D6** Copies stay for what they were for: two different cues of one graphic in two scenes still
  get a copy, because they would otherwise share air with different values. "Also in scene" is the
  new route for the same cue, and the one the cue's menu offers first.
- **D7** Rules that look at "its scene" look at all its scenes: the join, Ready and its Program
  confirm, the OGraf same-layer Take refusal, the multiview cards, the dock blocks and All out
  (which still leaves it as it is). A Ready that would change a cue shown in another scene names
  that scene in its list.
- **D8** Removing a cue from a further scene drops it from that link at the next publish, as
  removing a graphic from a scene does today (obs-scenes R6). Deleting the home folder's mark ends
  its further memberships too.

## Acceptance criteria

The build lands in two steps that each stand alone: AC-1 to AC-3 and AC-8 (the overlay default),
then AC-4 to AC-7 (one cue in several scenes).

### AC-1: With OBS scenes off, the Browser source row offers the overlay and its steps

The Playout panel's Browser source row names OBS, copies the whole-production link, keeps the
template file, and unfolds the D2 steps. Before the first publish it says the link comes with
publishing. With scenes on and a scene made, the panel is as today (obs-scene-operations AC-10).
Check: a journey in `e2e/publish-output-setup.spec.ts` asserting the copied text and the steps,
before and after the first publish.

### AC-2: The OBS guide leads with the overlay

`docs/OBS_SCENES.md` opens with the overlay setup (D2, D3) and when to choose scenes mode instead,
and the row's guide link opens it. Check: the docs gates the change triggers.

### AC-3: One overlay source stays on air across cuts in real OBS

In real OBS, with the link in an overlay scene and added to three scenes by Add Existing, and
once by a nested Scene source: a Take shows in every scene, cuts and fades between scenes show no
stale frame and no reload, and an Out clears it everywhere. Check: owner check in OBS, recorded as
evidence; unverified until then.

### AC-4: A cue can be put in further scenes without a copy

From a cue's menu in scenes mode, "Also in scene" adds a further scene. No pool graphic is made.
The membership survives save, reload, a team merge and publish; a production that predates it
reads unchanged. Check: Node tests beside `scripts/obs-scenes.test.mjs` and
`scripts/obs-scene-copies.test.mjs`.

### AC-5: One Take shows the cue in every scene that holds it

Each scene link of the cue's scenes builds its graphic. One Take puts it on air in all of them,
one Out takes it off in all of them, and a value update reaches all of them. Removing one further
scene drops it from that link only. Check: Node test of the published scenes and `scopePayload`;
a journey in `e2e/output-scene-link.spec.ts` with two scene links.

### AC-6: Dock, multiview, Ready and the join treat the cue as in each of its scenes

The cue shows in each scene's dock block and multiview card. The join takes it once, and leaves it
when already on. Ready counts it in each scene and names the other scenes it would change; its
Program confirm applies when any of its scenes reports Program. All out leaves it. The OGraf
same-layer refusal checks every scene it is in. Check: Node tests in `scripts/live-dock.test.mjs`
and `scripts/obs-scene-roles.test.mjs`; a journey in `e2e/live-dock-layout.spec.ts`.

### AC-7: Nothing changes for existing productions

Existing copies, scene links, dock links and Companion keys work as before; with OBS scenes off
nothing about scenes shows; packs and exports carry no scene membership. Check: the existing
scene specs and Node tests stay green unchanged.

### AC-8: Without scenes the Live dock shows the overlay as one block

With no OBS scene (the switch off, or on with no scene made, the same condition as AC-1's row), the
Live dock shows one "Overlay" block: every graphic cue of the rundown, in rundown order and whatever
folder it is in, each with its own Take and Out as a scene block draws them, and how many are on.
Server and control cues are not drawn by the overlay link and stay on the production page. The
Browser source row's steps offer the dock's permanent link. Check: a Node test of the block's cues
in `scripts/live-dock.test.mjs`; a journey in `e2e/live-dock-layout.spec.ts` at 300 px.

## Owner answers (2026-12-14, issue #3439)

1. **Where does "choosing OBS" live?** No new chooser: the Browser source row says OBS and carries
   the steps (D1), and the OBS scenes switch is the option.
2. **Must one cue ever sit differently in two scenes?** No: one cue has one placement and one set
   of values in every scene (D5); a different look per scene stays a copy (D6).
3. **Should the Live dock work with the overlay?** Yes: AC-8.

The questions as asked:

### Open questions for the owner (answered)

1. **Where does "choosing OBS" live?** Today nothing picks OBS; the overlay is simply the state
   with OBS scenes off. Recommendation: no new chooser; the Browser source row says OBS and carries
   the steps (D1), and the OBS scenes switch is the option. If you want an explicit "OBS" choice
   (for example in a new production), AC-1 gains that control and a persisted choice.
2. **Must one cue ever sit differently in two scenes?** Recommendation: no; one cue has one
   placement and one set of values (D5), and a different look per scene stays a copy (D6). If yes,
   AC-4 and AC-5 add a placement per scene, which reopens renderer state keyed by cue (obs-scenes
   "Later") and roughly doubles step two.
3. **Should the Live dock work with the overlay?** Today the dock shows scene blocks only and has
   none without scenes (`src/control/liveDock.ts:48`); the full production page still works as an
   OBS dock. Recommendation: yes, as a small third step: without scenes, the dock shows the
   rundown's cues as one "Overlay" block with Take and Out. If yes, the spec gains AC-8 with a
   journey in `e2e/live-dock-layout.spec.ts`; if no, the guide points to the production page.

## Build notes, step 2 (AC-4 to AC-7)

- The cue's further scenes are one optional list, `alsoIn`, read only where scene membership is
  read (`src/model/obsScenes.ts`), so the publish, the scene links, the dock, the multiview and
  All out follow from it. The copy rule (D6) reads home membership only.
- The rundown keeps one row per cue (order, drag and selection are per row) and marks the home row
  with its further scenes; the Live dock shows the cue in each scene's block (D4).
- The join keeps its re-Take of a graphic already on air (AC-6 says it leaves it): a further
  scene's link draws a graphic only once a Take reaches it, and scene links draw that Take settled.
  It is taken once and held while any of its scenes reports Program.
- The quick publish of new graphics (#3528) follows a cue into every scene it is in (#3671): a new
  graphic goes to each of its published scenes, and a published graphic newly put in a further
  published scene goes there when it leaves no other. A move out of a scene still waits for Publish
  changes.
