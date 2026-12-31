# Dashboard pages

Status: agreed by the owner on 28 December 2026, after three second opinions, one of them from outside. Phase 1 is live. The owner tried it and on
31 December 2026 said it may be offered: phase 3's opt-in is built, and the rest of phase 3 is not. Parent: [show control](../show-control-surfaces/spec.md). It
replaces the design of a prototype, which is not in this repository's main branch and whose measurements and trial it
builds on. Outcome served: production, rundown and playout (docs/GOALS.md, outcome 5).

Facts about today's product were read on `main` at `5cbe8d18`, and those behind the second opinions' findings again at `6dfb7eb9` (28 December 2026). The prototype is on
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
50 in 5 seconds for a show. The phone page (#4819) landed on 28 December, with nothing linking to it. It shows pinned things only.

**Four faults of today's commands that a board would make easier to meet** (found by the second opinions, confirmed in the code). The
first three are repaired in a task of their own; this plan waits for them and never works around them:

1. An All together folder's waiting cues live in the page that took it (`runs` in `src/control/folderPlayout.ts`, `runTogether` in
   `src/control/serverPlayout.ts`). Out or All out on another computer does not stop them, so a graphic can come on after Out.
2. Out names a graphic, not the cue that was meant (`press` and `clearOne` in `src/control/graphicVerbs.ts`). If another person's cue
   holds that graphic by then and this page has seen it, theirs goes off.
3. Out of a clip that this page does not know to be on is sent to the layer (`runServerVerb` in `serverPlayout.ts`, `STOP` in
   `cli/src/playout/adapters/casparcgLogic.ts`), where another clip may be by then. The page alone cannot repair it: the Bridge has to
   compare the playback and its cue before it stops (it can for OGraf and vMix, not for CasparCG), so it needs a Bridge release.
4. The click just after another person's Take, in the table above.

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
**Opt-in** (the owner, 30 December 2026): once it opens to everybody, a production has no dashboard until somebody adds one from the *Setup* menu. Only then does
the switch appear, and the rundown stays the first view.

**D2. The page strip** stands above the buttons and never moves: `‹`, the page's name with "2 of 5", `›`, `+`.
Pressing the name always lists all pages, to jump to one; in Arrange each page in that list also has rename, earlier, later and delete. Page Up and Page Down turn the page unless text is being
typed or a cue of the show has that key as its own shortcut (`src/model/cueShortcuts.ts` allows both): the cue's key wins, so no key ever
does two things. The arrows stop at the first and last page. A page name has a red dot while something on that page is on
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

**D5. Red means on air and nothing else.** `pinState` (`src/control/pinChips.ts`)
decides the state and colour of cues and folders. While a folder is up its words are those of `folderAirWords` (`src/control/folderAir.ts`), as its row has them. Today a pin says "On air" where the
folder's row says "1 OF 2 ON AIR", so the pin takes the folder's words too. `pinState` hears of a Take on its way for graphics only; clips and
device cues get the same sending, not confirmed and refused, or they would read "Off air" while a file opens. Then a button, a pin and a row never disagree:

| State | Button | Rundown row, as today |
|---|---|---|
| On air | bright red fill, white edge, "ON AIR" | solid red |
| Up, not live (not published, or its scene is not on program) | dark, red dashes, "NOT LIVE" (grey dashes for the scene) | the same dashes |
| Last heard on air, or not confirmed | dark, red edge, "ON AIR?" | as the row says |
| Part of a folder on air | bright red, "2 OF 3 ON AIR" | as the folder row's own words |
| Light, or a folder with nothing up, that still owes a device its Out message | dark, "OUT OWED", offers Out | as today |
| Folder whose last Take put nothing up | dark, "NOT TAKEN" | as today |
| Sending, no reply | dark, with the word; offers Out as soon as the cue may be up | as today |
| Unknown, checking (a clip on a computer without Bridge) | dark, with the word, never drawn as off | as today |
| Practice run | blue in place of red | blue |

