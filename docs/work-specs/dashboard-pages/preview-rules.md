# Preview first, and Take, Update, Next and Out as buttons

Follows [New button and Ask first](new-button-rules.md), before the phone and the Stream Deck pages. High risk: it decides what a press puts on air. The owner asked for two ways to work: one press goes to Program, or the press goes to PREVIEW and a separate Take puts it on air. Then, that this is chosen for each button, with a clear mark of which is which. The verbs become buttons that can stand on a page; those beside the monitors stay, so nobody has to build a page to have them.

Nothing new decides what is on air. PREVIEW, the selection and the verbs are those of the production page (`verbView.ts`, `verbDispatch.ts`, `spaceMode.ts`), and a page's *Take* is the press of a cue's own button, made in two steps.

## P. To PREVIEW first

**P1. The choice belongs to a button, and the page has the one its buttons start from.** A press of a cue's or a folder's button goes *Straight to air*, as all do today, or *To Preview*.
- The page's choice is `DashboardPage.press`: absent is straight to air, `'preview'` is to PREVIEW. The button's own is `DashboardButton.press`: absent is as the page, else `'air'` or `'preview'`. In either, a value that this version does not know reads as to PREVIEW, the one that sends nothing.
- Both are saved with the page, so a button does the same on the show's computer as where it was made. A new page takes the page's choice from the page it is made beside. A button that moves to another page keeps its own choice, or else follows its new page.
- A button that is used for something else keeps its choice. Two people who change the choice and what it is for at the same moment get one of the two, never a choice made for another cue.
- Two buttons of one cue may differ: one puts it on PREVIEW, the other on air. They share its state, as any two buttons of one cue.
- Only a cue and a folder have the choice (P4). A group has none: two places to look are enough.
- Not one switch for the show, and not kept per computer: a page would put things on air at the first press on another computer.
- *Rundown: SPACE to Preview* (called *SPACE previews first* below) stays as it is, for stepping through the rundown, also while a dashboard is open. Neither changes the other, and each names what it is for: the checkbox says *Rundown*, the page's choice *Buttons*.

**P2. Seen at a glance, on the button.** Once a press of any button in the show goes to PREVIEW, every cue's and folder's button on every page has a mark in its lower right corner: *→ PVW* in amber, or *→ AIR* in white, each an outline. The word alone tells them apart. The arrow says "goes to", so neither reads as what is there now.
- The mark is what a press is for, so it stays the same whatever is on air: a button marked *AIR* still takes its cue off while it is on.
- Red is only for what is on air, never for "goes to air". Amber is only for PREVIEW.
- What is on PREVIEW now has an amber frame and the words *In preview* on each of its buttons (a Small one has the frame alone); a folder there has it on the folder's button, not on its first cue's. A cue that is on air too is red, with the frame.
- A show where nothing goes to PREVIEW looks as today. A graphic's plus, minus and clock, a list and a verb have no mark: they have no choice and act at once. In Arrange, what is chosen has a white ring, not an amber one.
- The page's strip says nothing more about it; in Arrange it has the page's choice.

**P3. A press of a button that goes to PREVIEW selects its cue or folder and puts it on PREVIEW. It never puts on or takes off anything, and never sends.** The whole rule, whatever it is and however often it is pressed.
- *Off air:* it is on PREVIEW. *Pressed again:* it stays there. A second press is no Take, so a double tap airs nothing.
- *On air:* it is selected, so *Update*, *Next*, *Out* and its text are about it, and nothing changes on air.
- It goes also when a Take would be refused, when nobody knows yet what is on air, while a press of it has no answer, and just after somebody else took it on or off. The waits of a button that sends would only leave the cue pressed before on PREVIEW, for the *Take* that follows. It is refused when what it points at is gone, or became something else under the finger.
- A device message, a clip or a sound has little or nothing to see on PREVIEW. It still waits for *Take*. What must go at once is given *Straight to air* on its own button.
- For the rest it is a click on its row in the rundown, also for text that is being typed. In the *SPACE previews first* mode it goes to PREVIEW as well.
- The page has drawn it before the next press is judged, so a *Take* directly after it is about this cue.

**P4. What is no cue acts at once,** whatever the page says: plus and minus, a clock, a graphic's other controls, and a list with its *Update*. They change what is there already and have nothing to preview. An own choice on one, left from when the button was a cue's, does nothing.

**P5. PREVIEW belongs to one open production page.** Two people with the same page open each have their own, as today, and a Take airs what its own screen has there. What is on air is red for both. Only a panel that a screen answers moves that screen's PREVIEW, as today.

