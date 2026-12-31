# Preview first, and Take, Update, Next and Out as buttons

Follows [New button and Ask first](new-button-rules.md), before the phone and the Stream Deck pages. High risk: it decides what a press puts on air. The owner asked for two ways to work on a page: one press goes to Program, or the press goes to Preview and a separate Take puts it on air. The verbs become buttons that can stand on a page.

Nothing new decides what is on air. PREVIEW, the selection, TAKE and the other verbs are those of the production page (`verbView.ts`, `verbDispatch.ts`, `spaceMode.ts`). A button selects or presses them.

## P. Preview first

**P1. The choice belongs to a page of buttons.** A page is *Straight to air*, as all are today, or *Preview first* (`DashboardPage.previewFirst`). It is saved with the page, so it is the same on the show's computer as where the page was made. A new page takes it from the page it is made beside. One button has no choice of its own: on one page, every cue answers a press the same way.
- Not one switch for the show: a page of sounds or a second operator's page would change with it.
- Not kept per computer: a page made for Preview first would put things on air at the first press on another computer.
- *SPACE previews first* stays as it is, for the key, and each works without the other.

**P2. Seen at a glance.** The strip over a Preview first page says *Preview first*. A page that is Straight to air says nothing, as today. The cue on PREVIEW has the word *Preview* and a frame on every button of it. Red stays for what is on air; a cue that is both is red, with the frame.

**P3. A press of a cue or a folder selects it and puts it on PREVIEW. It never puts on or takes off anything, and never sends.** The whole rule, whatever the cue is and however often it is pressed.
- *Off air:* it is on PREVIEW. *Pressed again:* it stays there. A second press is no Take, so a double tap airs nothing.
- *On air:* it is selected, so *Update*, *Next*, *Out* and its text are about it, and nothing changes on air. *Out*, or *Take* which then says *Take off*, takes it off.
- A cue whose Take would be refused, and one of which nobody knows yet whether it is on air, can be put on PREVIEW too. *Take* is greyed with the reason.
- A device message, a clip or a sound has little or nothing to see on PREVIEW. It still waits for *Take*: a page where some cues go at once and others do not cannot be read at a glance. What must go at once stands on another page.
- It does what a click on its row in the rundown does, also to text that is being typed. In the *SPACE previews first* mode it goes to PREVIEW as well, so the next Take airs it in both modes.
- It happens within the press itself, before anything else is waited for, so a Take pressed directly after it is about this cue.

**P4. What is no cue acts at once,** on both kinds of page: plus and minus, a clock, a graphic's other controls, and a list with its *Update*. They change what is there already and have nothing to preview.

**P5. PREVIEW belongs to one open production page.** Two people on the same page of buttons each have their own, as today, and a Take airs what its own screen shows there. Nobody's press moves another's PREVIEW. What is on air is red for both.

**P6. Choosing it.** In Arrange, the strip has the two choices for the open page. Turning *Preview first* on while the page has no *Take* adds a last group with a large *Take* and an *Out*. The choice and the group are one step to undo. Changing it back removes nothing. Changing it on one screen changes the page on the others when that is saved; a finger that is down then sends nothing.

## V. The verbs as buttons

**V1. Which.** *Take*, *Update*, *Next*, *Out*, *Re-take*, *Pause* and *All out*. A button has the kind `verb` and the verb as its target. They stand first in Arrange's list, and one can be on a page more than once. Size and colour as other buttons; a colour never hides red.

**V2. It is the bar's own button.** The same function runs, the same view greys it, and the same waits hold a press: a second click just after a Take, a button that somebody else turned, a sample name, a cue that asks first (a hold), a clip still on its way. *Take* has the bar's three faces: *Take*, *Take off* and, in the *SPACE previews first* mode, *→ Preview*.

**V3. It says what it is about.** Under the verb stands the name: for *Take*, the cue or folder that is selected; for *Update*, *Next*, *Out* and *Re-take*, what is on air there, which can be another cue of the same graphic. *All out* has none. With nothing to act on, it is grey and says why when pressed.

**V4. A press is for what the button said.** If its verb's face or its name is another when the finger comes up than when it went down, nothing is sent and the status line says so. *Out* and *All out* are not held back by the 0.7 seconds after a turn, as on the bar.

**V5. On a page that is Straight to air** a press of a cue also selects it when the page has a verb button other than *All out*, so *Next*, *Update* and *Out* are about what was just pressed. On a page without one the selection stays, as today.

**V6. The bar stays** where it is, with its keys. A page turn changes neither the selection nor PREVIEW.

## O. Other surfaces

**O1. Companion's own keys** do not change: *select* puts a row on PREVIEW and *Take* airs it, *Play now* goes straight to air. Both ways exist there already.

**O2. A page on a Stream Deck** follows the page's choice, since a key is a press of that button (deck rules K6). It acts on the PREVIEW of the production page that answers the panel, and two decks there share it, as the panel's keys do today. A key of a cue on PREVIEW has the module's green. A verb's key follows V2 and V3.
- K4 refuses a press for what its key no longer says. A *Take* that follows a cue key of the same deck before that key is drawn again would be refused so. It counts when what it is about now is what this deck itself pressed last.

**O3. The phone page** has *Play* and *Out* as two buttons, a lock and no PREVIEW, so *Preview first* changes nothing there. Verb buttons are not drawn; the line "More on the computer." covers them.

**O4. A downloaded control page** has no pages of buttons.

## R. Reading before setting

A page left open from before would send a cue of a Preview first page straight to air. So the first landing reads the choice and draws the verbs, and nothing can set either. The second, at least one release later, adds the choice and the verbs to Arrange. A verb on a page that is older still says "Reload the page to use this button".

An existing page has neither, and is as before. A show on air when either lands: nothing changes on air, and no button changes.

## Failure cases to test

1. Preview first: one press, two quick presses, ten presses of a cue off air: nothing is sent, it is on PREVIEW. The same for a folder, a clip and a device message.
2. A press on a cue on air: nothing is sent, *Out* is about it. A press of another cue of the same graphic: *Take* names the new one, *Out* and *Next* the one on air.
3. A cue, then *Take* as fast as events can follow: that cue airs, never the one selected before. In both SPACE modes.
4. *Take* twice within 0.4 s, and again within 0.7 s after somebody else's Take: once, and then the sentence.
5. The selection moves (another press, a removed cue) while a finger is on *Take*: nothing is sent.
6. Two production pages open on one show: each *Take* airs its own PREVIEW.
7. A score and a list's *Update* on a Preview first page: at once.
8. A cue that asks first: put on PREVIEW without a hold, and *Take* is a hold. A sample name: *Take* asks.
9. Text being typed in *Edit cue* when another cue is pressed: saved, as with a click in the rundown.
10. Straight to air with and without a verb button: the selection follows, or stays. A page saved before this: every press as before.
11. The choice is changed on another screen while a finger is down on a cue: nothing is sent.
12. Two people change the choice and a button of one page at once: both stay.
13. Each verb with nothing to act on, with the Bridge down and before the page has read what is on air: grey as the bar, with the reason.
14. Turning it on adds *Take* and *Out* once; *Undo* takes back both; turned on again with a *Take* there adds nothing.
15. A version from before: the verb buttons send nothing.