The own colour gives way to these. The state always has a word, for people who do not tell red from green.
What a press does is never read from the colour or the word: it comes from the same facts (cue, folder, connection, commands still out) one step
earlier, because "Unknown" and "Checking" are kinds of off in `pinState`.

**D6. One press does what the button said, to what it said it to, or nothing.**

*What a press holds.* When the finger or key goes down, the button notes two things: the cue and the action (Take or Out). When it is released, both must still be true, else nothing is sent and the
button says why, for 6 seconds, and the page's status line too. A change away and back again, seen by this page in between, counts as a change. `src/control/dockPress.ts` does the judging for
the Live dock and is extended, not copied.

*Out belongs to a cue.* It takes off this cue, or cancels this cue's own Take that has not been answered. If another cue is known to hold the graphic
by then, nothing is sent and the button says so. A press is reported as done only when its own cue went off, never merely because the graphic changed.
A second Take of the same cue counts as the same thing: no id tells two Takes apart after a reload, and the operator meant that cue. This is the rule of
the repair of fault 2 (#4864).

*Unknown never means no Out.* Where the page does not know which cue holds the graphic, the Out goes.

*Take plays this cue only.* A button uses the direct Take that pins and shortcuts use (`trigger-cue`, `directCue` in
`src/model/cueShortcuts.ts`): a timed end still takes the cue off, but it never starts the next cue of the rundown. The row's own Take
(`verbs.press`) would.

| What the button points at | Off | On air | While sending |
|---|---|---|---|
| Graphic | direct Take | Out of this cue | Out cancels that Take; a second Take is held back |
| Anything on a playout server (CasparCG clip, sound, picture or template, vMix, an OBS source, an OGraf server's graphic; one line for each system in [the clip rules](clip-rules.md)) | direct Take | Out names the playback and the cue, and the Bridge refuses only when something else is known to be there (#4863). A clip that a Play through folder is running is one playback with the folder: its Out takes the folder off, and the button says so. With an older Bridge, Out works as the rundown's own does today | Out cancels this one Take. Not sent yet: it is never sent (`mayLeave` in `src/control/serverTakesOut.ts`). Sent: the stop names this cue. All out's cut clears the layer whatever is on it, so it is not reused. A second Take is held back |
| OBS scene | Take | no Out exists, so the button never offers one | held back |
| Message to a device (lights) | Send | Out, if it has an Out message of its own that is still owed; else only Send | held back |
| Anything not in this table | cannot be a button; Fill counts it and says so | | |
| Folder, Play through | its own Take | its own Out | Out, which also stops what has not started |
| Folder, All together | its own Take, delays included ([the folder rules](folder-rules.md)) | its own Out, which stops what waits, pressed anywhere (#4862) | the same |
| Folder, One by one | cannot be a button: each press would mean something else. Its cues can, and the add list says so | | |

*Just after a change* a button that turned from Take to Out, or back, is drawn so and does nothing for a short time, counted from when this
page draws it. The wait is kept per button's cue, not only for the last one pressed as today (`takeBounce.ts`), and it holds after a page turn:

- 0.4 s after one's own Take **and after one's own Out**, so a double click never takes something off or puts it back on;
- 0.7 s after a change from elsewhere (another person, a timed end, a clip that ended, a reconnect, a tab that slept), and a press then says "Changed by
  someone else just now. Press again." The same holds for the cue that another cue of its graphic replaced;
- after it, Out works even while the Take is unanswered. TAKE's own Out and All out beside the monitors are never delayed.

*Keys.* A click leaves no focus on the button, so Space does exactly what it does in the rundown, to what is selected there. Its
name stands on PREVIEW also when the rundown is folded away. A button pressed by keyboard (Tab, then Enter or Space) follows the same rules, and a held key counts once.

*What is left:* another computer's change that has not reached this page. For graphics of a published show the server refuses a press
made on an older state (`src/control/seqSend.ts`). Unpublished shows, and clips with a Bridge from before the repair of fault 3, have no such check.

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
  adds a merge by group and button, so two people can arrange one page. After a merge each button and each group stands once
  across all pages. One person's move and the other's new colour both stand; if both moved it, or both changed the same thing, the saved side's stands and the loss is named.
  A button or group that neither person removed is never lost: if the page or group it was moved to is gone, it returns to its saved place.
- The first page always gets the same id, whoever makes it. So if two people press Fill at once, the first saved page stands and the
  other person is told. Tried on `main`: with random ids both sets were kept. A page that neither side had before is never merged group by group; the saved one
  stands whole. The name of a loss reads "dashboard pages" (`FIELD_LABEL` in `src/model/teamShowMerge.ts`).

It never travels to the output, so changing a page must not ask for Publish. That needs a line of its own: the check compares every
top-level field that is not named in `NOT_PUBLISHED` (`src/model/publishedRecord.ts`). Two cases remain, both only words on
the page and both ended by the next publish: a show with pages that a tab older than this feature published, or that such a tab looks at after a newer one published it (reload old tabs before a trial), and a show published before the check had a
fingerprint, where any edit counts by its time. The older publish and the time each have a test.
A button whose cue is deleted stays, grey, and says so; it is never pointed at another cue.

**D9. Arrange.** One button turns it on and off. While it is on, buttons on the board send nothing, the board has a
coloured edge and says "Arranging", a press meant for air is answered with "Arranging: nothing was sent", and TAKE, Out, All out and the monitors work as always.
Done, and *Back to cues* when something is selected, keep one fixed place at the top of the column. The column at the right changes with what is selected:

- nothing selected: "Add to People" (the group last used, one press to choose another) above the rundown's cues and folders, with a find box. A press adds one there. A page
  is never without a group: an empty one starts with one that has no name, and *Add group* stands after the last. What is already on this page has a mark.
- a button: colour, size, move to another page, remove, and *Edit cue* for its text.
- a group: name, size, colour of its border, move to another page, remove.

Everything is done with buttons, by mouse, touch or keyboard: earlier, later, move to a group or page. Dragging does the same things and comes last in phase 1. Undo and Redo stand beside Done and cover this Arrange, deletes included. It has a history of its own, one entry per change (the rundown's keeps cues, folders and graphics only).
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
accident. **Useful alone:** a whole show can be run from pages. Six small pull requests, in this order:

1. **Saving.** The record, its merge, the publish check. Nothing to see.
2. **Presses and states.** D5 and D6 as one module without a screen, with its failure cases as tests. Its exact rules are in `press-rules.md`. Waits for the repairs of faults 2 and 4.
3. **The board for graphics.** The switch, the page strip, *Fill from the rundown*, and a basic Arrange: add, earlier, later, move, groups, sizes, colours, Undo.
   Fill leaves out what cannot be a button yet and says how many. Before this one is built, AC-5 is tried on the clickable page.
4. **Clips, sound, OBS scenes and lights.** Waits for the repair of fault 3 and the Bridge release that carries it.
5. **Folders.** Those with delays wait for the repair of fault 1.
6. **Dragging.**

The owner can look at it from step 3. It is tried on a real show after step 4, when AC-2's tests for graphics and clips have passed (those for folders belong to step 5), since the owner's own shows
use clips and lights. Left out until somebody misses them: a fixed width for a group and duplicating a page.

*Then the owner tries it on a real show. Showing it to everybody is a separate yes.*

### Phase 2: live buttons and lists on a page

A page can hold a graphic's live card (score, clock) and a list to choose from (the districts), with *Update all*. The
card is the component of the live-buttons work (`LiveCard`, #4685), not a copy, so this phase waits until that card is
approved for everybody. The list is the prototype's: a choice stages, only *Update all* changes the air.
**Useful alone:** sports and elections run from pages.

### Phase 3: everybody, and the other ways in

After the owner's try on a real show, and **opt-in** (agreed with the owner, 30 December 2026):

- The *Setup* menu gets *Add a dashboard*. Nothing else on the production page changes for somebody who never presses it: no switch, no hint, no new row.
- Adding one makes the *Rundown* / *Dashboard* switch appear, in that production, for everybody who works on it. The rundown stays the first view, on every computer, until somebody there switches.
- *Setup* also turns it off: the switch goes and every computer is back on the rundown. The pages stay saved, so turning it on again brings them back.
  Neither press touches what is on air.
- The unlisted address goes away.

A note on What's New and a guide come with it. An agent can hand over pages
by name (`src/model/productionHandover.ts`, `noacg pack`), and packs carry them. A saved page can be copied to another production by
matching names, saying what did not match. **Useful alone:** a new user finds it and a show arrives with its pages.

### Phase 4: one job on a phone, and a real board

The phone page (docs/work-specs/phone-page, #4819) can show one chosen page instead of the pins, with its own lock, hold and ten-second rules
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
stops half way nor sends late (page timers are not enough, and neither is the server's record for timed cues, `src/control/cueArmWire.ts`: it picks one page to send, so a page must be open. A published
macro needs something that runs without a page, with steps for devices done by the Bridge, one shared stop, and a time after which a missed step stays missed; a CasparCG template serves only CasparCG); that Out and All out cancel what has not started; that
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
reads why on the button and in the status line for 6 seconds; Out works while a Take is unanswered. A unanswered, B's cue of the same graphic accepted, A presses Out, with the answers in both
orders: B's stays on. Out or All out by B stops what A's folder has not started, also after A's tab slept or reconnected. One
page as rundown, one as dashboard. Layer: Node tests on press rules; one configured spec.
A clip pressed by two people is tried too, and what is left of the race is written down.

### AC-3: Live is seen at once, on the button and in the rundown

Phase 1. Each row of the D5 table on both surfaces, in a published, an unpublished and a practice show. No choice of
colour gives a button that can be taken for live. Layer: Node test of the states; pictures looked at in review.

### AC-4: Pages survive other people, old tabs and moves

Phase 1. Two people add a page each and change one page together: nothing is lost without a word. A tab from before the
feature pins a cue, saves and syncs: all pages remain. A duplicated production keeps its pages. A page edit does not say "Unpublished changes". Two people
who press Fill at once get one set of pages. Two people move one button to different groups: it is there once. One moves a button to another page while the other colours it: it is there once. One moves a button to a page that the other deletes: it is still there. The two cases in D8 where "Unpublished changes" may still show are tested. Layer: Node tests on the merge and the publish check, with the old build's own code for the old tab.

### AC-5: Someone who has not seen it builds a page

Phase 1, by the owner or a tester: from an empty dashboard to two pages with three named groups, one colour and one large
button, in five minutes, without help and without asking how to get back. It can also be done with the keyboard alone.

### AC-6: It fits and stays quick

Phase 1. At 1366x768 with the rundown folded, at least 30 Normal buttons show with TAKE, Out, All out and both monitors in view; at
1920x1080, 50. At 1000 px wide nothing essential is covered. With 99 pages of 40 buttons, turning a page and showing a press take under 100 ms on
a processor slowed four times, and saving, syncing and Undo do not hold up a press. A button never moves when something goes on air.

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

### AC-12: Nobody meets it who did not ask

Phase 3. A production with no dashboard has the same Playout view, Setup menu aside, as before the phase (pictures compared), at the plain address. *Add a dashboard* makes the
switch appear there and on a second computer, both still on the rundown. Turning it off with a graphic on air sends nothing and brings that computer back to the rundown; the other keeps an open board until it is left there, and
turning it on again shows the same pages.

Environments: AC-1, 3, 4, 6, 7, 8 and 12 on a cloud machine; AC-2 on the local server stack in the cloud; AC-5 and AC-10 people; AC-9 real phones
and a real or emulated Companion; AC-11 a cloud machine.

## Failure cases tested before phase 1 lands

Each is tested in the step that can meet it. Step 1: 9, and the merge behind 12. Step 2: 1, 4, 7, 11, 16, 17, 19, 20, 21, 23, 24, and 10 and 15 for graphics.
Step 3: 2, 3, 5, 6, 8, 12, 13, 22. Step 4: 18, 25, 26, 10 for clips, and 15 for a clip still opening on one computer when another presses All out. Step 5: 14, and
10 and 15 for folders. Step 6: the drag in 3. So 15 is tested for graphics and clips before the real show.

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
15. Something comes on air after another person pressed Out or All out.
16. Out on one's own unanswered Take takes off the cue that somebody else has put there.
17. A press on a timed graphic, or on a clip inside a Play through folder, starts the next cue of the rundown.
18. Out of a clip stops another clip on the same layer.
19. A double click on Out puts the graphic back on air.
20. Two buttons pressed quickly one after the other, then the first again: the wait still holds for the first.
21. The button changes away and back between press and release.
22. Page Down is a cue's own shortcut: the cue is taken and the page stays.
23. A tab that slept, or lost its connection, wakes and a press is made on what it showed before.
24. The page was reloaded while a graphic is on air: Out must still work.
25. The wrong clip was pressed and its file is still opening: Out must stop that one clip, not the show.
26. A light was changed and its Out message is owed: the button must offer the way back.

## Risks

- **Two ways to run a show to keep working.** Every later change to playout touches both. D7 and the shared state words keep
  it small. If phase 1 needs its own copy of a playout rule, stop and rethink.
- **The production page is large and busy** (ProductionPage.tsx has 7889 lines, changed daily). The board is its own files,
  and the page passes it ready-made facts, as it does for the Live dock.
- **Arrange grows into a layout editor.** No free placement, only three sizes, no pictures on buttons in this plan.
- **The trial measured 10 to 24% less time than the rundown page, below the 25% the parent plan asked for.** The owner chose
  to build after trying it. The plan claims fewer steps to find a cue, not more.
- **Small screens.** About 30 buttons fit on a laptop. More pages, not smaller text, is the answer.
- **Size.** 99 pages of 40 buttons are about half a megabyte (measured with a sample) and are saved with the production. AC-6 is measured with them, and
  a limit is set only if that fails.
- **It waits for others.** Steps 2, 4 and 5 of phase 1 need repairs made in another task. If one of them turns out to be large, the steps that do not
  need it go first; a board without clips or delayed folders is still useful for a graphics show.
- **Not tried:** a touch screen, real CasparCG and OBS under a dashboard, a hosted server with two buildings between people.

## A show on air when it deploys

Phase 1 adds an optional field and a view behind an address. The ordinary page, outputs, exports and published shows send
and draw what they did. No migration in phases 1 to 3.

## Decided by the owner (28 December 2026)

1. The group sets the size, and any button may have its own (D3).
2. Phase 1 is tried first behind an address on the owner's own shows.
3. Copying pages to another show comes in phase 3.

## Decided by the owner (31 December 2026)

The dashboard becomes the one screen a show is run from, in five steps after the opt-in. Each is complete and useful alone, and each that touches air gets its rules and a second opinion first.

1. **Quick buttons** ([rules](quick-rules.md)): a graphic's own controls as buttons of a page. Phase 2 without its lists, and as buttons instead of a card.
2. **New button:** a cue is made on the page, for a graphic, a light or another device, a clip or an OBS scene, with the forms that exist. It is a normal cue, in one folder at the end of the rundown that Next, timed ends and
   stepping never reach, because each of its cues says so itself (*Only when pressed*, below). *Ask first* for a button that must not be pressed by mistake. With it, *Shy* cues (below).
3. **The same pages on a phone and a Stream Deck:** phase 4.
4. **Companion** ([rules](companion-rules.md)): buttons of Bitfocus Companion on a page, with their name and, where Companion gives it, their state.
5. **Several things in one press:** phase 5's trial first.

Phase 2's searchable lists with *Update all* come right after step 1: an election has more choices than buttons.

Also decided:

- Figures count while their graphic is off air.
- A page may be slower than 40 ms when it is very full. It never refuses a button, and it gives no warning about speed, by count or by measured time.
- A cue made for a button is seen in the rundown. Nothing is hidden by itself.
- *Shy*, as in After Effects: a mark on any cue, and one switch at the top of the rundown that hides the marked ones and shows them again. Both the mark and the switch are each person's own, so nobody can hide a cue from somebody else. Hiding
  sends nothing. A shy cue shows while it is on air, on its way there or owes an Out. Hiding changes nothing that happens: Next, TAKE's step and timed ends take a hidden cue as they would a shown one, and one that is next is shown.
  Search finds it. A folder whose cues are all hidden stays as its own row. The switch says how many are hidden. The exact rules come with step 2.
- The first full pages for testing are an election night, then ice hockey.

Two outside readings of the plan, the same day, both agreed with corrections. Each was checked in the code; what they changed:

- **A folder is no safety boundary.** Timed ends look past folders (`src/model/cueEnd.ts` `nextGraphicCue`) and remember the next cue when they are armed. So a cue made for a button carries its own mark, *Only when pressed*. Timed ends, also armed ones, Next,
  stepping, a folder's Take, panels and exports pass it by, and it is read again when they act. The version that understands the mark goes out before the first one that sets it.
- **Ask first is the one-second hold** that the phone page has, not a second press, and it belongs to the command: a shortcut, a panel key or another button of the same cue cannot go around it. Out is never held.
- **A press goes only to what the button was when the finger went down:** what it points at, its option and its step.
- **Points do not wait for hours.** One that is not taken within ten seconds is given up and said, so an old point cannot reach the next game.
- **Shy says what it hides,** with "12 hidden · Show" where the cues were. A cue that is live, armed, not confirmed or owes an Out shows always. Whether folding a folder is already enough is looked at first.
- **Companion:** a label that changes by itself is no other button; a page says which computer's Companion it reaches; nobody is asked to turn on Companion's open picture port.

Later candidates, not decided: the last five points with a correction; a page locked for one helper; changing a name from its button; "when this ends, also do that"; the shortcut on its button; holding
published results while new ones come in; a handover view.

## Phase notes

Phase 1, step 1, 28 December 2026. The record, its merge and the publish check; nothing makes a page yet.

- The code is `src/model/dashboardPages.ts`. A page's, group's and button's id must be new and never used twice in one
  production, also when a page or group is copied: a list with one id twice is merged page by page, as any other list.
- Step 3 gives the first page `FIRST_PAGE_ID`, also after every page was deleted.
- Moving a button keeps its id. A removal and an addition with a new id would lose the other person's change of it.
- What a person deleted comes back, and the loss is named, if the other changed it, moved it or put something in it.
- The old tab in the test is a record made by hand. The code of `main` before this step was run once against the same case, and kept the
  pages through a pin, a duplicate and its own merge.
- Dashboard pages do not travel in a production file (a pack names its fields); a duplicate and a conflict copy keep them.

Phase 3, the opt-in, 31 December 2026. `Show.dashboard`, set and cleared from *Setup*; the unlisted address and its tab memory are gone.

- It is no part of `dashboardPages`: turning it off must keep the pages, and no pages must not turn it off.
- Not in this step: pages in packs and handovers, and copying a page to another production (AC-8). A production file loses its pages and this mark, as before.
- A button of a kind that this version does not know is grey, says to reload the page and sends nothing. So a later kind of button never looks like a deleted cue or
  a removed folder in a tab that was open before it.
- The production's card on Home said "Open dashboard" and opens the whole production page. It says "Open production".
