# Quick buttons: a graphic's own controls on a page

The rules of phase 2's first part in [the plan](spec.md): a score, a clock, a choice and a graphic's own actions as buttons of a page. High risk: it decides what a press
moves on air. [The press rules](press-rules.md) stay for buttons that take a cue; these stand beside them, since a control that counts is no toggle.

Agreed with the owner on 31 December 2026: figures also count while their graphic is off air (Q5), and a very full page may be slower (Q9). Q5 is the part with the most ways to go wrong, so it has its own tests.

## Where it lives

- `src/model/dashboardPages.ts`: a third kind of button, `control`. `target` is the pool graphic's id, which a rename keeps; `control` its id in `src/control/panelActions.ts` (`event:<name>`,
  `step:<field>`), or `next`; `option` one value of a choice; `by` a number's own step, absent for 1. The five say one thing, so in a merge one person's whole choice stands.
- New `src/control/quickPress.ts`: what such a button shows, what a press of it is, and the fingers on it. Pure over a clock.
- `src/control/graphicVerbs.ts` gets one verb, `count(graphic, field, delta)`: `bump` where the graphic is on air, and Q5 where it is not. Everything else goes through `event`, `bump` and `next` as they are.
- No new command, table or server function.

## Q1. What can be a quick button

- **A number:** each ± figure that the graphic's live card has. One wide button with minus, the figure and plus. Its own step may be 1 to 99.
- **An action:** each action button of the live card, a declared OGraf action too. The card's own arrangement gives its name; one hidden behind More is offered all the same.
- **A choice:** one button for each option, at most 8 (`PICK_CAP`). A longer one is one action button, as on the card.
- **Next**, for a graphic whose Continue goes somewhere.
- Not: Reset to the first step, an OGraf package's steps, typed text.

The name is the card's: the team as the graphic calls it now, then the control's word. A control that is no longer in the graphic says "Gone"; a graphic no longer in the show says "This graphic was removed".
Neither sends anything, and *Arrange* can point the button at something else. An id is never matched by label or place.

## Q2. What a press is

| Button | On air | Off air |
|---|---|---|
| Plus, minus | the graphic's own action for exactly that step, when it has one that moves this figure and nothing else, takes no option and would go now; else the figure alone | Q5 |
| Action | the action | nothing, "<graphic> is off air" |
| Option | the option set and the action, in one send | nothing, the same words |
| Next | the graphic's Next | nothing, the same words |

- So plus is a goal with its animation where the graphic has one. The figure counts alone while the graphic cannot take the action (its goal animation still runs), while the page has not read where the
  graphic stands, and from one of its actions until the graphic has said where it went: an action that arrives where the graphic does not take it is dropped with its figure. A point is never lost to an animation.
- When a shared figure's own action is refused or fails, the figure is counted by itself, and the status line ends with "Counted, without its animation." One that got no answer has already queued its figure, so nothing is added. While the
  shared data is not read, the figure goes alone.
- Whether the action goes is asked again once the action before it is answered, so two quick goals are never two actions where the graphic takes one.
- A figure of a cue belongs to the cue that the button showed at the press. If another cue is on the graphic when the press gets its turn, nothing is sent: "Nothing sent: the cue on <graphic> changed." So a plus made after a Take of
  another cue, while the button still shows the old one, is not counted on the new one. After a Take of another cue that got no answer it is not counted either: "The last Take of <cue> got no answer, so it may be on air. Take it again or take it
  out first." When the figure was connected to Data while the press waited, or a graphic with a shared figure was renamed, nothing is sent either.
- The ten seconds of a shared figure (Q5) hold for it whatever counts it: plus, the graphic's own action, or an action button.
- Accepted: another computer that moves the graphic in the last second can make an action arrive where it is not taken, and a figure of a cue is dropped with it.
- An action the graphic would not take where it stands is dim and a press says which one comes first, as the card does.
- An option that is on already has a white frame, and a press of it does nothing. While the page waits for the graphic's answer no option is framed.
- *Red* is never used here. A red button is a cue on air.

## Q3. Fingers

- **A press counts at its up**, on the same half of the same button. Up elsewhere, a page turn, Arrange, the window losing focus: nothing, without a word.
- **Every finger counts.** Presses with two fingers, on one button or two, are two presses. The cue buttons go on holding one press at a time.
- **What moves a figure by a step counts every press**, however quick: plus, minus, and an action with an `adjust`. Every other one leaves out the second half of a double click: a press made less than 0.4 s after the
  last one of the same control that was sent, without a word.
