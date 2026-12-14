# Show control surfaces and graphics that share the screen

Draft for the owner's approval. Answers issue #3438. Research only: nothing is built until the
owner approves. Outcome served: production, rundown and playout (docs/GOALS.md, outcome 5, rank 1),
through both scenarios, and the agent door (scenario 2: the package arrives with its rundown and
now its surface). Related, agreed and partly built: [pinned live controls](../pinned-live-controls/spec.md),
[playout adjustments](../playout-adjustments/spec.md), [control panel](../control-panel-any-graphic/spec.md).

## Why

The hard part of live graphics is using them: several graphics on screen at once, and the operator
getting exactly the right one on air fast. Today the product gives every show the same page:

- **The controls follow the selection.** The production page draws prep fields and live actions
  for the selected cue (src/components/home/CueActions.tsx). Pinning keeps a pool graphic's live
  controls on screen (`pinnedGraphics`, src/model/profile.ts:97), and ARRANGE can rename, order,
  section and hide declared controls (src/model/profile.ts:60-86). That is all the shaping a show
  gets: there is no button made for a moment of this show, such as "Candidate A wins district 4".
  The rundown is the only place a prepared moment can live, as a cue with a hotkey
  (`ShowCue.hotkey`, src/model/shows.ts:86), and an election has more moments than a rundown can
  order.
- **The agent can prepare the rundown but not the surface.** `noacg save --production` with
  `--rundown` creates or extends a production (cli/src/commands/save.ts:16-30), and a pack carries
  graphics, layers and cues (cli/src/commands/pack.ts:35-48). Nothing in cli/src writes the
  control profile, so nothing the agent sends shapes how the operator runs the show.
- **Hardware already speaks in targets.** A panel presses take-cue, trigger-cue, select-cue and
  the verbs (src/control/panelFeedback.ts:19-35); Companion offers take_cue, trigger_cue and
  graphic_action (companion-module/src/actions.ts:167-192). These are the targets a surface
  button needs.
- **Graphics share the screen only by layer number.** Each graphic is one frame on the output
  stage, stacked by layer; several layers air at once and the stage decides nothing
  (src/output/stage.ts:7-14, 492-500). A new graphic takes the next free layer so two never
  replace each other (src/model/shows.ts:968-973). Nothing knows where a graphic sits: a score, a
  question and a lower third can cover each other, and three lower thirds in a row need three
  hand-made placements.
- **The parts to build on exist.** Playout adjustments place a graphic in nine zones
  (src/model/adjust.ts:17) and the page measures each cue's box (src/control/adjustGeometry.ts:1-12).
- **The page has grown by addition** (ProductionPage.tsx, 6284 lines); nobody has measured presses
  or room per control. The gate that kept panel builders out until ARRANGE and pins proved
  insufficient (docs/CONTROL_PANEL_ROAD.md §3) is opened by this issue's direction.

## Goal

An operator runs a show from a surface made for it: buttons for that show's moments beside the
rundown, made by hand or by the agent from a brief, the same on every operator page. Graphics on
air know where the others are: the page shows when a Take would cover something, and graphics in
the same place share it (three lower thirds in a row) instead of landing on top of each other.
The common actions take fewer presses and less room than today, measured before and after.

## Non-goals

- A second cue or control system (docs/GOALS.md standing non-goal). A surface button only points
  at something the production already has; it never holds its own values, timers, logic or score.
- Macros, sequences or conditions. Combined controls were removed on 2026-10-02 and stay removed;
  a folder's "All together" is the way to air several graphics with one press.
- A layout engine that recomposes a graphic. A graphic that needs another shape for another place
  needs a design (playout adjustments, "The quiz, honestly").
- Free pixel placement of buttons (surfaces are grids that reflow), a new Companion protocol, and
  operator identity, locks or per-operator surfaces.

## Key decisions

Owner's (issue #3438, Direction, binding):

- **O1.** Show-specific control surfaces: buttons and layouts built for the show, which the agent
  can create from a brief.
- **O2.** Combining graphics: graphics know about each other's space and can share the screen.
- **O3.** Review the dashboard as a whole: how buttons work, how much space each control takes,
  how fast common actions are.

