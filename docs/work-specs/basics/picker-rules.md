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
- **Add 3** adds the ticked ones. With none ticked it cannot be pressed.
- **Add all 13** adds the set. When the show has cues on some, it says "Add the other 9" and adds those that
  have none. With a cue on each there is nothing to add, and the button is not there.
- A graphic with a cue in the show says "In the show". It can be ticked, for another cue, as for a second
  guest. Score and Timer cannot while they have a cue: a second would cover a live score.
- After a press on Add the menu closes. Ticks are kept when the menu is closed without one, and when adding
  failed; they go when the graphics are in, and with another show.

## P2. The write

One write for everything picked, in the running order, whatever order they were ticked in. Each gives one cue: on the
show's own graphic of that kind, which is not written, else on the graphic added with it (add-rules.md A2, 1 and 2).
All of it happens or nothing.

- It is decided on the show as it is stored when it lands, another tab's changes included. What "Add all" or "Add the
  other" left out is read there again, so a graphic that got a cue meanwhile gets no second one. So are
  Score and Timer.
- The cues go into the folder that was open for new cues when Add was pressed, else at the end. A folder
  that may not take one of them refuses all, in its own words.
- The first new cue is selected, unless another cue or folder was chosen during a wait. When nothing was left
  to add, the first cue there is of the picked ones is selected, by the same rule.
- One Undo takes them all back, Redo brings them back with the same ids.
- A team's production: the write is the ordinary one and the merge joins it (add-rules.md A2), so two people
  at the same moment can give two sets.

Nothing is sent to an output and nothing is taken. The starter show is the same write with one rule more: only
into a rundown without cues (start-rules.md S2).

## P3. The files

The ones the show lacks are fetched at the press, at most 60 seconds each, and only then is anything written.
While they come the page says "Adding 3 of 5…" and a second Add cannot be pressed. One that fails: nothing is
added, the page says "Could not get the graphics. Check the connection and try again.", the ticks are kept, and
the next press asks only for what is missing. The show closed during the wait: nothing is written.

As before, most files are fetched when the page is idle and the rest when the list is opened, so a press
usually waits for nothing and works without a connection. A graphic the show has needs no file.

## P4. Cases with a test

| Case | Expected |
|---|---|
| Three ticked in any order | three cues in the running order, one Undo takes them back, Redo brings them back |
| Add all into a show with the user's own "Name" on air | the whole set; the user's graphic and its cue the same, still on air |
| Add all when Name has a cue and Score a graphic without one | Name left as it is, Score's graphic used and not written, a cue on it |
| The same press again from a stale copy | nothing twice |
| Name ticked with a cue there | one more cue on the same graphic |
| Score with a cue | cannot be ticked; in the write it is left out |
| One file does not come | nothing written, the words of P3, the ticks there, the next press works |
| Another cue chosen during the wait | that one stays selected |
| A folder that plays clips in order is open | its words, nothing written, neither graphics |
| Another tab, not heard of, added Name | Add all gives no second Name, and the other tab's cue stays |
| A graphic deleted in another tab after the files were looked at | nothing written, and the page says to try again |
| By keyboard, and at 270 and 390 pixels | every graphic, Back and Add can be reached; Escape closes |
| Published show with a graphic up: add all | the output shows the same, without a longer stop in its movement than for one added graphic |

The last is walked and measured on a local stack.