- The down notes what the button is about: for a figure the place it is in, in the shared data or in a cue, else the cue on air on the graphic, or that there is none. If that is another one at the up, nothing is sent and the button and the status line say
  "<name> changed while you pressed, so nothing was sent." So a point still counts when the scoreboard goes on or off, or somebody else counts, under the finger.
- A button that somebody pointed elsewhere, or gave another step, under the finger is another button: the same sentence.
- Enter and Space as on every button of the board (B4), and a held key counts once.

## Q4. What it says of the press

- **Sending:** three small dots beside the figure or the name, from the press until the answer. The figure does not wait for it on this page: it moves as the card's does.
- **Refused or failed:** "Not sent" on the button for 6 seconds, with the verb's own reason in its hover and in the status line.
- **No answer:** the last figure with "?" behind it, as "12 ?", until a later press of the control is answered, or the graphic's state is read again from the log after the press was given up. The figure is then the one that was read.
- A press is one press: the sender may send it again under the same number until it lands, and nothing here ever presses again by itself.
- Kept for each graphic and control, and for each option, so one button's error is never another's. Two buttons of one control say the same. A mark ends when another cue takes the graphic, as on the card.
- What the page has not read, or does not hear now, is a dash, never 0.

## Q5. Counting while the graphic is off air

A figure lives in one of two places, and the place decides.

- **In the show's shared data** (the field is bound). The press goes to the same queue as on air (`pressBound`): plus one on that place, once, however often it is sent, and two people's presses both count.
  It asks neither what is on air nor what the figure is, so it also counts while the page is still reading them (the button shows a dash). If the graphic turns out to be on air, the server moves it there as it does today.
  The queue is this page's memory. A press from a page of buttons that is not taken within ten seconds is given up and said, so it cannot count in a later game; one that was already on its way then says "?".
- **In the graphic's cue.** The press changes the cue's saved figure, so its next Take shows it.
  - Only when the page knows that the graphic is off (after a Take with no answer it does not: "The last Take got no answer. Take it again or take it out first."), and only when exactly one cue in the show plays it. With several nobody can say whose score it is: the button is dim and says "Several cues use <graphic>. Take one, or connect the figure to Data."
  - It takes its turn after every press, Take and Out of this page on the graphic, and after the figures that those still write into the cue. Then it asks again what is on air. If the graphic is there by then, by a Take or
    because an Out failed, the press goes on air as `bump`.
  - Text typed in the editor of that cue is saved first, a save already on its way included; if one fails, or takes more than four seconds, nothing is counted, and the button says so. Then it asks once more what is on air, and counts at once from the stored figure, not from a drawing, and writes that figure alone,
    so ten presses at once are ten. The button moves when it is written. A save that storage refuses later leaves the point on this page, and it says "Counted on this page, but not saved".
  - A press on air that got no answer leaves its figure in doubt. When its row is heard, the figure goes into the cue. Until then the first press off air sends nothing and says "The last press on air got no answer. The figure
    is now 3. Press again to count from it." The next one counts, however many had no answer. A row that is heard for an older press never replaces a newer figure.
  - Two people who count at the same moment can lose one: the later save is merged as every cue edit is, so the whole cue text of one of them stands, and the page that lost says which cue. A Take that somebody else presses
    in the second before a save arrives airs the older figure. The way to be sure is the shared data. Accepted, since one person keeps most scores.
  - A practice run counts in the practice, and the cue keeps its own figure.
- The graphic's own action is never used off air: nothing can play it.
- So a score is not set to zero from here off air: New game and Reset need the graphic on air, or the cue's text.
- One score in two graphics is two figures, unless both are connected to Data. The guide says so.
- On a dashboard button, a figure that a live candidate or a source gives does not count, on air or off, and says why. The live card, and an action that moves such a figure, stay as they are. Nor does one of a cue with typed OGraf data.
- The button shows the figure that the next Take would show, with "Off air". In the Small size it is as bright as on air, since it counts (Q10).

## Q6. Two people

