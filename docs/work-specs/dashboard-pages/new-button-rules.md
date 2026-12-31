# New button: a cue made on the page

Step 2 in [the plan](spec.md), after [Only when pressed](pressed-rules.md) has been live for a release. Three parts, each landed alone: the button (N), *Ask first* (A) and *Shy* (S). High risk: N and A decide what a press sends.

## N. New button

**N1. What it offers.** A fourth part of Arrange's list, *New*, after Cues, Quick buttons and Lists. It holds these entries of *+ Add* over the rundown, with the same names and the same conditions: each graphic of the show by its name (the rundown's own entry needs a selected graphic), OSC, HTTP, MIDI, Companion, an OBS scene change, and a clip or another item of the playout server where one is set up. Not the spreadsheet, the ready-made cues or *Refresh*, which are no single cue. Nothing new can be made here that the rundown cannot make. A picker that adds several items makes one cue and one button for each, in the order they were picked, as one write and one step to undo.

**N2. The cue.** A press makes a normal cue, marked *Only when pressed*, in the folder *Buttons*, and a button of it in the chosen group. Then the cue's own form opens at the right, with its *Send test* when it is a device's. The rundown shows both. Nothing is sent.

**N3. One write.** The cue, the folder and the button are one write of the show. On this computer there is never a button without its cue, and a write that is refused leaves none of them.
- When two people make the very first page at the same moment, both cues stay and so do the buttons of both: of the page saved second, the buttons whose target has no button on the page saved first are added, in their groups. Empty groups are not. Two *Fills* at once still give one set. Today the merge drops all of them.
- A button whose cue somebody else removed meanwhile says so, as today.

**N4. The folder.**
- Its id is always `buttons`, so two people who make their first button at the same moment get one folder. Its name can be changed. It is found by its id, never by its name.
- It stands at the end of the rundown when it is made. A cue added to the rundown's end later goes before it while it still stands last (`appendCue`, the one place that knows it). It is only tidiness: the mark is what keeps these cues out of the order, so a tab from before that adds after it does no harm. It can be moved like any folder.
- If it was set to Play through and cannot hold the new cue, the cue stands outside it, in no folder. The mark keeps it out of the order there too. The status line says so. A cue that *Redo* brings back is asked the same.
- Known and harmless: a show imported from a file can get a second folder named Buttons, since a pack gives new ids. When one person removes the folder while another adds to it, the new cue stands loose and keeps its mark.

