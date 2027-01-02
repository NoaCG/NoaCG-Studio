# Step 3: the board, its pages and Arrange

The rules of the third step of [the plan](spec.md). The presses keep [their own rules](press-rules.md); R9 there is connected here.

## B1. Who meets it

Whoever adds it: *Setup*, *Add a dashboard* (`Show.dashboard`). Until then nothing else on the page names it, and nothing else changes. It counts for everybody who works on the production: a teammate's open page has it within about 15 seconds, the same account's other computer when somebody comes back to its window.
Every computer stays on the rundown until somebody there presses *Dashboard*. *Turn off the dashboard* takes the switch away on every computer, keeps the pages and sends nothing.
A computer with the board open keeps it until somebody there leaves or reloads it, and says why: no button goes from under a hand. Every other one is on the rundown, also for the next time it is added; one that was shut meanwhile opens where it was. Neither press asks for Publish, except in a tab still open on the version before, which shows *Publish changes* for it until it is reloaded. The item is not offered while editing is paused or in a practice.
What clips, OGraf servers
and devices change for everybody stands at the end of [their rules](clip-rules.md). For graphics it is when a Take that got no answer counts as over: also when an Out, an All out, this page's Take of another graphic in its place or another screen's cue landed
since, instead of the 30 seconds alone. It lasts longer in one case: the cue is marked on air while this page's Out of it has no answer yet. Read by it: Play on a live card
and on the phone page with their waiting line, a pin's "No reply", the question before a delete, the warning while a cue on its way to air is edited, and Undo and Redo while one is.

The first-time tour's card never lies over a button of the board, as it never lies over TAKE: its second press would land on the button.

## B2. What stays where it is

The monitors, TAKE, Out, All out, the status line and every key work as they do beside the rundown. The board stands where the cue editor stands. The editor, the pins and the
live cards stay mounted and are not shown; *Edit cue* opens them over the rundown's column. The rundown's column can be folded away. Opening the view, turning a page and
arranging send nothing. No graphic on air is loaded again by any of them. While the rundown is folded away or covered, Delete, Cut, Copy, Paste and New folder do nothing:
they would change cues nobody sees.

## B3. The page that is open

- It belongs to this computer, with the view and the fold, by production. It is the board's own state: turning a page draws the board alone.
- Up to 900 px wide, where the production page is one column, there is no board and no switch.
- Page Up and Page Down turn the page, not while text is typed, a dialog or a menu is open, or a cue of the show has that key.
- A press is over when the page turns: a finger that is down then sends nothing.
- It is kept from the moment it is drawn, turned or not: a page that is moved on another screen turns none here.
- When somebody else deletes the open page, the nearest one shows and the status line says so.

## B4. A button and its press

- What it shows and offers is `buttonState` on the facts of this drawing; what a press does is `createButtonPresses` on the facts of that moment.
- The drawn time is taken after the page has drawn (a layout effect). It covers every button of every page, so the wait of a cue holds when the page turns.
- One finger, one press: `pointerId`, or the key's name. The end of it is heard on the window, and what it ended on is asked of the place under it. A lost press (the window
  loses the focus, the tab is hidden, the pointer is cancelled) sends nothing.
- A click that no finger, mouse or key made is a press of a screen reader or a program, and each counts. The click that the browser makes after a press that was heard is part of that press, however late a busy page hears it (`src/components/home/ownClick.ts`): told by what made the click, and where the browser does not say, by half a second in which the page was free.
- After a press by mouse or touch the button has no focus, so Space is TAKE's. On a button reached by Tab, Space presses it as Enter does, and in Arrange chooses it. A held key counts once.
- After sleep or a hidden tab the page says "not known" until it has read the log again. A read that was asked before the page woke up does not count.
- The same after a lost connection: when it is back, the page says "not known" until a read asked since then has reached the end of the log. An open dashboard, the phone page and the Live dock ask for it at once, other pages within 5 seconds. On a server without the numbered log it can take until the next regular read that succeeds, normally within 30 seconds.

## B5. Arrange

- What dragging does has [its own rules](drag-rules.md).
- While it is on, a press on the board chooses the button to change, sends nothing and says "Arranging: nothing was sent."
- Each edit is made on the newest saved pages, not on those of the drawing. One that no longer fits (its page, group or button is gone) changes nothing and says so.
- Undo and Redo go back over this Arrange only. A step is taken back by the merge that two people's edits take (`mergeDashboardPages`): what somebody else changed since stays theirs, and that is said.
- It ends with *Done* or by leaving the view, and in no other way. A cue's text opened from it stands over the column while Arrange stays on; the next press on the board
  chooses again. Editing that pauses (signed out) leaves it on: each edit then says why it was not made, and the board does not start to send.
- Ctrl+Z and Delete never reach the rundown while Arrange is on.
- Filling is one step to undo.
- A page always has a group. Removing a page or a group removes buttons, never a cue.
- A name being typed is saved also when the board goes away under it: the browser's Back, a narrower window, a closed tab.
- Every button, group and page keeps its id wherever it moves. No id is used twice.

## B6. Fill from the rundown

- Offered while no page has a button. A group for each folder with its cues, in the rundown's order, then the other cues.
- Only a cue that this version cannot read is left out, and the status line says how many. A folder that plays as one gets a button of its own, first in its group ([folder rules](folder-rules.md) F7).
- If somebody else has put a button on a page meanwhile, it changes nothing and theirs shows. Two at the same moment make one page, `first`: the merge keeps the saved one, and adds only buttons of what it has none for ([New button](new-button-rules.md) N3), which of two *Fills* is nothing.

## Failure cases of this step

| Case of the plan | How it is met | Test |
|---|---|---|
| 2 Space or Enter presses again after a click | B4, no focus left | browser |
| 3 a press in Arrange goes on air | B5 | browser |
| 5 the page changes under a finger | the button's id and the drawn offer at the down | Node and browser |
| 6 a page turn just before a press | B3 | browser |
| 8 somebody deletes the open page | B3 | Node and browser |
| 12 two people Fill, or Undo after the other's change | B5, B6 | Node |
| 13 Arrange left on | B5 | browser |
| 22 Page Down is a cue's own key | B3 | browser |