- Shared figure: both count.
- Figure of the cue, on air: a press sends the new figure, and the server refuses one that was counted from an older one. The button says "Changed by someone else, press again" and shows the new figure.
- An unpublished show runs on one page, and each computer has its own.

## Q7. Adding them

- Every group has *+ Add buttons* while Arrange is on; an empty one shows only that. It opens the list aimed at that group.
- The list has two parts: *Cues*, with the folders, and *Quick buttons*. *Find* looks in both. Quick buttons stand under their graphic, with *Add all*, which makes one group with the graphic's name. *Add all* leaves out an action that a plus or
  minus already is (Q2), so a goal is not there twice; it can be added alone.
- *Put on the dashboard* on a live card, where the show has a dashboard and none of the graphic's controls is on it, does the same as *Add all*, onto the page that was open last, and says where it went.
- *Fill from the rundown* adds such a group after the folders, for each graphic that a cue plays and that has an action or a choice, or two whole figures or more, as a score has. A results
  board with only a percentage is added by hand.
- Undo takes any of these back in one step.

## Q8. Who meets it, and in which order

1. The board knows that kinds exist which it does not know: grey, "Reload the page to use this button", nothing sent. In the version that first offers the dashboard, so no tab with a board is older.
2. The presses and the list together. A page made here and opened on a tab from before it follows line 1.

A show on air when it deploys: nothing is sent, and nothing changes on a page until somebody adds a quick button. Counting on the live card and with a panel's key stays as it is: off air it is refused there. One thing gets better for them too: a plus, a goal or New game that got no answer, and whose row is heard later, now writes its figure into the cue.

## Q9. Speed

- The aim stays under 40 ms from the press to its paint. Every quick button on the open page is worked out at each drawing of the board; those on other pages cost nothing until their page is opened.
- Measured with 10, 20, up to 120 quick buttons, before landing.
- A very full page may take longer. It never refuses a button and gives no warning about speed (the owner, 31 December 2026).
  Nothing is ever refused for being the hundredth.

## Q10. The Small size

Agreed with Mirko on 2 January 2027, with pictures: quick buttons take less room, and cues stay as they are. It changes how a Small quick button looks and nothing about what a press is, when it counts or what it sends.

- **Sizes.** A figure is 192 x 44: minus and plus are 48 x 44 each, enough for a thumb on a tablet, so there is no setting for touch. Its frame is drawn over it and takes no room. Every other quick button is 152 x 44, a list 244 x 44 with the same words as before.
  Normal and Large stay as they are, and so do cues, folders and verbs in every size.
- **Nothing moves.** A button has one width and height whatever its figure, name, state or mark is, and a figure whose control is gone keeps the figure's width. A figure has the second line to itself, in the middle, so it stands on one place and its neighbours do not change it. So no press lands on a neighbour because something changed.
- **What gives way on a figure.** The figure never does: a longer one is drawn smaller, up to eleven signs. Then the words of a press: "Not sent" and "No answer" take the first line, in place of the name, and are never cut; the three dots of *Sending* stand in a place kept for them at the end of that line. Then "Off air" and
  "Checking", where the button says them itself: they share the first line and the name is cut. The whole name is in the hover. The plus is lighter than the minus.
- **A figure that goes to Preview** ([waiting-rules.md](waiting-rules.md) S3) keeps to this. "→ PVW" shares the first line as "Off air" does, and only while nothing waits and no word stands there. When a figure waits, "12 → 13" has the second line, the amber frame says the rest and the name has its line back. "Not sent" and "No answer" stay on
  the button, and the amber frame goes before the white one. Two figures of six digits, without a "?", are the longest pair that is never cut.
- **A button** has its name on two lines. With a word to say (sending, "Not sent", "No answer", or "Off air" and "Checking" where it says them itself) the name has the first line and the word the second. "Gone" and "This graphic was removed" stand alone, as they have no name.
- **"Off air" once.** Where a group holds nothing but controls of one graphic, and one of them is Small, the group's name line says "Off air" or "Checking", and its Small buttons leave that word out. Normal and Large ones in it keep theirs, and in every other group each button does. On the line the name gives way
  and the word never does, and a group with no name has the line with the word alone. In Arrange it is the same. The line is over the border and moves no button. A reader for the blind still hears the word on each button. The words of a press are always on the button that was pressed, and bright.
