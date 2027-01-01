# Dashboard pages, phase 1 step 2: the rules for a press and what a button shows

For issue #4868. These make D5 and D6 of `spec.md` exact for **graphics**; clips and devices (step 4) and folders (step 5) add
their own facts to the same module. No screen: step 3 draws it. High risk class: it decides what a press puts on or takes off
air. They stand on the repairs of #4835 (a press just after another person's), #4864 (an Out belongs to its cue) and #4878 (a
waiting Take never follows a later Out, and an Out leaves another graphic's Take alone).

## Where it lives

- New `src/control/buttonPress.ts`: what a button shows and offers, and what a press does with that over time. Pure over a clock.
- `src/control/dockPress.ts` is extended, not copied (R6): it judges, marks and keeps a press's sentence for 6 seconds. The board has a
  `createDockPresses` of its own, as the multiview's cards have, so the dock, Operate and the multiview cannot be affected.
- `src/control/takesOut.ts` is the one owner of "a Take of this cue has no answer". It gets one method (R4), and asks what was last heard.
- `src/control/markerSender.ts` gets two read-only methods, `heardUp(graphic)` and `mayBeUp(graphic, cue)`, whether this page's Take of the cue got no answer and nothing newer is known to be there; `graphicVerbs.ts` hands them on with `onLayer`, the cue there once this page's presses still out land.
- `takeTurned.ts` lends its sentence and its 0.7 s, `takeBounce.ts` its 0.4 s, `pinState` (`pinChips.ts`) its words.
- No new command, table, server function or timer that sends.

## Words used here

*Offer*: what a press would do now: `take`, `out` or nothing. *Turn*: the offer as drawn changes between `take` and `out`; nothing in between is no turn.
*Heard up*: the cue of the last press or row known to have landed on the graphic, this page's or another's. `MarkerTrack` in `liveCue.ts` keeps it already (`landed`, else `before`; with no track, the
live marker), so nothing here remembers it a second time. The marker itself moves at the press, before any answer, so it does not say what is on air while a press is out. *Known*: the page hears the show's log now.

## R1. What a button offers (a graphic's cue)

The first line that fits:

| # | Facts | Offer | State and word |
|---|---|---|---|
| 1 | The cue is deleted, or its graphic is no longer in the show | nothing | grey, "This cue was deleted". It may still be up: All out takes it off (not a graphic that an OBS scene keeps) |
| 2 | The page has not read what is on air since it opened, and has no Take of this cue out | nothing | "Checking"; a press says "Still reading what is on air. All out works now." |
| 3 | A Take of this cue from this page is being sent, or was never answered (R4 says when that ends) | `out` | dark, "Sending" or "No reply" |
| 4 | The cue was heard up, and a press of this page that takes it off has no answer: its Out, All out, a Take of another cue of the graphic or on its layer | `out` | dark, "Sending" |
| 5 | The marker names the cue, and it was not the one heard up: a timed end or another way of this page has sent it and has no answer | `out` | dark, "Sending" |
| 6 | The marker names the cue | `out` | red, "On air"; "On air?" when not known; "Not live" when unpublished; blue in a practice run |
| 7 | A Take of the cue from this page was never answered, nothing newer is known on the graphic and no cue is marked there (`mayBeUp`) | `out` | dark, "No reply" |
| 8 | Everything else | `take` | "Off air" when known; else "Checking", never drawn as off |

