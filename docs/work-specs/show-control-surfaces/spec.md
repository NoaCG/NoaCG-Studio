# Show control: the production page first

Revised for the owner's approval from the findings in issue #3604 (owner decisions of 2026-12-14
there and on #3438). Answers #3438. Outcome served: production, rundown and playout (docs/GOALS.md,
outcome 5). Phase A below is approved to build now; the show dashboard is planned on paper only and
is built only if the measurement after phase A meets its gate. Graphics that share the screen are a
separate spec, [*Graphics that share the screen*](../graphics-share-screen/spec.md), and are not
part of this one. Related, built:
[pinned live controls](../pinned-live-controls/spec.md), [control panel](../control-panel-any-graphic/spec.md).

## Why

The hard part of live graphics is getting the right one on air fast when the show leaves its order,
and back to the plan without losing anything. Rundown-led shows already work well: Down and Space
walk the order. Most of the time an operator loses on an unscripted show (an election, a match) goes
to finding a cue outside the order and to taking something off without losing the cue they were
preparing. The baseline receipt (evidence/walkthrough-baseline-2026-12-14.md) measures this on the
rendered page:

- **Taking an interrupting graphic off costs the planned selection.** Out acts on the selected cue's
  graphic (src/control/graphicVerbs.ts 1175-1189), so the sponsor, the count bug or the scorebug can
  only be taken off by selecting it first. Every such task in the receipt loses the planned
  selection and pays for the way back.
- **A cue shortcut only plays.** Pressing it again replays the cue instead of taking it off
  (src/components/playoutKeys.ts 174, 187-190; src/control/verbDispatch.ts 109-120). The sports
  operator who set shortcuts still selects the sponsor to take it out.
- **A pinned live-controls block cannot take its graphic off.** It has the scorebug's goals and
  clock but no Out (src/components/home/ProductionPage.tsx ~5065, src/components/home/CueActions.tsx
  190-347), so halftime starts by leaving the planned cue. "Pin live controls" is offered on a
  graphic with no live controls and then draws nothing (src/components/home/CueRundown.tsx 1180-1188).
- **There is no find in the rundown.** At 1366x768 the page shows 14 of an election's 60 rows; a
  planned candidate 40 rows down is 14 wheel notches away and 11 back. Auto-follow can scroll the
  list away while the operator hunts (CueRundown.tsx 79, 456-478).
- **A candidate in no cue is aired by rewriting a planned cue.** The candidate and data-row pickers
  are native selects with no search (src/components/home/CueEditor.tsx 1089-1118, 1590-1638).
  Choosing a person in the planned cue's menu changes that cue and its name for good, and choosing
  the original person back does not bring its name back. Phase A does not fix this; it is a
  follow-up below.
- **Folder collapse is shared.** `ShowFolder.collapsed` is saved on the show (src/model/shows.ts
  200; src/components/home/useRundownAuthoring.ts 407-411), so one operator opening a folder opens
  it for everyone and writes the production. Folders do not travel to the exported controller or in
  packs (src/model/shows.ts 529-531; cli/src/commands/pack.ts 43-57).
- **Fit is not the problem today.** At 1366x768 every essential control (Take, Out, All out,
  PROGRAM, the selected cue, the pinned scorebug block) is above the fold in all three shows.

What exists to build on: named sections are already folders (`ShowFolder`, src/model/shows.ts
187-213); the OBS Live dock already uses separate Play and Out buttons on one cue
(src/components/home/LiveDock.tsx 475-498, the bound press in graphicVerbs.ts `press`); ARRANGE
stores order and section, but its editor exposes only pin to top, rename and hide
(src/components/home/ActionArranger.tsx 15-22, 104-155).

## Goal

On the production page an operator airs and clears the moments a show keeps coming back to with one
press each, finds any cue by typing, and returns to the planned rundown with nothing lost. The same
pins reach the exported controller where its targets work there, an agent can hand over a show with
its folders and pins ready, and a second operator can run it without help. The walkthroughs measure
it before and after.

