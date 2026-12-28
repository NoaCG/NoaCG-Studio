# Dashboard pages

Status: a plan, not agreed yet, corrected after one internal second opinion (28 December 2026). No product code is written before the owner agrees to it, and nothing
reaches everybody before a second yes. Parent: [show control](../show-control-surfaces/spec.md). It
replaces the design of the [prototype](../operator-dashboards/spec.md), whose measurements and trial it
builds on. Outcome served: production, rundown and playout (docs/GOALS.md, outcome 5).

Facts about today's product were read on `main` at `5cbe8d18` (28 December 2026). The prototype is on
an older base and is never merged: its parts are carried over one phase at a time.

## Problem

A show that leaves its order (an election, a match, a live magazine show) needs 20 to 60 things under
one press each, in places the operator chose. The rundown is a list in one order, and its pins are a strip
for a handful. The prototype gave a board of buttons under the monitors. The owner ran the trial on
Windows and wants it built, as a choice beside the rundown, with these changes.

## Owner requirements (28 December 2026)

- R1. A choice beside the ordinary rundown. Two computers may run one show in different ways, and a third
  person may do one job on a phone.
- R2. Pages, as on a Stream Deck: clear arrows, how many there are, a plus to add one, no limit to run
  into. "It doesn't have to be more complicated than that."
- R3. Clear groups: the operator puts borders around the buttons they choose, and names them.
- R4. A few button sizes. The default is the trial's.
- R5. Own colours on buttons. Red is kept for what is live.
- R6. What is live is clear on the button and on its cue in the rundown.
- R7. Arranging is easier. "New dashboard" and the way back from it were confusing. Editing a button in
  the column at the right, where the rundown is, was liked.
- R8. Macros later: one button, several graphics, delays between them. Very easy to make, and tried
  before it is built, "because people won't use it if it's difficult to build".
- R9. Custom playout made for one show (a map whose parts are pressed) stays possible, made with
  Creator or our tools. It is not built for everybody now.
- R10. The quick buttons in the rundown view (pins and live buttons) go on beside this.

Not now, in the owner's words "nothing we need to worry about yet": teleprompters, several mixer buses,
CuePilot, and the map as a ready feature.

## What was found first

**The map in the trial.** It could not work as the owner tried it. The map was only a picture that goes on
air: nothing in it could be pressed. Districts were chosen from a list on another tab ("Results"), and
the guide said so in one short line. So it was a gap in the trial, not a fault that a repair would fix.
What the owner pressed was not recorded. Phase 6 keeps the way open for it.