- "Off air" and the own colour are never shown while a press of this page is out on the graphic and the cue was heard up.
- Line 2 is the one place where a button offers nothing on a cue that may be up. A toggle cannot tell Take from Out there, and a wrong guess would play an
  entrance again. TAKE's Out and the pins' Out are greyed then too, today; only All out goes. This is a limit of the plan's sentence "Unknown never means no Out",
  and the owner is told. It uses "read since it opened" (`liveRecovered`), not "hears the log now" (`airKnown`). A connection lost later is
  line 6 to 8, from what was last heard: a Take then goes only if the server is reached in time (#4830) and nobody changed the graphic (`seqSend.ts`).
- Line 3 covers a Take from anywhere on this page. Pressing A while a Take of B of the same graphic is out is line 8 for A, unless A was heard up.
- The offer comes from these facts, never from the word or colour.
- `take` with a refusal (`cuePlayRefusal`): greyed, and a press says the reason. Out is never greyed.

## R2. What a press holds

- **Down** (pointer, or Enter without auto-repeat) notes the cue, its graphic, the offer *as drawn*, and how many times that offer has turned. While a finger is down on a
  button, another finger's press of a *Take* is left out. An *Out* waits for nobody: it goes, and the first press stands. No finger's up ends another's press. The mouse or the same key down again has lost its up, and its new press counts. A touch has a new
  `pointerId` each time, so for a finger only an up or a cancel ends the press held.
- **Up on the same button** runs only if all of it is still true, read from the newest state and not from the last drawing. Otherwise nothing is sent and
  the button and the status line say: "<name> changed while you pressed, so nothing was sent."
- **Our sample name** (#5073). A Take that would go and would show one asks first, in the status line, as a pin's does, and marks nothing on the button. The same button
  pressed 0.7 s or more after the question was drawn is the yes, and so is "Take anyway". An Out, and a Take that is refused, are never asked.
- Up elsewhere, a cancelled pointer, a page turn, Arrange opening, or the window losing focus: nothing, without a word.
- A down on a button that offers nothing says the reason when it comes up. One that a sentence of R3 answered does nothing more.
- A click with no down before it (a screen reader) is a down and an up at once.

## R3. Just after a turn

Asked at down, with the time of the event itself, so a press the browser delivers late is judged by when it was made. One made
while the button offered nothing (on "Checking"), delivered after it did, is held with a sentence. In this order:

1. **The second half of a double click.** Less than 0.4 s after the last press of this cue on the board that sent something, or after the turn that press asked for was drawn:
   nothing, without a word. For Take and for Out.
2. **Any other turn.** The press was made before the turn was drawn, or less than 0.7 s after: nothing, and the sentence of #4835 (`turnedNote`).
   A turn to `take` by an own Out is held like this too, once the 0.4 s of line 1 are over.
3. Otherwise the press goes on to R2.

- Any other turn: another computer, a panel, the rundown, this page's All out, a timed end, a graphic that clears itself, a Take of another cue of the graphic or of
  another graphic on its layer, a Take that failed or was dropped, and the state read after a reconnect.
- **A late answer.** When the turn a press asked for is drawn more than 1 s after the first unanswered press of that action, or that action was pressed more than once before the answer, it counts as any other turn (as `OWN_TURN_MS` does today). A press that was refused or left out asks for no turn.
- **A run of clicks on an Out never ends in a Take.** While a turn to `take` is waited out, each press held by line 2, and after an own Out by line 1 too, starts the 0.7 s again, so no run with less than 0.7 s between its clicks gets through, however quickly the server answers. Never for a turn to `out`: a needed Out is not put off by
  pressing for it.
- Kept per cue, for every cue that has a button on any page, so the wait holds after a page turn and is the same on two buttons of one cue.
- TAKE's Out, All out and the rundown never ask this.

## R4. Take

`verbs.pressGraphic(cue, label, true)`, which leaves out the cue's own continuation itself (`directCue`), through `judgeTrigger`, as a pin and a shortcut do: a timed end stays, the next cue of the rundown never
starts. The row's `verbs.press(cue, 'take')` is not used.

- From the press on the offer is `out` (line 3), and works after R3's 0.4 s.
- Answered: the state is the air's. Refused, dropped or replaced: the reason for 6 seconds, on the button and the status line.
- Never answered: "No reply", and after 30 s (`UNCONFIRMED_MS`) dockPress's own sentence. With no cue marked on the graphic it stays so until an Out or a later press
  from this page lands or another cue is heard, since it may be on air. Another screen's Out alone does not end it: the Take may have landed behind it, and one press settles it. In the same way the pin, TAKE's Out and a folder keep their Out as long (#5062, #5078). With another cue marked there, the air's state counts after the 30 s.
- **It ends sooner, for good,** when an Out of the graphic or an All out from this page lands that was pressed after it, or when another cue is heard on the graphic. The Takes
  an Out ends are noted at the Out's press (`takesOut.off(graphic, press)`, called when it lands), so its answer never ends a Take pressed after it. Another cue heard
  counts from the moment the Take was given up without an answer: what was up before says nothing. Another screen's cue also counts when it was heard after the Take had left the page (not while it waited for its save), once that is given up. A row heard while a reloaded page still catches up does not count: it may be older than the Take. It ends only a Take that was never answered, not one still being sent: with B pressed, then A, B's answer must not end A's Take. Without this rule the button would say "No reply" for 30 s after a good Out, and the cue could not be taken.

## R5. Out

`verbs.press(cue, 'out', 'button')` with the repair of #4864: the cue passed binds the Out.

- It leaves within 1.5 s also when this cue's own Take is hanging (`ATTEMPT_TIMEOUT_MS`), and ends that Take's further copies.
- It is sent until it lands, without a limit. The offer stays `out` meanwhile, and a second press replaces the first: harmless.
- **This page's own Take of the cue was never answered**, and another cue was up before it: the marker went back to that cue, and nobody knows which one airs. The board asks by
  `verbs.press(cue, 'out', 'lost')` while `takesOut.of(cue)` is `unanswered`, and the Out goes: "Out of <name> went, though its Take had no answer: another cue on <graphic> may have gone off instead."
  Not once a later press of this page landed there, the earlier cue taken again included, or another screen's cue was heard since that Take left (`markerSender.ts` `mayBeUp`; one heard while a reloaded page catches up does not count, so the Out goes and may take it off), and not when
  one is taken after the Out: then the next line holds.
- **Another cue is up:** nothing is sent. The verb's own sentence names it ("Out of <name> was not sent: <other> is on <graphic> now."), and `leftOn` lets the board draw it without the look of an error.
- **This page has just taken another cue on the graphic and has no answer:** the Out waits for that answer, at most 4 s from the press of Out, then judges. A later press on the
  graphic or All out ends the waiting Out. Still no answer after 4 s: the Out goes, and may take the other cue off; the sentence says so.
- `{ ok: false, note: '' }`: this page took the graphic again after the Out. Nothing is said.
- **Not known which cue is up**, or a second Take of the same cue by someone else: the Out goes.
- The server refuses an Out when anything on the graphic changed that this page had not heard, a score included. The reason is shown and the next press goes; the offer did
  not turn, so nothing holds it.
- Done is said only for this Out's own answer, never because the graphic changed.
- An Out is never dropped for being late and never held by a missing connection or by the rules of a Take.

## R6. What changes in `dockPress.ts`

- `DockPressView.offered`, optional: the caller has already decided that this action is what the button offers. An earlier press of the cue with no answer then never blocks it,
  Take or Out, and "already on air" and "already off air" are not said; a Take's refusal still is. The older press's late answer writes nothing, as today. Against a double
  press stand R2 and R3. Without the option an ignored press would say nothing for up to 30 s.
- An outcome with an empty note clears the mark, instead of a refusal with no words for 6 seconds.
- `leftOn` is kept on the mark. A row without it reads as today.
- `say` shows one of the sentences above on the cue, and `over` ends the mark of an unconfirmed Take that an Out or another cue has ended (R4).

## R7. Colour

The own colour shows only in line 8 when known. The hue rule of D4 (330 to 60 degrees above 45% saturation is not used) is one function, tested on the six colours.

## R8. What stays unchanged

The rundown, TAKE, pins, dock, Operate, multiview, phone page, panels and the downloaded page. Nothing that is sent, stored or drawn on an output. A show on air when this
deploys: no effect; no page calls the module until step 3. One mark in the dock, Operate and the multiview changes: an Out that All out or Stop sending ended while it
waited clears its row at once, instead of a refusal with no words for 6 seconds.

## R9. What step 3 must connect, written here so that it is not lost

- Out of a cue whose Take is `unanswered` is pressed as 'lost' (R5), and `takesOut.reconcile` runs before that is asked.
- `takesOut.follow` is connected from page load since the live card is every page's look (#4685); the board reads the same one.
- `takesOut.off` hears every graphic that a press of this page took off, once that landed (`tookOff` of the verbs): their Takes pressed before it are over. The verbs say it in one place,
  so no Out needs its own call, and a graphic that All out leaves on or that was pressed again since keeps its Take.
- On the board's own `dockPress`: `reconcile((cue) => heardUp === cue)` (null for a cue that is gone) whenever the air changes, or a Take heard late still ends in "was not confirmed"; `dispose` with the page.
- `pressGraphic` answers null when the cue or its graphic is gone: `send` turns that into a sentence. It also gives the board's own words to a Take dropped as late, which
  today says "press Play again".
- The `pointerId` with `down` and `up`, and the key's name for Enter. `pointerup`, `pointercancel` and `keyup` are heard on the window, not on the button: one
  removed under the finger would lose its up, and every later touch on the board would do nothing. With a test of exactly that.
- `takesOut`'s `mayBeUp`, `next` and `ended` where it is made, and `reconcile` also when
  the answer to a press comes.
- A real click of the mouse or Enter comes after its own up: only one with no down goes to `click`. A lost up is a `cancel`.
- Two graphics on one layer in the page itself, with a real server (#4878 repairs the sending).
- `askedPress` for every board press, so TAKE does not call the operator's own board press a surprise.
- After sleep or a hidden tab, what the page shows is "not known" until the log is read again. That exists for the phone page only (`phoneBehind`).
- The time a turn was *drawn*, from a layout effect.

## What is left, and accepted

- Another computer's change that has not reached this page. The server refuses the press for a published show; an unpublished show runs on one page only.
- Two Takes of one cue cannot be told apart.
- Pressing B of a graphic, then A to go back within 0.7 s of A's turn, is held once and explained.
- 0.4 and 0.7 s are choices, the ones already in use.

## Tests, in Node

`scripts/button-press.test.mjs` on the real `dockPress`, `takesOut` and `markerSender`, and in `scripts/graphic-verbs.test.mjs` the tests named "a dashboard button" on the page's real verbs.

| Failure case of the spec | Test |
|---|---|
| D5, AC-3 | the state table, for a published, an unpublished and a practice show |
| 1 | double click on Take; a click 10, 300 and 690 ms after another page's Take; at 710 ms the Out goes |
| 4 | deleted, renamed, moved to another folder, and moved to another graphic, before the press and between down and up |
| 7 | the hue rule on the six colours and on red, amber, pink; own colour gone in every state but known off |
| 10 | connection lost while up and while off; an Out with no answer for 10 s: never "Off air", and it can be pressed again |
| 11 | Take never answered, over an empty graphic and over another cue that was up: Out runs 0.5 s after the press; the Take's late answer changes nothing; after the Out lands the cue can be taken again. The same with All out |
| 15 | another page's All out while our Take is out; an Out during a Take's save (with #4864) |
| 16 | own Take out, another cue comes up: Out sends nothing and names it; an unanswered Take does not keep the cue from being taken then |
| 17 | a cue that continues to the next: the cue sent does not (the verbs' own test of `pressGraphic`) |
| 19 | double click on Out, with the answer after 20 ms and after 300 ms |
| 20 | A, B, A within 0.4 s: A's second press is held; A at 0.5 s is an Out |
| 21 | away and back between down and up |
| 23 | the marker catches up after a sleep: a press on the old drawing is held; the server's stale refusal shows its reason and the next Out goes at once |
| 24 | reload: before the read nothing is offered and a press says so; Out after it |

Also: All out, then a press at 0.45 s on what was red; the wait of R5 and its 4 s; a graphic replaced on its layer (that its Out leaves the other's Take alone is tested with #4878); A up, then B and C pressed before B's answer; another
screen's row while an own press is out; Out, Take, then the Out's answer; a real Take through `dockPress` after an unanswered Take and while an Out is out; a click every 410, 450 and 600 ms across an Out's answer at 0.1 s, and every 450 ms at 0.95 s and at 3 s; B, then A, then B's answer; a held Enter (its repeats are step 3's to leave out); a click without a down; two buttons of
one cue; the dock's own tests pass unchanged; 4,000 buttons judged in under 5 ms. A press on "Checking" delivered after the read; a refused press, then another
screen's turn; two fingers; a Take heard late. That an Out is never sent while another cue is known to be up is the verbs' own rule, tested on them. A random walk checks: one
double click never sends twice; a press sends only what was drawn at its down; after the first read no button whose cue exists offers nothing; and "Off air" is never shown on a cue that was heard up
while a press of this page is out on it.