**N5. Undo** in Arrange takes back the button and the cue, and *Redo* puts both back, with what was typed into the cue meanwhile. The cue stays, and the status line says so, when it is on air, may be on air, is on its way, or owes an Out, when another button (a list's too), a pin or a shortcut uses it, or when it is the last cue of a graphic or item that was in the show before the button was made: removing that would remove the graphic itself and its quick buttons. An item made with the button goes and comes back with it. While a layer of the show plays something that nobody can name, which is how a clip looks after NoaCG Bridge started again, a clip's cue may be on air. An *Undo* or *Redo* that fails changes nothing and can be pressed again.
- Making a button is a step of Arrange's own Undo only. The rundown's earlier steps end there, with no note that somebody changed the rundown.

**N6. Remove button** removes the button. If its cue is marked and no other button, pin or shortcut uses it, one line stays in the panel: "Its cue is still in the rundown" with *Remove cue*. Nothing is asked in a dialog, and nothing is removed by not answering. *Remove cue* is the rundown's own Remove, with its question when something may be on air. When it is the last cue of its graphic, the line names what goes with it: "Also removes Scorebug and its 6 buttons".

**N7. The mark in the rundown.** A marked cue has a small sign on its row. The cue's menu has *Only when pressed* with a tick, for any cue. Taking the tick off puts it in the order where it stands. In a folder that plays through it then joins the run, so a clip of another player or server is refused with the reason, as when it is dropped there.
- Changing it while a timed end is counting towards the cue works at once (P2 of the pressed rules).

**N8. An empty page** offers *Fill from the rundown*, *Quick buttons* (when the show has a graphic with controls) and *New button*.

**N9. Paused editing** (another person has the edit, or the account is paused): *New* is dim with the reason that *+ Add* gives.

## A. Ask first

**A1.** A mark of the cue, set in its form and its menu: `ShowCue.askFirst`. For things like stopping a stream. It is about the Take. **Out is never held.** All out is as today.

**A2. A press is a hold of one second**, the phone page's own (`createHold`). It counts when the second is full, while the finger is still down. A finger that leaves, a page turn, Arrange, a lost focus or a sleeping page ends it, and nothing is sent. The button fills while it is held, and its name begins with "Hold:".
- A press that ends early says "Hold for one second to take <cue>", with *Take* beside it. A click with no finger or key down (a screen reader, a Stream Deck that types) gets the same line, so nobody is left without a way.
- The release after a full hold does nothing. If a sample name has to be asked about, it is asked when the second is full, and *Take anyway* needs no second hold.
- What the button was when the finger went down must still be so when the second is full, as for every press (R2). That is the cue as the operator sees it, typing not saved yet included, whether it is up, and the clip or address it names. Its name and note are not sent, so they are not in it. What follows live data on every Take (a connected value, a vote's count, the graphic's design) is not in it either. Saving what was typed is no change. When something else did change, nothing is sent and the page says so.
- An All out, from wherever it was pressed, ends a hold and a question.

**A3. Every Take and Re-take that a person starts passes one gate before it is sent**, since the mark belongs to the cue. A direct button or key holds. Whatever takes several cues at once, or comes from a panel, asks once and names the cues that ask. Taking off and going to PREVIEW never hold, also on Space.

| Way | What it is |
|---|---|
| A page's button of the cue, TAKE, Re-take, a pin's Play, the Live dock's and Operate's Take, Program's own re-take, the phone page, a device cue's *Send test* (it sends the real message) | Hold for a second |
| Space, `R`, the cue's own shortcut | Hold the key for a second |
| A Stream Deck or another panel key, a Companion press | Nothing is sent yet. The page asks "Take <cue>?" with *Take*, and the key shows as refused with "Asks first: answer on the page" |
| A folder's Take or step (the bar, its pin, its button on a page) | One question that names every cue that asks. *Take* sends the whole, as pressed. A cue that is also *Only when pressed* is not in it, so there is nothing to ask |
| A scene's *Ready* | Its own confirm, which today names the sample names, names these cues too. A second press of *Ready* answers that confirm, as today, since the list is what it confirms |
| A timed end, *Play next*, or a scene's join when the show is published | Goes, since the choice was made when that was set up. The editor says "Asks first only when pressed" beside it |
| An agent, on a cue or on a folder with one | Refused with "A person takes this cue" |

- Only *Take* in the line or the question answers. The same key, button or panel press again only asks again. The sample-name question takes a second press as a yes; this one does not, since the owner chose a hold and not a second press.
- The panel's relay asks the gate before it answers the panel, with `not-allowed` and the note. Panels know that outcome and show its note already, so no panel module needs an update.
- New for panels: today their Takes are never asked about anything. The answer takes only what was asked about, if nothing about it changed since. The question ends when the cue goes on air, is removed or gets an *Out*.
- One gate means one function that every one of these paths calls, and a test that walks the list.

**A4.** A downloaded control page has the hold on TAKE, Re-take, a pin's Play, Space and `R`, with the same line after a short press.

**A5.** Before part A lets people set the mark, text that waits to be saved in the other boxes (a typed OGraf form, a clip's fade, place and size, a device's message) must count as the operator sees it too. Until then a hold right after typing there can end with "it changed".

Reading comes before setting here too: a landing of its own after part N reads the mark and holds, and part A, a release later, lets people set it. Otherwise a page left open from before would stop a stream on one tap.

## S. Shy

**S1.** The mark and the switch are this browser's own, kept beside the folders that it has closed (`spx-gfx-shy:<show>`: the ids, and whether they are hidden now), never in the show. Nobody else sees anything of them.

**S2.** The cue's menu has *Shy*. While any cue is shy, the rundown's head has one switch: "12 hidden · Show", or "Hide 12". The number is of rows that are hidden now. When every shy cue is shown for a reason of S3, it says "Shy on". The first cue made shy is hidden at once; a later one follows the switch.

**S3. Always shown,** shy or not: a cue that is on air, may be on air, is on its way, owes an Out, or whose timed end is counting; the cue that is next (a timed end's, a clip's *Play next*, a folder's next step); the selected cue; every cue of a selection of several; the cue on PREVIEW; one that *Find* matches; one that a question on the page is about; one whose last Take failed.
- A row that was shown for such a reason is hidden again only when nothing of it holds, and not while a finger or the mouse is down on the rundown, nor for half a second after, so a second tap meets the same row. One that has to be seen comes back at once.

**S4. Hiding changes nothing that happens.** Next, a folder's Take, timed ends, shortcuts and panels take a hidden cue as a shown one. Arrows stop on a hidden cue as on a shown one, and it shows while it is selected: skipping it would make the next Space take another cue. A panel's list of rows is as today, with all of them.

**S5.** A folder whose cues are all hidden stays as its own row. Its row says how many of its cues are hidden. Dragging, Copy and Remove of that row are of the whole folder, as for a closed one. A range from one row to another does not take hidden cues between them, since nobody saw them: it says "2 hidden cues were left out". A row dropped beside hidden rows lands directly after the shown row above it.

**S6.** Is folding enough? A closed folder hides cues that belong together. Shy hides single ones, wherever they stand, and brings them back when they matter, which a closed folder does not. Both stay.

## Failure cases, each with a test

1. Two people make their first button at once, on a show with no page and on one with a page: one folder, two cues, two buttons. Two people press *Fill* at once: one set. One removes a cue while the other adds a button of it.
2. The write is refused: no cue, no folder, no button.
3. *Undo* after the form was filled in, *Redo* after that; both for a clip that was new to the show; *Undo* while the cue is on air; *Undo* when a second button uses the cue, and when it is the only cue of its graphic. Ctrl+Z in the rundown afterwards: the button keeps its cue.
4. The folder was renamed, moved, set to All together, set to Play through, removed.
5. *Add* in the rundown after the folder was made: before it.
6. The last cue of the order ends with *Next cue*, and the folder comes after it: nothing is taken.
7. *Remove button* of a cue with a second button, with a pin, on air, the last of its graphic.
8. A hold of 0.9 seconds and a click with nothing held (the line with *Take*), a hold while the button is pointed elsewhere, while the cue goes on air on another computer, while the page turns, while the computer sleeps.
9. A held shortcut that repeats: one Take. Space held on a cue without the mark: as today.
10. A panel key on a cue that asks: nothing sent, one question; answered after the cue changed, went on air or was removed: nothing.
    The same panel key twice, and two short taps on Space: nothing is sent.
    Every way in A3's table, one by one, with a cue that asks.
11. Out of a cue that asks: at once, from everywhere.
12. A shy cue goes on air, fails, is next, is found: it shows. Its row does not move under a finger.
13. Another person opens the same show: no cue is hidden for them.
14. Storage is refused, or holds a later version's record: nothing is hidden, nothing is written over.