**P6. Choosing it, in Arrange.** The strip has the two choices for the open page. A chosen button has *As the page* (with what that is now), *Straight to air* and *To Preview*. Each is one step to undo. The page's choice changes the buttons that follow it and no other.
- No *Take* is added to the page: the one beside the monitors is always there, and a page's own is there for whoever wants it.

**P7. A choice that changes changes only later presses.** Nothing is sent, and nothing leaves PREVIEW or the air. With its cue on PREVIEW, a button that becomes *Straight to air* leaves it there, and the next press of it takes it at once.
- For somebody else, or by an Undo elsewhere, also when the page's choice changed or the button moved to another page: every finger that is down on the open page sends nothing, and for 0.7 s after it is drawn a press of a button that now does something else does nothing and says why. Other buttons answer at once.
- The same for what stands in the place of an open page that was deleted elsewhere.

**P8. TAKE beside the monitors, and SPACE, are the Take of most pages,** so they have the page's *Take*'s safeguards where a press of a button here could make them do the opposite. They stay the toggle they are, with three faces.
- For 0.7 s after a button's press, TAKE and SPACE do nothing and say why where they would undo it: what went to PREVIEW is on air already, and they would take it off; or the same cue was just sent straight to air or taken off by its own button.
- While a finger is down on a button that goes to PREVIEW, they do nothing and say so: the cue before it would air.
- They follow *Play next* and a timed next cue, as in the rundown. The page's *Take* plays one cue alone (V2).
- A rundown click followed by TAKE is as before.

## V. The verbs as buttons

**V1. Which.** *Take*, *Update*, *Next*, *Out*, *Re-take* and *All out*. A button has the kind `verb` and the verb as its target. They stand first in Arrange's list. Size and colour as other buttons.