**Red in the trial.** The trial show was never published, so its graphics were up on that page only and
their buttons were grey with a white edge and the word UP. Only clips were red. The trial was also built
before the rundown got its red rows (#4543, #4553). On `main` a cue on air is a solid red row, and
a cue that is up but not live has red dashes. So the rundown half of R6 is live; the buttons take the same rule.

**Several computers today.** Tried on 28 December with two signed-in computers on one published show,
a local server and one output:

| What | Result |
|---|---|
| One takes a cue; when the other page shows it | 92 to 145 ms, 6 of 6 |
| Both take the same cue at the same moment | on air once, 9 of 9; one press lands, the other page says the air did not change |
| Both take different cues of one graphic at once | one of the two is on air and both pages show the same one, 9 of 9 |
| Both take it off at once | off, sent once, 4 of 4 |
| B clicks Take just after A's Take has turned B's button into Take off (60 ms) | **the graphic goes off, 6 of 6** |

The last row is a fault of today's page. `src/control/takeBounce.ts` guards only against a double click on
one's own Take. A dashboard has one button for on and off, so it must not copy this. The ordinary page's
own button is repaired as a small task of its own, not here.

Read in the code, not tried: which cue is selected, which page is open and the window's layout belong to
each computer. Edits by two people merge field by field. An unpublished show shares nothing live: each
computer has its own air. Clips, OBS and device cues go through NoaCG Bridge, so only a computer with a
Bridge can press them; elsewhere their state reads "Unknown". A team's commands share one limit,
50 in 5 seconds for a show. The phone page (#4819) is built and not landed. It shows pinned things only.

**One button for many graphics exists, delays included.** A folder set to All together starts all its cues with one
press, and each cue in it can wait 0 to 10 seconds (`ShowCue.delayMs`, the Delay box in the folder's editor). A timed
cue can end itself or take the next. What is missing: clips and other cues sent to a playout server ignore the delay
(`togetherDelayMs`); the wait is a timer in the open page (`src/control/serverPlayout.ts`), so it depends on that page
staying open; and the cues must be put in a folder first, which few would guess. An earlier macro-like feature (combined
controls, with ordered steps and waits) was removed on 2 October 2026 because no stored show used it.

## Design

Derived choices, open to the owner's overrule.

**D1. Three words: page, group, button.** The Playout view gets one switch, *Rundown* and *Dashboard*. It
is remembered per computer. There is one dashboard, which has pages; "a new dashboard" does not exist.

**D2. The page strip** stands above the buttons and never moves: `‹`, the page's name with "2 of 5", `›`, `+`.
Pressing the name lists all pages, to jump to one. Page Up and Page Down turn the page unless text is being
typed. The arrows stop at the first and last page. A page name has a red dot while something on that page is on
air, and an arrow has one while something is on air on a page in its direction. Turning a page sends nothing.
`+` adds an empty page after this one and opens Arrange.

**D3. A group** has a border and a name (which may be empty), and its buttons flow in rows inside it. The
group has a size for its buttons: Small, Normal (the trial's), Large. One size per group keeps rows straight, and
is the default. **Any single button may have its own size** (owner, 28 December): its settings offer *As the group*, Small, Normal and
Large. A button on *As the group* follows the group when that changes, one with its own size keeps it, and the group's settings
then show *Same size for all*. What it costs, measured on the clickable page with 30 Normal buttons in one group: one Large button makes
its row 34 px higher and moves the buttons after it out of line with the rows above and below; three Large ones in different rows
made the group 464 px high instead of 288 at 1366 px wide (from 4 rows to 5), three in the same row 322. So Large buttons sit best together, first in a
group. Nothing is moved for the operator: the order is theirs. A group is as wide as its buttons need, up to the board's width. Groups stand side by side where they fit. A button never moves because of what is on air.

**D4. A button points at a cue or a folder** by its id and carries no values. Its name is the cue's name, so
a corrected name is correct everywhere. Its colour is one of six (blue, teal, green, purple, sand, white) or
none. None means the colour the cue has in the rundown today (`cueColor`). That one can be any colour, so one rule decides:
a clearly coloured hue between pink-red and yellow (330 to 60 degrees, saturation above 45%) is not used and the button
is plain. The six pass that rule, tested. There is no free picker, so nobody can make a button that looks live.

**D5. Red means on air and nothing else.** The states and words are those of `pinState`
(src/control/pinChips.ts), so a button, a pin and a row never disagree:

| State | Button | Rundown row, as today |
|---|---|---|
| On air | bright red fill, white edge, "ON AIR" | solid red |
| Up, not live (not published, or its scene is not on program) | dark, red dashes, "NOT LIVE" (grey dashes for the scene) | the same dashes |
| Last heard on air, or not confirmed | dark, red edge, "ON AIR?" | as the row says |
| Part of a folder on air | bright red, "2 OF 3 ON AIR" | as the folder row's own words |
| Sending, no reply | dark, with the word; offers Out as soon as the cue may be up | as today |
| Unknown, checking (a clip on a computer without Bridge) | dark, with the word, never drawn as off | as today |
| Practice run | blue in place of red | blue |

The own colour gives way to these. The state always has a word, for people who do not tell red from green.

**D6. A press is bound to what the button said.** A Take never becomes an Out, and a press that no longer fits is refused
with the reason on the button for 6 seconds and in the page's status line. The judging starts from
`src/control/dockPress.ts`, which the Live dock uses, with one difference: that dock offers nothing while a press is
unanswered, for up to 30 seconds. Here **a stop is never blocked**: while a Take is sending or not confirmed the button
offers Out, and only a second Take is held back. Today's pins let Out through in the same way.

| What the button points at | Off | On air | While sending |
|---|---|---|---|
| Graphic | Take | Out | Out |
| Clip, picture, sound, OBS scene | Take (`trigger-cue`) | Out, where it has one (`stepOff`) | Out; Take held back |
| Message to a device (lights) | Send | does not apply | held back |
| Folder, All together or Play through | its own Take | its own Out | Out, which also stops what has not started |
| Folder, One by one | cannot be a button: each press would mean something else. Its cues can, and the add list says so | | |

`verbs.press` answers for graphics only, so phase 1 adds the same sending, refused and not-confirmed answers for the other
rows, by wrapping the commands that exist.

*Just after a change.* A button that has just turned from Take to Out, or back, is drawn so and does nothing for a short time,
counted from when this page draws the change:

- after one's own Take, 0.4 s, today's guard against a double click (`takeBounce.ts`), for the keyboard too;
- after a change from elsewhere (another person, a timed end, a clip that ended, a reconnect), 0.7 s, and a press then says "Changed by
  someone else just now. Press again." The same holds for the cue that another cue of its graphic replaced.
- All out and the page's own Out are never delayed.

*What is left:* another computer's change that has not reached this page. For graphics of a published show the server refuses a press
made on an older state (`src/control/seqSend.ts`). Clips and unpublished shows have no such check, today or here.

Pressing a button does not select its cue, move the rundown's place or leave the keyboard on the button, so Space never presses a
button a second time.

**D7. No second set of rules for air.** Pages add no command, timer, table or server function. Buttons call the
page's own verbs. What each button shows is decided in one module without a screen, tested in Node.

**D8. Where pages are kept.** A new optional field on the production, `Show.dashboardPages`, a list of
`{ id, name, groups: [{ id, name, size, color, buttons: [{ id, kind, target, color, size? }] }] }`. It is not put in the control
profile, where the prototype had it, for two reasons that were checked:

- A browser tab from before this feature rewrites the profile without what it does not know
  (`serializeShowProfile`), so one pin from an old tab would delete every page. A top-level field that it does
  not know is left as it is (`readShape`, `mergeTeamShow`).
- `mergeTeamShow` merges a list of items with ids item by item already. Tried on `main`: two people who add a page
  each keep both, and edits to two pages both stand. Two edits to **one** page keep the first saved and name the loss. Phase 1
  adds a merge by group and button, so two people can arrange one page.

It never travels to the output, so changing a page must not ask for Publish. That needs a line of its own: the check compares every
top-level field that is not named in `NOT_PUBLISHED` (`src/model/publishedRecord.ts`). A tab from before the feature
will still say "Unpublished changes" after a page edit until it is reloaded; publishing there does no harm.
A button whose cue is deleted stays, grey, and says so; it is never pointed at another cue.

**D9. Arrange.** One button turns it on and off. While it is on, buttons on the board send nothing, the board has a
coloured edge and says "Arranging", a press meant for air is answered with "Arranging: nothing was sent", and TAKE, Out, All out and the monitors work as always.
The column at the right changes with what is selected:

- nothing selected: the rundown's cues and folders, with a find box. A press adds one to the chosen group, and it can
  be dragged to a place. What is already on this page has a mark.
- a button: colour, size, move to another page, remove, and *Edit cue* for its text.
- a group: name, size, colour of its border, move to another page, remove.
- the page's name: rename, move left or right, delete.

Dragging moves buttons within and between groups, and groups on the page. Everything dragging does can also be
done with buttons and the keyboard. Undo and Redo stand beside Done and cover this Arrange, deletes included.
Undo takes back one's own step only: if another person has changed the same thing since, it leaves theirs and says so.
Deleting a page or group removes buttons only, never a cue, and says so.

**D10. The first page is not empty.** With no pages, the dashboard offers *Fill from the rundown* (a group for each
folder, then graphics, clips, sound and devices) and *Start empty*. Filling is one step to undo.
If another person has added pages meanwhile, Fill does nothing and shows theirs.

**D11. The rundown stays.** Its column can be folded away for a wider board, per computer, as in the trial. A press on
a cue there works as today. *Edit cue* opens at the right, where the owner liked it.

**D12. Shared and personal.** Pages belong to the production, so the team and a second computer have them. Which view
and which page is open, and the folded rundown, belong to each computer.

## Phases

Each phase lands by itself, is useful by itself and starts when the one before holds on `main`. All that change
what is pressed on air are high risk: rules first, a second opinion on the code, failure cases tested before landing.

### Phase 1: pages of buttons

D1 to D12 for cues and folders, behind an address nobody is linked to (as `?livecard` is), so nobody meets it by
accident. **Useful alone:** a whole show can be run from pages. Three pull requests, each useful to the next:

1. The record, its merge, the publish check and the press rules, with nothing to see.
2. The board: the switch, the page strip, *Fill from the rundown*, states and presses. A show can be run from the filled pages.
3. Arrange: adding, moving, groups, sizes, colours and Undo. Before it is built, AC-5 is tried on the clickable page,
   because the column at the right has four uses and that is where people may get lost.

Left out until somebody misses them: a fixed width for a group and duplicating a page. The two-computer rules (D6) are in
from the start.

*Then the owner tries it on a real show. Showing it to everybody is a separate yes.*

### Phase 2: live buttons and lists on a page

A page can hold a graphic's live card (score, clock) and a list to choose from (the districts), with *Update all*. The
card is the component of the live-buttons work (`LiveCard`, #4685), not a copy, so this phase waits until that card is
approved for everybody. The list is the prototype's: a choice stages, only *Update all* changes the air.
**Useful alone:** sports and elections run from pages.

### Phase 3: everybody, and the other ways in

After the owner's yes: the switch is visible to all, with a note on What's New and a guide. An agent can hand over pages
by name (`src/model/productionHandover.ts`, `noacg pack`), and packs carry them. A saved page can be copied to another production by
matching names, saying what did not match. **Useful alone:** a new user finds it and a show arrives with its pages.

### Phase 4: one job on a phone, and a real board

The phone page (#4819, its own plan) can show one chosen page instead of the pins, with its own lock, hold and ten-second rules
unchanged. The Companion module offers "button n of page p" by name, so a page can be laid on a Stream Deck without
building it twice. Buttons there show the same states. **Useful alone:** a third person adds scores; a small
studio uses a real board. Waits for the phone page to be tried on real phones.

### Phase 5: macros, a trial first

First a trial with people and no new code. The task: "Bring in these three graphics two seconds apart, and take them off together."
It is given on two things: today's All together folder with its Delay boxes, which can already do it, and a clickable *New macro* (press
the buttons in order, set the delay between them, OK). The owner and at least two people who have not seen either try both.
**Built only if** everyone does it without help in two minutes or less. If today's folder passes, only its name and place are improved.
If not, *New macro* is built as an easy way to make that same folder, **not a second engine**. If neither passes, macros are changed and
tried again, or dropped. That bar is there because the earlier version was used by nobody.

The build then closes only the gaps the trial shows. Its own spec must answer: delays for clips; where the waiting runs, so that a closed or sleeping page neither
stops half way nor sends late (the server's record for timed cues, `src/control/cueArmWire.ts`, is the first candidate; page timers alone are
not enough; a CasparCG template is possible but serves only CasparCG); that Out and All out cancel what has not started; that
a second press does not start it twice; what happens when a graphic in it is refused; what a second computer sees.

### Phase 6: the way open for custom playout

No feature. A short written contract for people and agents who build a page of their own (a map with parts to press): cue and
folder ids are stable; cues are pressed through the ways that exist (a paired panel's `take-cue` and `trigger-cue`,
`noacg operate`); a folder can be selected that way but not pressed by its id today, and the contract says so; all of it with their permission, limits and record; states can be read back. One example is made
with it for a made-up show, to prove the contract is enough. If something is missing, that is a finding for the owner, not something added on
the way.

## Acceptance

### AC-1: A show runs from pages and nothing goes on air by itself

Phase 1. The 30-minute rehearsal of the prototype runs from pages, PROGRAM read at each step. Turning pages, arranging and
opening the view send no command. Layer: a journey in the existing e2e/dashboard-operator-walk.spec.ts; Node tests for
which action a button offers.

### AC-2: Two people never undo each other by accident

Phase 1. On a published show: the same cue taken by both at once airs once; a press within 0.7 s after another person's
Take sends no Out; different cues of one graphic end with one on air and both pages in agreement; the refused person
reads why on the button and in the status line for 6 seconds; Out works while a Take is unanswered. One
page as rundown, one as dashboard. Layer: Node tests on press rules; one configured spec.
A clip pressed by two people is tried too, and what is left of the race is written down.

### AC-3: Live is seen at once, on the button and in the rundown

Phase 1. Each row of the D5 table on both surfaces, in a published, an unpublished and a practice show. No choice of
colour gives a button that can be taken for live. Layer: Node test of the states; pictures looked at in review.

### AC-4: Pages survive other people, old tabs and moves

Phase 1. Two people add a page each and change one page together: nothing is lost without a word. A tab from before the
feature pins a cue, saves and syncs: all pages remain. A duplicated production keeps its pages. A page edit does not say "Unpublished changes". Two people
who press Fill at once get one set of pages. Layer: Node tests on the merge and the publish check, with the old build's own code for the old tab.

### AC-5: Someone who has not seen it builds a page

Phase 1, by the owner or a tester: from an empty dashboard to two pages with three named groups, one colour and one large
button, in five minutes, without help and without asking how to get back. It can also be done with the keyboard alone.

### AC-6: It fits and stays quick

Phase 1. At 1366x768 with the rundown folded, at least 30 Normal buttons show with TAKE, Out, All out and both monitors in view; at
1920x1080, 50. At 1000 px wide nothing essential is covered. With 99 pages of 40 buttons, turning a page and showing a press take under 100 ms on
a processor slowed four times. A button never moves when something goes on air.

### AC-7: Choosing stages, updating airs

Phase 2. A choice changes no picture on air; *Update all* changes every one that is up; a card's Goal plays once. As in
the prototype's AC-3, on the then current card.

### AC-8: An agent's pages and hand-made pages are the same record

Phase 3. A name that matches nothing, or two things, is refused before anything is written.
Exporting a production as a pack and importing it keeps its pages (packs carry named fields only, so they lose them until then).

### AC-9: A phone and a board show the same page

Phase 4. The page's buttons and states agree on all three. The phone keeps every rule of its own plan.

### AC-10: Making a macro is easy, or it is not built

Phase 5. The trial's bar above, with times and what people got wrong written down.

### AC-11: A custom surface needs nothing new

Phase 6. The example takes and clears cues of a published show with only what is written in the contract.

Environments: AC-1, 3, 4, 6, 7 and 8 on a cloud machine; AC-2 on the local server stack in the cloud; AC-5 and AC-10 people; AC-9 real phones
and a real or emulated Companion; AC-11 a cloud machine.

## Failure cases tested before phase 1 lands

1. A double click, or a click just after another person's press, takes something off.
2. Space or Enter presses a button again after a click.
3. A press in Arrange goes on air, or a drag ends as a press.
4. A button takes another cue after its cue was deleted, moved or renamed.
5. The page is changed by another person while a finger is on a button: the press must reach what was under the finger, or nothing.
6. A page turn just before a press reaches the button of the page before.
7. A red or red-like own colour.
8. A second person deletes the page that is open here, during a show: this computer goes to the nearest page and says so.
9. An old tab saves and removes pages.
10. The connection is lost: buttons never claim "off air" when it is not known.
11. A wrong name is on air and its Take was never answered: Out must work at once.
12. Two people press Fill at once, or one undoes after the other changed the page.
13. Arrange is left on and somebody presses a button expecting air.
14. One folder member of three is up, or fails: the button and the row say the same.

## Risks

- **Two ways to run a show to keep working.** Every later change to playout touches both. D7 and the shared state words keep
  it small. If phase 1 needs its own copy of a playout rule, stop and rethink.
- **The production page is large and busy** (ProductionPage.tsx has 7889 lines, changed daily). The board is its own files,
  and the page passes it ready-made facts, as it does for the Live dock.
- **Arrange grows into a layout editor.** No free placement, only three sizes, no pictures on buttons in this plan.
- **The trial measured 10 to 24% less time than the rundown page, below the 25% the parent plan asked for.** The owner chose
  to build after trying it. The plan claims fewer steps to find a cue, not more.
- **Small screens.** About 30 buttons fit on a laptop. More pages, not smaller text, is the answer.
- **Size.** 99 full pages are roughly half a megabyte (an estimate) and are saved with the production. AC-6 is measured with them, and
  a limit is set only if that fails.
- **Not tried:** a touch screen, real CasparCG and OBS under a dashboard, a hosted server with two buildings between people.

## A show on air when it deploys

Phase 1 adds an optional field and a view behind an address. The ordinary page, outputs, exports and published shows send
and draw what they did. No migration in phases 1 to 3.

## Decided by the owner (28 December 2026)

1. The group sets the size, and any button may have its own (D3).
2. Phase 1 is tried first behind an address on the owner's own shows.
3. Copying pages to another show comes in phase 3.

## Phase notes

(Each phase's pull request adds here.)
