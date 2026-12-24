# Operator dashboards: the prototype

The owner approved prototyping and testing custom dashboards on 2026-12-23. That is not a rollout:
nothing here lands on `main` before a separate decision. Parent: [show control](../show-control-surfaces/spec.md),
whose dashboard section and gate this answers. Outcome served: production, rundown and playout
(docs/GOALS.md, outcome 5).

## Problem

An operator who leaves the running order often (an election, a match) needs the few things that come
back all night under one press each, in a place they chose, and needs the running order to be where
they left it. Pins give a strip of them. A dashboard gives groups, several boards, and one choice that
moves several graphics together.

## Owner requirements (2026-12-23)

- The rundown stays available: rundown alone, both, or the dashboard alone.
- One production, one set of cues, commands and live state. No second playout engine and no separate
  state machine.
- Stable cue and action ids; several cues of one graphic; published productions; team access; several
  dashboards chosen by hand.
- An agent can make the layout and the person can change it afterwards, or make it without an agent.
- The layout does not depend on the output (OBS, CasparCG, browser).
- Selecting a district stages it. Update all airs it.
- An interruption never loses the place in the rundown.

## Design

**A dashboard is a list of pointers in the production's profile** (`ShowProfile.dashboards`,
src/model/profile.ts): groups of tiles in drawing order, no values, timers, scripts or logic. It is an
additive optional field, so an older build reads the show without it. A tile is one of:

| Tile | Points at | A press |
|---|---|---|
| `cue` | a cue's id | that cue's own Take, or Out while it is on |
| `folder` | a folder's id | the folder's own Take and Out |
| `live` | a graphic's id | the graphic's live controls, the block the page already draws |
| `choice` | the ids of cues that pick from the same live list | stages one record for all of them |

**It presses what the page already presses.** A key goes through the pin chip's paths
(src/control/pinChips.ts), so its reasons, its greying and its live mark are the rundown's.
`choice` writes the cues' selections in one save (`setCueSelections`, src/model/shows.ts). Update all
sends one batch for those that are on (`updateSelections`, src/control/graphicVerbs.ts). What a tile
shows is decided in src/control/dashboard.ts, which runs in Node.

**Two things are kept apart.** The dashboards belong to the production, so a team shares them. Which
view a person looks at is per browser (src/model/dashboardView.ts).

**One layout, two views** (2026-12-24, asked for by the owner). *Rundown* is the ordinary page, unchanged.
*Dashboard* puts the keys under the monitors. The monitors and the verbs stand where the ordinary page has
them, and the rundown keeps its column, which can be folded away. The cue editor and a list of more than 16
records open over that column, so no key moves. The number of key columns follows the window (6, 8 from
1600 px, 10 from 2300 px), never the board's own width. A short group shares a row with the next. A
clip's clock takes the place of two settings lines under the verbs, so its coming moves nothing either.

**The running order keeps its own place.** Pressing a key does not select its cue. Opening a key's text
(✎) does, so the page then remembers where the running order was and shows "Back to ...". Down, Up and
Space go on from there. Take, Update, Next, Out and All out are on screen in both views.

**A wrong press is made hard.** A key ignores a second press for 0.7 s after its action changed, so a
double tap is one Take. A key never moves or grows: long names are cut at two lines. A target that is
gone is grey and says so. It is never replaced by another cue.

**An agent hands one over by name** (src/model/productionHandover.ts, the CLI's copy in
cli/src/handover.ts), beside the folders and pins it already can:

```json
{
  "dashboards": [
    { "name": "Results", "groups": [
      { "name": "On air", "tiles": [{ "cue": "Count status" }, { "folder": "District" }, { "live": "Club Scorebug" }] },
      { "tiles": [{ "choice": ["District map", "District result"] }] }
    ] }
  ]
}
```

A name that matches nothing, or two things, is refused before anything is written. What is stored is the
record a person's own arranging writes. A pack exported from Studio carries its dashboards the same way.

## Acceptance

### AC-1: An operator runs a 30-minute show from a dashboard

Layer: `e2e/walkthroughs/dashboard-rehearsal.ts`, run by hand. Video, sound, name straps, changing
results, a map, a countdown, corrections, a late guest, credits and a lighting message that reaches no
light.

### AC-2: An interruption leaves the running order where it was

Layer: the same rehearsal, and `scripts/dashboard.test.mjs`.

### AC-3: A choice stages, and only Update all changes air

Layer: the same rehearsal reads PROGRAM's own frames; `scripts/graphic-verbs.test.mjs`,
`scripts/keyed-selection.test.mjs`.

### AC-4: An agent's dashboard and a hand-made one are the same record

Layer: `scripts/production-handover.test.mjs`.

### AC-5: It works on a published team production

Layer: `e2e/configured/dashboard-published.spec.ts`.

### AC-6: It is measured against today's page

Layer: the control walkthroughs, with the shows set up three ways (`walkthrough.config.ts`,
`walkthrough-spare.config.ts`, `walkthrough-dashboard.config.ts`).

## Not in the prototype

Tournament and match boards, scripts, conditions, automatic switching, free placement and sizes, colours
and icons per key, the exported controller, hardware panels showing a board, and any entry in Creator.
An agent's delivery carries graphics only, so clips, sound and lighting cues are added to a board by
hand. Adding a dashboard to a production that already exists goes through the page, not the agent.

## Before a rollout

- An operator's own trial on a real show, and on a tablet.
- A journey in `e2e/dashboard-operator-walk.spec.ts` for the offline suite.
- The words and place of the view switcher and of "New dashboard".
- `validateShowProfile` and the agent instructions (the `noacg-graphic` skill) learn the format.
- Countdowns are judged only once the countdown fix has landed.
