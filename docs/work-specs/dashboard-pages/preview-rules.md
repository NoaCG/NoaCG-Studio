# Preview first, and Take, Update, Next and Out as buttons

Follows [New button and Ask first](new-button-rules.md), before the phone and the Stream Deck pages. High risk: it decides what a press puts on air. The owner asked for two ways to work on a page: one press goes to Program, or the press goes to PREVIEW and a separate Take puts it on air. The verbs become buttons that can stand on a page.

Nothing new decides what is on air. PREVIEW, the selection and the verbs are those of the production page (`verbView.ts`, `verbDispatch.ts`, `spaceMode.ts`), and a page's *Take* is the press of a cue's own button, made in two steps.

## P. Preview first

**P1. The choice belongs to a page of buttons.** A page is *Straight to air*, as all are today, or *Preview first* (`DashboardPage.press: 'preview'`; any value this version does not know reads as Preview first, the one that sends nothing). It is saved with the page, so it is the same on the show's computer as where the page was made. A new page takes it from the page it is made beside. One button has no choice of its own: on one page every cue answers a press the same way.
- Not one switch for the show: a page of sounds, or a second operator's page, would change with it.
- Not kept per computer: a page made for Preview first would put things on air at the first press on another computer.
- *SPACE previews first* stays as it is, for the key, and each works without the other.

**P2. Seen at a glance.** Once one page of the show is Preview first, the strip over every page names what a press does: *Preview first* or *Straight to air*. A show without such a page looks as today. What is on PREVIEW has the word *Preview* and a frame on each of its buttons; a folder there has it on the folder's button, not on its first cue's. Red stays for what is on air; a cue that is both is red, with the frame.

**P3. A press of a cue or a folder selects it and puts it on PREVIEW. It never puts on or takes off anything, and never sends.** The whole rule, whatever it is and however often it is pressed.
- *Off air:* it is on PREVIEW. *Pressed again:* it stays there. A second press is no Take, so a double tap airs nothing.
- *On air:* it is selected, so *Update*, *Next*, *Out* and its text are about it, and nothing changes on air.
- It goes also when a Take would be refused, when nobody knows yet what is on air, while a press of it has no answer, and just after somebody else took it on or off. The waits of a button that sends would only leave the cue pressed before on PREVIEW, for the *Take* that follows. It is refused when what it points at is gone, or became something else under the finger.
- A device message, a clip or a sound has little or nothing to see on PREVIEW. It still waits for *Take*: a page where some cues go at once and others do not cannot be read at a glance. What must go at once stands on another page.
- For the rest it is a click on its row in the rundown, also for text that is being typed. In the *SPACE previews first* mode it goes to PREVIEW as well.
- The page has drawn it before the next press is judged, so a *Take* directly after it is about this cue.

**P4. What is no cue acts at once,** on both kinds of page: plus and minus, a clock, a graphic's other controls, and a list with its *Update*. They change what is there already and have nothing to preview.

**P5. PREVIEW belongs to one open production page.** Two people with the same page of buttons open each have their own, as today, and a Take airs what its own screen has there. What is on air is red for both. Only a panel that a screen answers moves that screen's PREVIEW, as today.

**P6. Choosing it.** In Arrange, the strip has the two choices for the open page. Turning *Preview first* on while the page has no *Take* adds a first group with a large *Take* and an *Out*, where a full page does not hide it. The choice and the group are one step to undo. Changing it back removes nothing.
- A page that changes its choice under somebody else, or by an Undo elsewhere: a finger that is down sends nothing, and for 0.7 s after it is drawn a press of a cue does nothing and says why. The same when the open page is deleted elsewhere and a page of the other kind takes its place.

## V. The verbs as buttons

**V1. Which.** *Take*, *Update*, *Next*, *Out*, *Re-take* and *All out*. A button has the kind `verb` and the verb as its target. They stand first in Arrange's list. Size and colour as other buttons.

