# Basics: the list in the plus menu

High risk class, as the tiles: it writes to a show that may be on air. Mirko, 2 January 2027: the graphics stand
under one heading in + Add and not one by one, several can be picked and added in one go, and one button adds
them all. This replaces the tiles of phase 1, where one press added one graphic. What a Basics graphic is,
where its name, layer and identity come from, and what stays as it is: add-rules.md A1, A3, A5.

## P1. The list

+ Add has one entry for the set, first in the menu: "Basic graphics…", the name of the wizard's ready show and
in the words of Home's button. It turns the menu into the list: a way back, every graphic of the set with its
picture, in the running order of the starter show, and under them two buttons that stay in view.

- A press on a graphic ticks it or takes the tick off. Nothing is written.
- By keyboard Enter ticks. Space stays TAKE with the list open, as it is everywhere on the page.
- **Add 3** adds the ticked ones. With none ticked it cannot be pressed.
- **Add all 13** adds the set. When the show has cues on some, it says "Add the other 9" and adds those that
  have none. With a cue on each there is nothing to add, and the button is not there.
- A graphic with a cue in the show, one in an OBS scene included, says "In the show". It can be ticked, for
  another cue, as for a second guest, and then says "Adds another cue". That holds for Score and Timer too: two
  matches in one evening are two cues. Taking the second replaces the first, as with any graphic, and adding it
  changes nothing on air. "Add all" never gives a second one.
- After a press on Add the menu closes. Ticks are kept when the menu is closed without one, and when adding
  failed; they go when the graphics are in, and with another show.

## P2. The write

One write for everything picked, in the running order, whatever order they were ticked in. Each gives one cue: on the
show's own graphic of that kind, which is not written, else on the graphic added with it (add-rules.md A2, 1 and 2).
All of it happens or nothing.

- It is decided on the show as it is stored when it lands, another tab's changes included, so for "Add all" a
  graphic that got a cue meanwhile gets no second one. Limit: where this tab still shows a cue on each that
  another tab has just deleted, there is nothing to press until this tab has heard of it.
- Everything that can refuse is looked at before anything is changed: a missing file, a folder.
- The cues go into the folder that was open for new cues when Add was pressed, else at the end. A folder that
  plays its clips in order refuses all, in its own words, before the files are fetched and again in the write. An All
  together folder takes one cue of a graphic, so another one goes to the end. In an OBS scene's folder a graphic
  that another scene uses gets a copy, as with every cue put there.
- The first new cue is selected once it is stored, unless another cue or folder was chosen meanwhile. Refused,
  the selection stays.
- One Undo takes them all back, Redo brings them back with the same ids. As with every add: where another tab
  had changed the show, its history ends and the page says so, and an add during an unfinished team save has no
  step. All thirteen are about 3.5 million characters of the 20 that Undo keeps, so few steps may be left before
  them.
- A team's production: the write is the ordinary one and the merge joins it (add-rules.md A2), so two people
  at the same moment can give two sets.

Nothing is sent to an output and nothing is taken. The starter show is the same write with one rule more: only
into a rundown without cues (start-rules.md S2).

## P3. The files

The ones the show lacks are fetched at the press, at most 60 seconds each, and only then is anything written.
While they come the page says "Adding 3 of 5…" and a second Add cannot be pressed. One that fails: nothing is
added, the page says "Could not get the graphics. Check the connection and try again.", the ticks are kept, and
the next press asks only for what is missing. The show closed during the wait: nothing is written.

All files are fetched, one after the other, when the page is idle, so a press usually waits for nothing and works without a connection. A graphic the show has needs no file.

## P5. The output that is on air

A published show's outputs take the new graphics by themselves. Ten documents started in one go stopped a moving
ticker for 100 to 117 ms on a local stack, where one alone costs nothing. So, while anything is on air there, an output starts a new
graphic once the one before it has loaded, 2 s at most: ten take about half a second, and the longest stop
was 33 ms. With nothing on air they start together, as before. A Take of a graphic that still waits its
turn adds it at once, from the copy this output has read, so it needs no connection, and it is not added again. This holds for every publish with
several new graphics, whatever they come from.

## P4. Cases with a test

| Case | Expected |
|---|---|
| Three ticked in any order | three cues in the running order, one Undo takes them back, Redo brings them back |
| Add all into a show with the user's own "Name" on air | the whole set; the user's graphic and its cue the same, still on air |
| Add all when Name has a cue and Score a graphic without one | Name left as it is, Score's graphic used and not written, a cue on it |
| The same press again from a stale copy | nothing twice |
| Name or Score ticked with a cue there | one more cue on the same graphic, which is not written |
| One file does not come | nothing written, the words of P3, the ticks there, the next press works |
| Another cue chosen during the wait | that one stays selected |
| A folder that plays clips in order is open | its words, nothing written, neither graphics |
| An All together folder that has Name is open, Name and Title added | Title in it, Name at the end |
| Storage refuses | nothing added, the page says so, ticks and selection stay |
| Another tab, not heard of, added Name | Add all gives no second Name, the other tab's cue stays, and a cue that exists is selected |
| A graphic deleted in another tab after the files were looked at | nothing written, and the page says to try again |
| By keyboard, and at 270 and 390 pixels | every graphic, Back and Add can be reached; Escape closes |
| An output with something on air gets three new graphics | each starts once the one before has loaded; with nothing on air, all at once; one that a Take asked for comes at once without a connection, and not twice; one that never loads holds the next up 2 s; an imported package on air counts |
| Published show with a graphic up: add all | the output shows the same, without a longer stop in its movement than for one added graphic |

The last is walked and measured on a local stack.