**V2. *Take* airs what is on PREVIEW, and never takes anything off.** It is one press of that cue's or folder's own button that goes straight to air: the same direct Take, which plays this cue and nothing after it (no *Play next*, no timed next cue; the rundown's order is for the bar and SPACE), with the same refusals and the same question about a sample name. One that asks first is held for a second.
- With what is on PREVIEW on air already, wholly or in part, or on its way: grey, "It is up already. Press Out to take it off." So "cue, then Take" cannot take off what a colleague aired a moment before, and neither can a second tap.
- With nothing on PREVIEW: grey, "Nothing in preview."
- A folder that plays one by one is taken by its cues, or by the bar.
- The bar's TAKE and SPACE keep their three faces.

**V3. The others are the bar's,** and *All out* the header's: the same functions, greyed by the same view.

**V4. It says what it is about.** Under the verb stands a name: for *Take* what is on PREVIEW; for *Update* and *Re-take* the selected cue, grey while another cue of its graphic is on air; for *Next* and *Out* what is on air in the selected cue's place, which can be another cue of its graphic. *All out* has none. One that has nothing to act on is grey, and a press says why.

**V5. A press is for what the button said.** If what it is about is another when the finger comes up than when it went down, nothing is sent and the status line says so. A *Take* that comes up while another finger is on a cue sends nothing and says so. *Out* and *All out* wait for nothing else.
- When a press that was to go to PREVIEW did nothing (its cue is gone, the button was just changed elsewhere, or it or the page went from under the finger), what was there before is there still. The next *Take*, the page's or TAKE or SPACE, does nothing and says so, once, however long after: operators prepare a cue and then wait. It ends as soon as somebody here puts something on PREVIEW, also the same cue again; not when PREVIEW moves by itself. A finger that slides off a button is not such a press. A deck has K5 for it.
- A *Take* that was grey as the finger went down sends nothing either. For 0.7 s after PREVIEW moved by itself (its cue was removed), or after somebody else took its cue off, a *Take* does nothing and says why, as the bar's.
- The second half of a double click is left out only for what the first half was about: *Take* of another cue just after a *Take* goes. Every *Next* counts, as on the bar.

**V6. A press that goes straight to air** leaves the selection where it is, as today, with or without verbs on the page. The verbs are about what was chosen last in the rundown or by a button that goes to PREVIEW, and V4 names it. So with Anna on PREVIEW, a press of the cue *Score*, marked *AIR*, puts Score on, and *Take* is still Anna's.

**V7. The bar stays** where it is, with its keys. A page turn changes neither the selection nor PREVIEW.

## O. Other surfaces

**O1. Companion's own keys** do not change: *select* moves the selection, which is on PREVIEW unless *SPACE previews first* is on, *Take* is the bar's toggle without P8's waits, and *Play now* goes straight to air. A deck of keys that go to PREVIEW is given the page's own *Take* key.

**O2. A page on a Stream Deck** follows each button's choice, since a key is a press of that button (deck rules K6). It acts on the PREVIEW of the production page that answers the panel, and two decks there share it, as the panel's keys do today. A key of what is on PREVIEW has the module's green. Under P2's condition a cue's or a folder's key has the same two marks, as text.
- K4 refuses a press of a key whose button's choice has changed since the key was drawn, and K5 holds it back for its half second.
- A cue key is drawn on the page before the panel's next press is judged, also when both arrive together.
- K4 refuses a press for what its key no longer says. For *Take*, only what it is about may differ, and the press itself says which cue it is for: what this same deck pressed last, else what the key says. Any other cue on PREVIEW sends nothing (K5).

**O3. The phone page** has *Play* and *Out* as two buttons, a lock and no PREVIEW, so the choice changes nothing there and no mark is drawn. Verb buttons are not drawn; the line "More on the computer." covers them.

**O4. A downloaded control page** has no pages of buttons.

**O5. A Companion button that runs something in Companion,** made as a cue of a page, is a cue: it has the choice and the mark.

## R. Reading before setting

A page left open from before would send a cue straight to air that should go to PREVIEW. So each choice is read before anything can set it, and a button's own is set no sooner than a day after its reading is live: the first landing read the page's choice and drew the verbs, the second reads a button's own and draws the marks, and only the third adds both, and the verbs, to Arrange. The other way round is harmless: an older version puts an *AIR* button of a Preview page on PREVIEW and sends nothing. Each production page says on the production's live topic that it reads both, so a page can tell that another one is too old: while one is open, Arrange says so beside the choice, and does not refuse it. A page with no connection is not seen. A verb on a page that is older still says "Reload the page to use this button".

An existing page has neither choice, so each of its buttons goes straight to air and has no mark, as before. A show on air when either lands: nothing changes on air, and no button changes.

## Failure cases to test

1. A button to PREVIEW: one press, two quick presses, ten presses of a cue off air: nothing is sent, it is on PREVIEW. The same for a folder, a clip and a device message.
2. A press on a cue on air: nothing is sent, *Out* is about it, *Take* is grey. A press of another cue of the same graphic: *Take* names the new one, *Out* and *Next* the one on air.
3. A cue, then *Take* as fast as events can follow: that cue airs, never the one selected before. In both SPACE modes.
4. *Take* twice, within 0.4 s and later: once on air, and it stays.
5. A colleague airs the cue 50 ms before it is pressed here, then *Take*: it stays on air. A press inside the wait after somebody else's turn: it is on PREVIEW.
6. What is on PREVIEW changes while a finger is on *Take*, and *Take* is tapped while a finger is on a cue: nothing is sent.
7. A clip with *Play next* and a cue with a timed next: *Take* airs that cue alone.
8. An All together folder with two of three on air: *Take* is grey, *Out* takes it off. A folder that plays one by one.
9. A cue on PREVIEW is edited or removed by a colleague just before *Take*: the new text, or nothing.
10. Two production pages open on one show: each *Take* airs its own PREVIEW.
11. A score and a list's *Update* on a Preview first page, and with an own choice left from a cue: at once.
12. A cue that asks first: put on PREVIEW without a hold, and *Take* is a hold. A sample name: *Take* asks.
13. Text being typed in *Edit cue* when another cue is pressed: saved, as with a click in the rundown.
   The same cue pressed again, then *Take*, before the save has landed: the newest text airs.
14. A button straight to air with verbs on the page: the selection and PREVIEW stay. A page saved before this: every press as before, and no mark.
15. The page's choice, and a button's own, is changed on another screen while a finger is down, and 100 ms before a press: nothing is sent. Another button pressed in that time goes as it should. An unknown value: to PREVIEW.
16. Two people change the choice and a button of one page at once: both stay.
17. Each verb with nothing to act on, and before the page has read what is on air: grey, with the reason.
18. Every pair of page and button choice: what it does, and its mark. The page's choice is turned with own choices on it: those stay. A button is moved to a page of the other kind.
19. A version from before: the verb buttons send nothing.
20. One page with both kinds: Anna to PREVIEW, the cue Score straight to air, *Take*: Score is on at once and Anna after. Two fingers, one on each.
21. Two buttons of one cue with different choices: to PREVIEW, then straight to air, then *Take*: on once, and it stays.
22. A button's choice changes while its cue is on PREVIEW, and while it is on air: nothing moves.
23. TAKE and SPACE in cases 3 to 5, 20 and 21, in both SPACE modes: nothing that is up is taken off within 0.7 s, and a press after that is the toggle. A finger on a button that goes to PREVIEW while SPACE is pressed: nothing is sent.
24. Two people change a button's choice and what it is for at once: no choice lands on the other's cue.