- **Bright or dim, in Small.** Dim means that a press does nothing. So a figure is bright off air too, where it counts, with a dash while a shared one is being read, and dim where it does not count, on air or off (several cues, a source, not known what is on air). A button that needs the graphic on air is dim off air. An option that is
  on already is bright with its white frame. A Normal figure stays dim off air, as it was: accepted, since groups at Normal do not change.
- **An outline of its own** for what the phone page asks to hold (`takesHold`): *Reset clock*, and what the graphic calls destructive, as *Full time*. It is brown, neither red nor amber, and lighter on a button with a colour of its own, and stays when the button is dim. The white frames of "is on" and "Not sent" go before it. It asks nothing and is not held: that would be another rule.
- **Where a group starts Small.** *Add all*, *Put on the dashboard* and the graphics' groups of *Fill from the rundown* make a Small group. An empty Normal group becomes Small when quick buttons are its first, by *Add all* or one by one, since a new group is Normal before anybody chose; Undo takes back both. A group that has buttons, or that
  somebody made Large, keeps its size, and so does every saved one. A cue that is put into a Small group is a Small cue, as before; its settings or the group's change that. Nothing new is saved, so an older page reads it.
  Accepted: when two people put the first buttons into one empty group at the same moment, one a score and one a cue, the group is Small.
- **What a show on air sees.** Groups at Normal: nothing. Groups that somebody had set to Small: figures become 14 px wider, other buttons 34 px wider and both 2 px less high, and the group's line can say "Off air" for them; the same for a single Small button in another group. So a full row can break at another place the next time the page is loaded. Never while it is open.

## Failure cases

| | Case | Test |
|---|---|---|
| 1 | Ten quick presses of plus, with one, two and three fingers; the answers late, in another order, lost | Node: the figure is ten more, each sent once |
| 2 | A double click on New game, on an option, on Next: once. On plus: twice | Node |
| 3 | The cue on air changes, goes off, comes on between down and up, for a shared figure and for one of a cue | Node |
| 4 | Take, then plus before the Take's answer; Out, then plus before the Out's answer; an Out that fails | Node, on the real verbs |
| 5 | Off air: one cue, several cues, none; a typed figure not yet saved, and one whose save fails; a refused save; ten presses with no drawing between, then a Take | Node, and browser for the ten and the Take |
| 5a | Plus on air, Out, plus off air, each before the answer of the one before | Node: two more |
| 5b | Plus on air with no answer, Out, plus: said once, then counted; its row heard in between: counted at once | Node |
| 5c | A shared figure whose action is refused, fails, or gets no answer | Node: one more each time |
| 6 | Not read yet, connection lost, reloaded: a shared figure counts, one of a cue does not until it is known | Node |
| 7 | Two people press plus at once, on air and off, shared and not | configured |
| 8 | Plus during the goal animation: the figure counts | Node |
| 9 | Control gone, option gone, graphic removed, renamed, replaced by an import of the same name | Node |
| 10 | Two people change one button at once, one its control, the other its step or its option | Node |
| 11 | A finger down as the page turns, as Arrange opens, as somebody else removes the button | Node and browser |
| 12 | A cue button and plus pressed with two hands at once: both go | browser |
| 13 | Space after a click on plus is TAKE's | browser |
| 14 | An election night: its figures, choices and Next on one page of 60 | browser, with the speed |
| 15 | Small: each state and mark with a figure of two, six and eleven signs and a long name | browser, on a copy of a figure, a button and a reset: one box, minus and plus 48 x 44, figure and word whole, the figure on one place; a figure whose control is gone |
| 16 | Who says "Off air": a group of one graphic, unnamed, one button wide with a long name, of mixed sizes, of two graphics, of a graphic and a cue | Node for which groups; browser for one named group and for mixed sizes, and that no button moves as the word comes and goes. The long name and the unnamed group were looked at, not tested |
| 17 | *Add all*, *Put on the dashboard*, *Fill*, a first quick button: Small; an empty Large group stays Large; a filled Normal one stays Normal; Undo gives the empty Normal group back | Node |
| 18 | Small figure: bright for one cue off air, and for a shared figure not read; dim for several cues, a source on air, a cue's figure not read | Node for what is refused; browser for the look of one that is and one that is not |
| 19 | *Reset clock* and a destructive action have the outline, a plain one does not; on and "Not sent" go before it | Node, browser |