**V2. *Take* airs what is on PREVIEW, and never takes anything off.** It is one press of that cue's or folder's own button on a page that is Straight to air: the same direct Take, which plays this cue and nothing after it (no *Play next*, no timed next cue; the rundown's order is for the bar and SPACE), with the same refusals and the same question about a sample name. One that asks first is held for a second.
- With what is on PREVIEW on air already, wholly or in part, or on its way: grey, "It is up already. Press Out to take it off." So "cue, then Take" cannot take off what a colleague aired a moment before, and neither can a second tap.
- With nothing on PREVIEW: grey, "Nothing in preview."
- A folder that plays one by one is taken by its cues, or by the bar.
- The bar's TAKE and SPACE keep their three faces.

**V3. The others are the bar's,** and *All out* the header's: the same functions, greyed by the same view.

**V4. It says what it is about.** Under the verb stands a name: for *Take* what is on PREVIEW; for *Update* and *Re-take* the selected cue, grey while another cue of its graphic is on air; for *Next* and *Out* what is on air in the selected cue's place, which can be another cue of its graphic. *All out* has none. One that has nothing to act on is grey, and a press says why.

**V5. A press is for what the button said.** If what it is about is another when the finger comes up than when it went down, nothing is sent and the status line says so. A *Take* that comes up while another finger is on a cue sends nothing and says so. *Out* and *All out* wait for nothing else.
- A *Take* that was grey as the finger went down sends nothing either. For 0.7 s after PREVIEW moved by itself (its cue was removed), or after somebody else took its cue off, a *Take* does nothing and says why, as the bar's.
- The second half of a double click is left out only for what the first half was about: *Take* of another cue just after a *Take* goes. Every *Next* counts, as on the bar.

**V6. On a page that is Straight to air** a press leaves the selection where it is, as today, with or without verbs on the page. The verbs there are about what was chosen in the rundown or on another page, and V4 names it.

**V7. The bar stays** where it is, with its keys. A page turn changes neither the selection nor PREVIEW.

## O. Other surfaces

**O1. Companion's own keys** do not change: *select* moves the selection, which is on PREVIEW unless *SPACE previews first* is on, *Take* is the bar's, and *Play now* goes straight to air.

**O2. A page on a Stream Deck** follows the page's choice, since a key is a press of that button (deck rules K6). It acts on the PREVIEW of the production page that answers the panel, and two decks there share it, as the panel's keys do today. A key of what is on PREVIEW has the module's green.
- A cue key is drawn on the page before the panel's next press is judged, also when both arrive together.
- K4 refuses a press for what its key no longer says. For *Take*, only what it is about may differ, and the press itself says which cue it is for: what this same deck pressed last, else what the key says. Any other cue on PREVIEW sends nothing (K5).

**O3. The phone page** has *Play* and *Out* as two buttons, a lock and no PREVIEW, so *Preview first* changes nothing there. Verb buttons are not drawn; the line "More on the computer." covers them.

**O4. A downloaded control page** has no pages of buttons.

## R. Reading before setting

A page left open from before would send a cue of a Preview first page straight to air. So the first landing reads the choice and draws the verbs, and nothing can set either. The second, at least one release later, adds both to Arrange. A verb on a page that is older still says "Reload the page to use this button".

An existing page has neither, and is as before. A show on air when either lands: nothing changes on air, and no button changes.

## Failure cases to test

1. Preview first: one press, two quick presses, ten presses of a cue off air: nothing is sent, it is on PREVIEW. The same for a folder, a clip and a device message.
2. A press on a cue on air: nothing is sent, *Out* is about it, *Take* is grey. A press of another cue of the same graphic: *Take* names the new one, *Out* and *Next* the one on air.
3. A cue, then *Take* as fast as events can follow: that cue airs, never the one selected before. In both SPACE modes.
4. *Take* twice, within 0.4 s and later: once on air, and it stays.
5. A colleague airs the cue 50 ms before it is pressed here, then *Take*: it stays on air. A press inside the wait after somebody else's turn: it is on PREVIEW.
6. What is on PREVIEW changes while a finger is on *Take*, and *Take* is tapped while a finger is on a cue: nothing is sent.
7. A clip with *Play next* and a cue with a timed next: *Take* airs that cue alone.
8. An All together folder with two of three on air: *Take* is grey, *Out* takes it off. A folder that plays one by one.
9. A cue on PREVIEW is edited or removed by a colleague just before *Take*: the new text, or nothing.
10. Two production pages open on one show: each *Take* airs its own PREVIEW.
11. A score and a list's *Update* on a Preview first page: at once.
12. A cue that asks first: put on PREVIEW without a hold, and *Take* is a hold. A sample name: *Take* asks.
13. Text being typed in *Edit cue* when another cue is pressed: saved, as with a click in the rundown.
   The same cue pressed again, then *Take*, before the save has landed: the newest text airs.
14. Straight to air with verbs on the page: the selection stays. A page saved before this: every press as before.
15. The choice is changed on another screen while a finger is down, and 100 ms before a press: nothing is sent. An unknown value: Preview first.
16. Two people change the choice and a button of one page at once: both stay.
17. Each verb with nothing to act on, and before the page has read what is on air: grey, with the reason.
18. Turning it on adds *Take* and *Out* once; *Undo* takes back both; turned on again with a *Take* there adds nothing.
19. A version from before: the verb buttons send nothing.
