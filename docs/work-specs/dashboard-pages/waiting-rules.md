# A score that goes to PREVIEW first, and Update puts it on air

Follows [Preview first](preview-rules.md). High risk: it decides what a press puts on air. The owner asked that a button's minus and plus can wait, and that the *Update* there is sends them.

A minus or plus gets the choice that a cue's button has: *Straight to air* (the default, as before) or *To Preview*. A press To Preview changes the figure in the cue's own text and selects that cue: PREVIEW shows the new score, PROGRAM the old one, and *Update* sends the cue as it always did. There is no list of waiting presses, no second kind of *Update* and nothing new on the wire. The count is in `graphicVerbs.ts` (`countToPreview`), what makes it safe to send in `waitingFigures.ts`.

## Rules

**S1. The choice** is on a minus and plus only, in a field of its own, `DashboardButton.counts`: absent is at once, `'preview'` is to PREVIEW. `press` may be left from when the button was a cue's and says nothing here, and it never follows the page's choice. It is part of what the button points at, so a choice made for one figure never lands on another. A figure that cannot wait refuses a press and says why: one of the shared data, one that its source gives, typed OGraf data. So does a choice that this version does not know. None of them goes to air instead.

**S2. A press To Preview** selects the cue on air, or the graphic's only cue, and puts it on PREVIEW.
- It counts from the figure the button shows as next: the one that waits, else the cue's. Where the cue's is an older copy (a press to air or a correction is not in the cue yet), it counts from the one on air.
- It takes its turn after every press, Take and Out of the graphic and after their writes into the cue, and after the typed text is saved. An *Update* pressed after it waits for it.
- If it cannot count, nothing changes, the button says why, and an *Update* right after it leaves that figure out and says so.
- While a press of the figure that went to air has no answer, the first press does nothing and says "The last press on air is not confirmed. The figure is now 3. Press again to count from it."
- Off air it counts in the cue, as any minus and plus. Where the graphic comes on air before its turn, it still goes to PREVIEW.

**S3. It is seen.** The button reads "3 → 5" with an amber frame while the cue's figure differs from the one on air, whoever changed it. After an *Update* with no answer it keeps the frame and reads "5 ?". It has *→ PVW* as a cue's button does (in Small only while nothing waits: [quick-rules.md](quick-rules.md) Q10), and then the cues' buttons have their marks too.

**S4. *Update* is the one there was.** It sends the selected cue's text, whoever typed it. A second *Update* right after the first is no double click where a figure changed in between.

**S5. The page remembers which figure on air a waiting one was counted from.** When air has another by then, or a press that moved it has no answer, *Update* leaves the waiting figure out and says "NPI is 0 now. 5 was waiting and is not sent. Update again to send 5." Pressed again after that sentence, it sends it. That keeps a point out of the next game.
- A reset, *Goal*, a straight plus, a typed figure or a colleague's point replaces a waiting figure, and the status line says so, also where both make the same figure. One that another page sent with its *Update* waits no more, and nothing is said.
- Undo of one press goes back to the press before it. Undo of a reset brings back what was on air, not what waited.
- After a reload the frame is still there, and the figure is plain text of the cue.

**A row from another computer** (list-rules.md L11, L12). While another computer has just put a new row of a table on air and its save is not here yet, a press To Preview does not count and says so, since the cue still holds the row before. A figure that waited already is that older row's: *Update* asks about the whole row first.

**S6. What else sends it.** *Update*, *Re-take* and a new Take of the cue. A Take cannot ask, so a figure that S5 would leave out stays behind, and it says so. Back, Reset to the first step, *Next* and other actions send the figure that is on air, also where another computer counted the one that waits.

**S7. TAKE does not take the score off by habit.** While a figure waits in the selected cue and that cue is on air, TAKE, SPACE and a page's own *Take* do nothing and say "Press Update to send 5, or Out to take it off." *Out* works as always, and so does a press of the cue's own button. It is the same for a figure that another computer counted, and for one from before a reload. Limits: a figure from another computer that was on air before, as after a minus there, can be an older copy, so TAKE is not held for it, nor for one whose *Update* here did not go. Right after a reload, a cue whose last save is still on its way looks as if its figure waits.

**S8. No animation.** *Update* changes the figure without the graphic's goal animation. *Goal* or a straight plus plays it.

**S9. Two people** who count one figure To Preview at the same moment can lose a point: each saves a whole figure. A straight plus has no such limit.

**S10. Older open pages** count straight to air, so reading the choice is live at least a day before anything can set it. A page says which choices it follows (`dash` in its presence, 2 from this version).

## Left out

*Goal* and other actions, clocks, shared figures, one *Update* for two scoreboards, and waiting on Companion's own plus and minus, the phone page and a downloaded control page: they act at once.