## Non-goals

- A second cue or control system (docs/GOALS.md standing non-goal). A pin only points at what the
  show already has; it never carries its own values, timers or logic.
- Macros, sequences, conditions, scripting or free layout. COMBINE was built ahead of demand and
  removed (docs/CONTROL_PANEL_ROAD.md 452-455); a folder's All together airs several graphics at once.
- A show dashboard, until its gate below is met.
- Graphics sharing the screen (stacking, replacing, overlap warnings): the separate spec.
- The hosted control page: it is retired (src/App.tsx 346-349) and nothing here targets it.
- Operator identity, locks or per-operator pins. Pins belong to the show.

## Owner decisions (2026-12-14, #3604 and #3438)

- **O1.** A playout setup belongs to the show. Only screen comfort is personal: panel sizes, and now
  folder collapse.
- **O2.** Improve the existing production page first. Phase A is approved to build now.
- **O3.** Plan the optional show dashboard on paper now; build it only if the measurement after
  phase A shows the improved page is still too slow (the gate below).
- **O4.** Graphics sharing the screen get their own spec. The default stays as today.
- **O5.** A button only points at what the show already has: a cue, a folder, a graphic's live
  control, Out. It never carries its own values.

## Derived decisions (mine, open to the owner's overrule)

- **D1. A pin is an id, not a copy.** A production's profile keeps `pinnedItems: { kind: 'cue' |
  'folder'; id: string }[]` beside `pinnedGraphics` (src/model/profile.ts), in pin order. It is
  additive and optional inside profile v1 (no version bump), left out of the canonical form when
  empty, and travels wherever the profile does: duplicate (which keeps cue ids, src/model/shows.ts
  875), team save, the exported controller. Builder note: profile.ts rebuilds a profile from its
  known fields, so `readShowProfile`, `serializeShowProfile`, the ARRANGE write
  (`withGraphicArrange`), `profileIsEmpty` (a profile holding only pins is not empty) and
  `validateShowProfile` must all learn the field. A build without the field drops pins when it
  rewrites the profile; that is the accepted cost of an additive field, and the reason all of these
  change in the same step.
- **D2. A pin presses the rundown's own paths, never the selection.** A cue chip's Play is the cue's
  Play now, the `trigger-cue` decision in src/control/verbDispatch.ts 109-120 that a cue shortcut
  takes, so its command log rows read "Play now <cue>" exactly as a shortcut's do. A graphic cue
  chip's Out is that graphic's Out through the Live dock's bound press (`press(cue, 'out')`,
  src/control/graphicVerbs.ts ~1176), with the dock's rows. A cue of another kind (server media, OSC,
  HTTP) shows Play only. A folder chip calls the folder's own take and out (src/control/folderAir.ts,
  src/control/folderPlayout.ts) directly, not the held-folder verbs, which act only on a selected
  folder: Play through and All together folders have Play and Out; a One-by-one folder, which takes
  nothing by itself, shows Out only. No chip changes the selected cue or touches a PREP draft.
- **D3. Broken pins are greyed, never redirected.** A pin whose cue or folder is gone, or whose
  target cannot air now, is drawn greyed with one short reason and sends nothing. It can still be
  unpinned.
- **D4. Nothing pinned takes no room.** With no pins the strip is not rendered at all.
- **D5. The walkthroughs are the before and after check.** Every phase A step reruns
  `e2e/walkthroughs/control-walkthroughs.ts` unchanged and commits its receipt. The script already
  takes each phase A way when the page offers it, by the names below (a pinned block's Out before a
  chip, so AC-3 shows whichever lands first), so no step edits it to be measured.
- **D6. The rest of the profile is unchanged.** ARRANGE keeps exposing pin to top, rename and hide;
  this spec adds no ordering or sections editor.

## Phase A: acceptance criteria

#3604's five steps, with the pin step split into cues and folders and the exported controller as
its own step. Each criterion lands as its own pull request and leaves the product working. Order:
AC-1, AC-3, AC-4 and AC-5 in any order; AC-2, AC-6 and AC-7 after AC-1; AC-8 after AC-1 to AC-5.
Every step's pull request runs the walkthroughs before and after (D5) and names what moved. The
names in `code` are the contract the walkthrough script and the later steps rely on.

### AC-1: A pinned cue airs and clears with one press, and the selection stays

A cue's ⋯ menu offers **Pin** or **Unpin** (role `menuitem`, those exact names). A pinned
cue appears as a compact chip (`pin-chip`, `data-kind="cue"`, `data-id`) in one wrapping strip
(`pin-strip`) at the top of the LIVE region, in pin order, with the cue's current name, a visible
on-air state, **Play** (`pin-play`) and, for a graphic cue, **Out** (`pin-out`), pressing through
D2's paths. Revised 2026-12-27 (#4685), the normal look since 2026-12-28: **Pin** pins the graphic's live controls with the cue where it has them, and that cue's Play
and Out are then on the graphic's live card instead of a chip. A deleted cue greys its chip with "This cue was deleted" and Play and Out send nothing
(D3). Pins survive reload, duplicate and team save; with nothing pinned the page is exactly as today
(D4). All out keeps its current rules.

Scenarios: with a strap selected and a title edit typed, Play on a pinned sponsor airs it, Out takes
it off, and the strap is still selected with the edit intact. A second operator who did not set the
show up fires every pin and pins a new cue in two clicks. Deleting a pinned cue greys its chip and a
press adds no row to the log. The walkthroughs: the election's count bug and the sports show's
scorebug, sponsor and halftime are pinned at set-up and taken off with no lost selection.
Check layer: a Node test of `pinnedItems` read, write, canonical form, emptiness and target
resolution (scripts/, beside the profile tests); a journey in `e2e/dashboard-operator-walk.spec.ts`.

### AC-2: A pinned folder airs and clears with one press

A folder's ⋯ menu offers **Pin folder** or **Unpin folder**. Its chip (`data-kind="folder"`) sits in
the same strip, with Play and Out as D2 says for its mode. A removed folder greys its chip.

Scenarios: a pinned All together folder of three graphics airs all three with Play and takes them
off with Out while a cue elsewhere stays selected; a One-by-one folder's chip offers Out only.
Check layer: the Node test of AC-1 extended to folders; a journey in `e2e/playout-folders.spec.ts`.

### AC-3: A pinned live-controls block takes its own graphic off

Each pinned block (`live-block`, with its existing `data-graphic`) has a compact **Out** in its
header (`live-block-out`), enabled while that graphic is live and greyed otherwise. Pressing it takes
that graphic off (graphicVerbs.ts `clearOne`) and leaves the selection where it was.

Scenarios: the scorebug pinned and live, a player strap selected: Out on the block takes the
scorebug off and the strap is still selected; with the scorebug off, the block's Out is greyed.
Check layer: a journey in `e2e/dashboard-operator-walk.spec.ts`.

### AC-4: Typing finds any cue, and Enter selects it without airing it

A find box (`rundown-find`) sits at the head of the rundown. `/` or Ctrl+K, with focus outside a
text field, focuses it; both keys go into src/components/playoutKeys.ts, the one keymap. That makes
`/` a reserved key for cue shortcuts; a production that already saved `/` as a cue's shortcut keeps
it firing that cue, and there only Ctrl+K opens the find. Typing filters the rows to those whose
label, field summary, note or folder name contains every typed word, case- and accent-insensitive,
including cues inside collapsed folders (shown open while filtering, their stored state unchanged).
Matching rows carry `rundown-find-match`; the first is active (`aria-current="true"`) and Up and
Down move the active match. Enter selects the active match (preview only, never airs), closes the
filter, scrolls the list to it and returns focus to the rundown, so Space takes it. Escape clears
the filter and restores the previous selection and scroll. Auto-follow pauses while the filter is
open.

Scenarios: on the 60-cue election, `/`, "aino example", four Downs and Enter select the fifth Aino
Example and nothing airs; Space then takes it. A cue in a collapsed folder is found and the folder
stays collapsed after Escape. Typing in a cue's field never opens the find.
Check layer: a Node test of the matching rule if it is pure, else a blank-page browser spec; a
journey in `e2e/playout-folders.spec.ts`.

### AC-5: Opening or closing a folder is personal and writes nothing

Folder collapse moves out of the shared show into per-browser storage keyed by production, beside
the panel sizes. Toggling a folder does not save the production, does not change what a teammate or
another tab sees, and survives a reload in the same browser. A production whose stored folders carry
`collapsed` is read once as the starting state for a browser with no record of its own; the field is
no longer written (additive change, no version bump).

Scenarios: collapse a folder, reload: still collapsed, and no production write was made. A second
browser context on the same production sees the folder as it was stored.
Check layer: a Node test of the storage read and the starting state; a journey in
`e2e/playout-folders.spec.ts`.

### AC-6: An agent hands over a show with its folders and pins

`noacg save --production` with `--rundown`, `noacg pack`, and the MCP save and pack verbs accept
optional `folders` (`{ name, cues: [cue labels], mode? }`) and `pins` (`{ cue: label }` or
`{ folder: name }`) beside the rundown, as additive optional pack fields. A label or folder name that
matches nothing, or matches more than one, is refused, naming it (and both matches). `noacg validate`
says the same and `noacg inspect` prints both. A production installed from such a pack opens with
its folders and pins.

Scenarios: a pack with two folders and three pins installs and opens with them; a pin naming a
missing cue is refused by name before anything is saved; a pin naming a label two cues share is
refused naming both.
Check layer: Node tests in cli/test (save, pack, the MCP verbs, refusals) and of the pack install
(src/packs/graphicsPack.ts); AC-1's journey covers the second operator.

### AC-7: The exported controller carries the pin strip where its targets work there

The exported production controller (src/export/showExport.ts, which already bakes pinned graphics,
`pinnedFor` ~455) draws the same strip, in the same order, for pinned graphic cues it can air. Pins
it cannot honour there (folders, which do not travel, and live candidate cues, which it excludes,
showExport.ts 419-426) are left out and said once under the strip, never redirected. Companion keeps
its own targets; this changes nothing there.

Scenarios: a production with a pinned cue, a pinned folder and a pinned live candidate cue exports
a controller whose strip holds the cue alone and says the other two are left out; Play and Out on it
air and clear the cue.
Check layer: a Node test of the export's pin list; a journey in `e2e/exports.spec.ts`.

### AC-8: The after receipt is measured and the dashboard gate is read

With AC-1 to AC-5 landed, the walkthroughs run unchanged on main and their receipt is committed
beside the baseline with a short comparison per task, and the gate below is read from it: open or
not open, with the numbers. Gate 1 reads the receipt's strip-capacity probe (16 election cues pinned,
Take, Out and the strip checked against the fold at 1366x768) and each show's count of one-press
moments outside the order; gate 2 needs a prototype only if gate 1 is not met and the owner asks
for one.

Scenarios: the after receipt shows, per task, presses, moves, scrolls, the estimate and slips
beside the baseline's, and states the gate's reading in one line.
Check layer: the receipt itself, read by the owner; no automated check.

## Measure

`e2e/walkthroughs/control-walkthroughs.ts`, run through the job queue with its own config
(e2e/walkthroughs/walkthrough.config.ts), outside every blocking suite:

```sh
npm run queue -- "npx playwright test --config=e2e/walkthroughs/walkthrough.config.ts" --cap 12
```

It builds three shows the way an operator receives them: a routine rundown (Evening News, 18 cues,
a pack), an election night (60 cues and 120 candidates, a pack; 63 candidates in no cue) and a sports
show (a pinned scorebug with live controls, player straps, sponsor, halftime; built from the
catalog). Each is run at 1366x768 and 1920x1080 by the operator who set it up (keyboard, the
shortcuts they gave) and by a second operator who opens it cold and uses what is on screen. Each task
starts from a prepared state and counts presses, pointer moves and travel, wheel scrolls,
decisions, the scripted wall clock from the request to the right graphic up on PROGRAM, the way back
to the planned rundown, and slips (a selection or prepared edit lost or changed). A keystroke-level
estimate of a person's time is computed from the counts (the constants are in
e2e/walkthroughs/_operator.ts). The receipt also says which essential controls fit above the fold at each size
with nothing scrolled, how many rundown rows are in view, and, for the gate, how a strip of 16
pinned election cues sits against the fold at each size. It writes
`walkthrough-output/receipt.md` and `.json`; a step commits them to this folder's `evidence/`.

Limits, said in every receipt: nobody was timed (the estimate stands in), the second operator scrolls
toward a target as if they knew the direction (a lower bound on hunting), a native drop-down's
scrolling is modelled at five options a notch, and the page is the offline build without a
published output.

## Dashboard gate (paper only)

Principles, should a dashboard ever be built:

- It is another view of the same production, built only from phase A's pins (cue, folder, graphic
  live control) by stable id. One action dispatch and one live state; a broken target is greyed and
  never redirected.
- The arrangement belongs to the show; whether an operator looks at the dashboard or the page is
  personal.
- It opens locked, in an operate mode; arranging is a deliberate switch.
- An operator can inspect and repair it in the studio without Claude Code or Codex.
- No macros, scripting or free layout.

The gate: a dashboard build is opened only if, after phase A, either holds:

1. **Too many triggers for the strip.** A demanding show (the election or the sports walkthrough, or
   a show the owner names) needs more than 15 one-press triggers at once, and its pin strip with
   them pushes Take, Out or the strip itself below the fold at 1366x768.
2. **A measured gain.** A throwaway prototype of the dashboard, measured with the same walkthroughs
   against the after receipt (AC-8), shows at least 25% less estimated time on two demanding
   workflows, in two runs in a row, with no more slips.

The prototype is a measurement, not a product: it is not merged. Until one of the two holds, the
dashboard stays on paper.

## Follow-ups, only if the after receipt shows the need

- Searchable candidate and data-row pickers, and airing a candidate in no cue without rewriting a
  planned cue (the baseline's election tasks 3 and 4).
- Showing the production's intended Space behaviour to a relief operator (Space is a per-device
  preference, src/model/prefs.ts 37-42).

## Evidence

- evidence/walkthrough-baseline-2026-12-14.md and .json: the BEFORE receipt, product code as on main
  at 8b2836363 (the receipt's revision differs only in this spec, the script and its config), all
  runs green.
- evidence/walkthrough-ac4-ac5-2026-12-14.md and .json: after AC-4 and AC-5, all 14 runs green. The
  election's two find tasks now take the find in every run, and the wheel scrolls go to 0 (14 and 11
  at 1366x768 before). At 1366x768 the election total moves from 46.5 to 42.3 estimated seconds
  for the operator who set it up, and from 55.1 to 55.3 for the second operator, who types the
  query instead of scrolling and clicking. The other shows are unchanged.

- evidence/walkthrough-pins-2026-12-14.md and .json: after AC-1 to AC-3, all runs green. Against the
  baseline: the count bug comes off in 1 press, not 3, with the planned candidate still selected; the
  sports show takes 8 presses, not 13, with no slips (was 2), by chip and pinned block Out; 16
  election chips sit above the fold with Take and Out at 1366x768. Finding and the candidate tasks
  are unchanged (AC-4 and the follow-up).
- evidence/walkthrough-ac7-2026-12-15.md and .json: after AC-7, all runs green. Run before and after
  on the same machine, every count (presses, moves, scrolls, estimate, way, slips) is unchanged; only
  the scripted wall-clock milliseconds differ. The walkthroughs drive the studio page, and AC-7
  changes only the exported controller.

- evidence/walkthrough-ac6-2026-12-15.md and .json: after AC-6, all runs green. AC-6 changes no
  operator page, and nothing moved: against a run of main at 2add2a6 the same day, every task's
  presses, moves, scrolls, decisions, estimated seconds, way and slips are equal; only the scripted
  wall-clock milliseconds differ.

## Phase notes

(Each phase A pull request adds what the next step must allow for here.)

- **AC-1 to AC-3 (pins).** The data is `ShowProfile.pinnedItems: { kind: 'cue' | 'folder'; id }[]`
  in pin order (src/model/profile.ts, `withPinnedItem`, `pinnedItemsOf`); only `kind` and `id` are
  kept, a duplicate is dropped, and nothing prunes a pin whose target is gone. What a chip offers is
  src/control/pinChips.ts. For AC-6: a pack's `pins` resolve labels and folder names to these ids.
  For AC-7: a cue chip's Play is `trigger-cue`, its Out the graphic's bound Out
  (`verbs.press(cue, 'out')`), and a chip's Play on a cue already on air takes it again, as the
  shortcut does. A folder chip counts as live while its Take is still being sent. Play is greyed
  with the press's own refusal (the shortcut's direct take, or the folder's Take); Out never is,
  but is greyed while nothing of it is up.
- **AC-4 and AC-5.** While the find holds words, the list draws only the matching cue rows, each with
  test id `rundown-find-match` in place of its `cue-<id>`, and folder headers are not drawn. The keymap
  has a `find` verb; `/` (by character, so Shift+7 on a Nordic keyboard) and Ctrl+K reach it only
  when no cue shortcut holds that press, and the shortcut dialog now refuses a new `/` or Ctrl+K. The exported
  controller keeps its own keymap and has no find. Folder collapse is read through
  `src/model/folderCollapse.ts` (`spx-gfx-folder-collapse:<production id>`, per device like the
  rundown width, not per account); AC-2's folder chip and AC-6's pack folders must not write
  `collapsed`.
- **AC-6 (handover).** One rule, src/model/productionHandover.ts (`handoverProblem`, `resolveHandover`,
  `gatheredOrder`), serves the pack reader and install, the server's delivered production
  (src/model/productionDelivery.ts) and the Home package door; cli/src/handover.ts is a copy held to
  it by scripts/production-handover.test.mjs. A label names a cue as built: the rundown's rows by
  stored label, then each unnamed graphic's default row. The CLI and MCP take the handover inside the
  rundown, `{ cues, folders, pins }` (the MCP tool schema had no room for two more arguments).
  Folders and pins come with a new production only; an add to an existing one refuses them. A
  production exported as a pack does not carry them yet (#3635).
  An installed pack's pins are ordinary `pinnedItems`, so AC-7's export carries them.
- **AC-7.** The exported controller's pins are `pinCues` (emitted cue ids, pin order) and
  `pinsLeftOut` (name and reason) on its payload, worked out by src/export/controllerPins.ts. Its
  chips use the studio's names (`pin-strip`, `pin-chip`, `pin-play`, `pin-out`, `data-live`) and
  the left-out line is `pin-left-out`. A chip's Play is the controller's Take to program of that
  cue with the values it holds there (the controller has no separate saved copy: its live presses
  live in the same values), and Out is greyed while the cue is not up. Since #4685 a pinned cue
  whose Play stands on its graphic's live card has no chip, and a chip says its state in words
  (`pin-state`).
