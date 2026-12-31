# New button: a cue made on the page

Step 2 in [the plan](spec.md), after [Only when pressed](pressed-rules.md) has been live for a release. Three parts, each landed alone: the button (N), *Ask first* (A) and *Shy* (S). High risk: N and A decide what a press sends.

## N. New button

**N1. What it offers.** A fourth part of Arrange's list, *New*, after Cues, Quick buttons and Lists. It holds what *+ Add* over the rundown makes, with the same names and the same conditions: a cue of each graphic in the show, OSC, HTTP, MIDI, Companion, an OBS scene change, and a clip or another item of the playout server where one is set up. Nothing new can be made here that the rundown cannot make.

**N2. The cue.** A press makes a normal cue, marked *Only when pressed*, in the folder *Buttons*, and a button of it in the chosen group. Then the cue's own form opens at the right, with its *Send test*. The rundown shows both. Nothing is sent.

**N3. One write.** The cue, the folder and the button are one write of the show. There is never a button without its cue, on this computer or another, and a write that is refused leaves none of them.

**N4. The folder.**
- Its id is always `buttons`, so two people who make their first button at the same moment get one folder. Its name can be changed. It is found by its id, never by its name.
- It stands at the end of the rundown when it is made. A cue added to the rundown's end later goes before it while it still stands last. It can be moved like any folder.
- If it was set to Play through and cannot hold the new cue, the cue goes to the end, in no folder. The mark keeps it out of the order there too.

**N5. Undo** in Arrange takes back the button and the cue, and *Redo* puts both back, with what was typed into the cue meanwhile. The cue stays, and the status line says so, when it is on air, may be on air, is on its way, or owes an Out, or when another button of any page uses it.

**N6. Remove button** removes the button. If its cue is marked and no other button, pin or shortcut uses it, one line stays in the panel: "Its cue is still in the rundown" with *Remove cue*. Nothing is asked in a dialog, and nothing is removed by not answering. A cue that may be on air is not offered for removal.

**N7. The mark in the rundown.** A marked cue has a small sign on its row. The cue's menu has *Only when pressed* with a tick, for any cue. Taking the tick off puts it in the order where it stands.
- Changing it while a timed end is counting towards the cue works at once (P2 of the pressed rules).

**N8. An empty page** offers *Fill from the rundown*, *Quick buttons* (when the show has a graphic with controls) and *New button*.

**N9. Paused editing** (another person has the edit, or the account is paused): *New* is dim with the reason that *+ Add* gives.

## A. Ask first

**A1.** A mark of the cue, set in its form and its menu: `ShowCue.askFirst`. For things like stopping a stream. It is about the Take. **Out is never held.** All out is as today.

**A2. A press is a hold of one second**, the phone page's own (`createHold`). It counts when the second is full, while the finger is still down. A finger that leaves, a page turn, Arrange, a lost focus or a sleeping page ends it, and nothing is sent. The button fills while it is held, and its name begins with "Hold:".
- What the button was when the finger went down must still be so when the second is full, as for every press (R2).

**A3. Every way of taking the cue asks**, since the mark belongs to the cue:

| Way | What it is |
|---|---|
| A page's button, the TAKE button, a pin, the phone page | Hold for a second |
| Space, the cue's own shortcut | Hold the key for a second |
| A Stream Deck or another panel key, a Companion press | Nothing is sent yet. The page asks "Take <cue>?" with *Take*, where it asks about sample names today, and the key shows as refused with "Asks first: answer on the page" |
| Its folder's Take or step | The page asks the same question once, for the folder, and names the cue. A cue that is also *Only when pressed* is not in the Take, so there is nothing to ask |
| A timed end or *Play next* | Goes, since the choice was made when that cue was timed. The editor says "Asks first only when pressed" beside it |
| An agent | Refused with "A person takes this cue" |

**A4.** A downloaded control page has the hold on its TAKE button and on Space.

**A5.** A page left open from before does not know the mark and takes the cue at once, as today. That is why the note of the release says it, and no more: nothing goes by itself because of it.

## S. Shy

**S1.** The mark and the switch are this browser's own, kept beside the folders that it has closed (`spx-gfx-shy:<show>`), never in the show. Nobody else sees anything of them.

**S2.** The cue's menu has *Shy*. While any cue is shy, the rundown's head has one switch: "12 hidden · Show", or "Hide 12". The number is of rows that are hidden now.

**S3. Always shown,** shy or not: a cue that is on air, may be on air, is on its way, owes an Out, or whose timed end is counting; the cue that is next (a timed end's, a clip's *Play next*, a folder's next step); the selected cue; one that *Find* matches; one whose last Take failed.
- A row that was shown for such a reason is hidden again only when nothing of it holds, and not while a finger or the mouse is down on the rundown, so no row moves under a press.

**S4. Hiding changes nothing that happens.** Next, a folder's Take, timed ends, shortcuts and panels take a hidden cue as a shown one. Arrows walk the rows that are drawn. A panel's list of rows is as today, with all of them.

**S5.** A folder whose cues are all hidden stays as its own row and says how many. Dragging, Copy and Remove of that row are of the whole folder, as for a closed one. A range from one row to another does not take hidden cues between them, since nobody saw them: it says "2 hidden cues were left out".

**S6.** Is folding enough? A closed folder hides cues that belong together. Shy hides single ones, wherever they stand, and brings them back when they matter, which a closed folder does not. Both stay.

## Failure cases, each with a test

1. Two people make their first button at once: one folder, two cues, two buttons.
2. The write is refused: no cue, no folder, no button.
3. *Undo* after the form was filled in, *Redo* after that; *Undo* while the cue is on air; *Undo* when a second button uses the cue.
4. The folder was renamed, moved, set to All together, set to Play through, removed.
5. *Add* in the rundown after the folder was made: before it.
6. The last cue of the order ends with *Next cue*, and the folder comes after it: nothing is taken.
7. *Remove button* of a cue with a second button, with a pin, on air.
8. A hold of 0.9 seconds, a hold while the button is pointed elsewhere, while the cue goes on air on another computer, while the page turns, while the computer sleeps.
9. A held shortcut that repeats: one Take. Space held on a cue without the mark: as today.
10. A panel key on a cue that asks: nothing sent, one question; answered on another cue: nothing.
11. Out of a cue that asks: at once, from everywhere.
12. A shy cue goes on air, fails, is next, is found: it shows. Its row does not move under a finger.
13. Another person opens the same show: no cue is hidden for them.
14. Storage is refused, or holds a later version's record: nothing is hidden, nothing is written over.