Derived (mine, open to the owner's overrule):

- **D1. A surface is presentation over the production.** It lives on the production's profile
  beside ARRANGE and pins (src/model/profile.ts), so it travels wherever the profile does: the
  production page, the hosted control page, the exported controller, duplicate and team save.
  Each button has a label, a colour and one target: take a cue (with its saved values), take a
  folder, fire a declared live control of a pool graphic, or take that graphic out. Pressing it
  does exactly what that target does on the production page today, through the same path, and
  the targets are the ones panels and Companion already press, so a deck can reach them later.
- **D2. A button whose target is gone or not legal now is drawn greyed with one short reason and
  sends nothing.** A deleted cue never fires a neighbour.
- **D3. The agent writes a surface as data, never as code.** The production save (`noacg save
  --production`, the MCP save verb and the pack) takes an optional surface beside the rundown; `noacg validate` refuses unknown targets; `noacg inspect` prints it.
  The skill gets one rule for when a show wants one (many unordered moments, like results).
- **D4. Place is declared, then measured.** Each graphic in a production has a place: one of the
  nine zones it already uses (src/model/adjust.ts:17), refined by the box the page measures. Two
  graphics on air overlap when their boxes intersect; that is all "knowing each other's space"
  means in the first step.
- **D5. Sharing a place is a production choice per zone, not per graphic:** graphics taken into
  one zone either replace each other (today's habit for a lower third) or stack in a row in the
  order taken, using the playout adjustment offset, so no graphic's code changes. Question 2
  decides the default.
- **D6. Overlap warns, never blocks.** PREVIEW names the on-air graphic a Take would cover; the
  operator can still take it. Broadcast safety ranks above taste (docs/GOALS.md).
- **D7. The review is measured, not argued.** A fixed task list (take the next cue, update a
  live score, take a prepared moment, clear all) counted in presses and screen area at
  1366x768 and 1920x1080, before and after each step.

## Acceptance criteria

Each criterion lands as its own pull request in this order and leaves the product working. AC-1
changes nothing; surfaces (AC-2 to AC-5) and sharing the screen (AC-6 to AC-8) can be built in
either order after it.

### AC-1: A dashboard review receipt states presses and space for the common tasks

A receipt in this folder's `evidence/` lists the D7 tasks with presses, pointer travel and the
screen area each control uses at both sizes, on main at a named revision, and ranks at most five
changes by presses saved. Each later AC re-measures the tasks it touches. Check layer: the
receipt itself, read by the owner; no automated check.

### AC-2: A production can hold a surface, and a button does what its target does

On the production page an operator adds a surface, adds buttons for a cue, a folder, a live
control and Out, renames and reorders them, and presses each: the command log shows the same rows
as the same action from the rundown or the live block. The surface survives reload, duplicate and
team save. A production without a surface looks exactly as today. Check layer: a Node test of the
profile read, write and target resolution; a journey in `e2e/dashboard-operator-walk.spec.ts`.

### AC-3: A button with a missing or illegal target is greyed, says why and sends nothing

Deleting the cue, folder or graphic a button points at, or a graphic state where the control is
not legal, greys the button with one line; pressing it adds no row to the log. Check layer: a Node
test of target resolution over each case.

### AC-4: The surface is the same on the hosted control page and the exported controller

A published production shows the same buttons in the same order on the hosted control page and
in the exported production controller, with the same greying. Check layer: a journey in
`e2e/hosted-control.spec.ts`; a Node test of the controller export.

### AC-5: An agent creates a surface from a brief

`noacg save --production` with a surface, and a pack carrying one, install a production whose
surface matches it; a surface
naming an unknown cue, folder or control is refused by `noacg validate` with the name; `noacg
inspect` prints the surface. The skill contract has one rule on when to propose one. Check layer:
Node tests of the CLI and the pack install; the recurring novel-brief benchmark gains one brief
with unordered moments.

### AC-6: The page knows each on-air graphic's place

For every graphic on air the page holds its zone and measured box, and PROGRAM can show the boxes
as outlines on request. A graphic with no stable box (a running ticker) says so and is treated as
its whole zone. Check layer: a Node test over catalog fixtures; a blank-page browser spec for the
measurement.

### AC-7: PREVIEW warns before a Take that would cover an on-air graphic

Selecting a cue whose box overlaps a graphic on air on another layer names that graphic on
PREVIEW; Take still works. No warning when nothing overlaps. Check layer: a journey in
`e2e/dashboard-operator-walk.spec.ts`.

### AC-8: Graphics taken into a stacking zone share it in a row

In a zone set to stack, three lower thirds taken one after another air one above the other, none
covering another, on PROGRAM and on the output; taking one out closes the gap at the next Take, not
mid-air. In a zone set to replace, today's behaviour holds. Output and exports carry the offset as
playout adjustments already do. Check layer: a Node test of the stacking rule; a journey in
`e2e/dashboard-operator-walk.spec.ts` for the three-in-a-row case.

## Open questions for the owner

1. **Where does the surface sit on the page?** Recommendation: a SURFACE region beside the
   rundown that the operator can collapse, not a tab, so prepared moments and the next cue are
   both one press away. If you want it to replace the rundown for shows that have one, AC-2 adds
   a per-production choice and the review (AC-1) measures both.
2. **What is the default when two graphics are taken into the same zone?** Recommendation: stack
   for the lower and upper bands, replace elsewhere, changeable per zone. If you prefer replace
   everywhere until set, AC-8 is opt-in and the agent sets it in the pack.
3. **Should a surface button be able to set field values, not only take a saved cue?**
   Recommendation: no; a button takes a cue, and a moment with its own words is a cue. That keeps
   one place for values and no second cue system. If yes, D1 and AC-2 add a button that carries
   values, and AC-3 must check them against the graphic's fields.
