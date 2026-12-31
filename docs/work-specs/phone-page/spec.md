# Phone page for a running show

Status: phase 1 agreed on 28 December 2026. Phase 3 (the link everybody sees) needs a second approval.

## Problem

A person away from the computer (rink side, stage, commentary desk) wants to add a goal, start the
clock or take a graphic off. Today's production page opens on a phone but holds everything: about
2,900 px of content in a 618 px window (measured, Home Ice with 13 cues, iPhone 13 imitated in
Chromium). Its large TAKE button becomes TAKE OFF in the same place once the cue is up (only a
second click within 400 ms is ignored, `src/control/takeBounce.ts`), All out is one tap, and
Publish stands near it. A press that gets no answer is sent again without end until it lands
(`src/control/failedSends.ts`, "sent until it lands"), which suits a computer on a cable and not a
phone walking out of coverage.

## Authority

- 28 December 2026: Mirko approved a phone page that can put graphics on air for running shows, built
  first behind an address that nothing links to.
- That approval lifts the freeze of 27 September 2026 (docs/CLIP_PLAYBACK_PLAN.md section 15, Q2 and
  Q5) for this page only. The other phone surfaces keep working with no new features.

## Goal

A signed-in member of a production opens one page on a phone and runs the buttons that were pinned on
the computer, with few wrong presses and never a late one.

## Not in the first version

Typing words or names, colors, the rundown, Next, publishing, pinning, editing buttons, Reset of a
graphic, folders, cues for equipment (clips, OBS scenes, OSC, HTTP, MIDI), a picture of the output,
notifications, an app, opening without an account. "Fix a name, then Play" is the likely second step.

## Design

Derived choices, all reversible.

- D1. One more drawing of the production page, as `#/dock/<id>` and `#/operate/<id>` are: route
  `#/phone/<id>`, props only, the page's own verbs. No second control system, no database change (two functions came with #5086, D11c).
- D2. The page never publishes and never takes the hardware panel, as Operate. Unlike Operate it also
  starts no source readers and never sends a timed cue's end, vote figures or live-candidate updates; each
  needs a new exclusion in ProductionPage.tsx (3001-3126, 3315, 3978-4015, 4085-4094). So with only the
  phone open, timed cues do not end themselves and data does not refresh: the computer stays open in a
  show. It mounts no monitors and no graphic iframes. A cue with typed data is kept up to
  date by the page that last aired it (`typedFollow`), so in the first version its row says "Use the
  computer" instead of Play.
- D3. It shows, top to bottom, in an order that never changes with the air: a card per pinned graphic with
  live controls (the compact card of #4685, the same component, without its Reset, Edit buttons and Pin),
  a row per pinned graphic cue (name, "On air" or "Off air", Play, Out), and "Also on air": every other
  graphic that is up, with Out only. While the air is unknown a row says "Last heard on air" or "Last heard
  off air", never more. If folders or equipment cues are pinned, one line says "More on the
  computer." The page follows saved changes as the
  dock and Operate do, so a new pin arrives without a reload.
- D4. With nothing pinned the page says "Pin buttons on the computer to see them here." and still
  shows "Also on air" and All out.
- D5. The page opens LOCKED: it shows, and starts nothing new. Holding "Hold to unlock" for one second
  unlocks. It locks again when the screen goes off, another app or tab is opened, the page is reloaded, or
  Lock is pressed. No lock by time: a commentator can wait longer than five minutes between goals.
- D6. Keeping the screen on (Screen Wake Lock) is not in the first build. The phone's own setting
  decides when the screen goes dark, which locks the page. Decide after the try on real phones: a screen
  that stays on also stays on in a pocket.
- D7. Play and Out are separate buttons in fixed places; Play never becomes Out. Each waits for its
  own answer, so a double tap sends once. Out is available from the moment Play is pressed and while Play is
  unconfirmed: it takes the graphic off (`outGraphic`) and replaces the pending Play, as the card's Out does
  after an unanswered Play (offering it while Play is still sending is new). `judgeDockPress` alone would block it for up to 30 s. A second tap on the same card button
  within 400 ms is ignored; later taps count, so two quick goals stay possible.
- D8. All out, every button the graphic itself declares destructive, and the built-in match clock's Reset
  clock, which declares nothing, need a one second hold and say so: "Hold: All out", "Hold: Reset clock". A
  hold ends if the finger moves away; a tap sends nothing. One Out needs no hold.
- D9. A wrong goal is taken back with −1, a silent correction, as on the computer.
- D10. Every Play, card button and + / - runs under its own 10 second limit (`verbs.under`), which also
  covers figures connected to production data, whose own queue retries for up to one hour today. At the
  limit the row says "Not confirmed. Look at the output." and nothing sends it again, also not when the phone
  wakes up: each attempt checks the press's age before it leaves. One press timing out never stops another
  (so never `stopSending`). Locking ends Play and card presses at once. An Out or All out already pressed
  keeps trying while the page runs; if the phone suspended the page first it is not sent later, and on
  return the page says "Out not confirmed" until the air is known. A copy already on its way can still land.
- D11. Offline: every button is off. Online but the air not heard yet: Play and card buttons are off for at
  most 3 seconds ("Checking what is on air."). After that they work again and a press asks first ("Can't see
  what is on air now. Send “Goal”?"); a yes sends it, judged anew, and counts for that graphic until the air is
  known again. A question nobody answered stays when the air is known, and then only asks whether to send. Out
  (last heard on air) and All out work all the time. The Live dock's cards do the same. One line in a place of fixed size says why. Nothing is queued.
- D11b. An output that is not on the live channel gets presses up to 30 seconds late: the same line says
  "Commands slow" in amber, after anything that went wrong and before a press that went well (#4981).
- D11c. A graphic that keeps its old values because a cell of its sheet is broken is named above that line, with a
  hold that shows the new values (#5086; docs/work-specs/type-on-graphic/spec.md Part 6, rules 13 to 17).
- D12. Way in: on the computer, Setup > Links gets "Phone" with a link to copy (no QR code yet). The
  phone asks for the usual NoaCG sign-in. The link gives nobody access; rights are the production's own.
- D13. Not published: the page says "Publish the show on the computer first."

## What stays unchanged

The production page (also on a phone), Operate, the Live dock, the presenter page, output pages, what a
Take, Out, Update and score press does, sending rules for all other pages, pins and their order,
exports, saved productions, the database (but see D11c). A show already on air is not touched by the deploy.

## Risks

- Two people press at once (computer and phone). Same as two computers today: the server orders the
  presses. A press judged against an air state that has moved is refused with a reason.
- A phone browser suspends the page. D5, D10 and D11 cover it, but a real iPhone and a real Android
  phone must prove it; tests here only imitate them.
- A press may feel slow on mobile data. Slow presses are a separate job; measure, promise nothing.
- The production page's code is large for a phone. Measure the first load and memory on a real phone.
- The live card is the production page's own (#4685). If it changes, it changes here too.

## Acceptance

### AC-1: at 360, 390 and 430 px wide, no sideways scroll, every button at least 44 px high and wide with a clear gap, and both teams of Home Ice's score card in view at 390 x 664 without scrolling (if width and gap make that impossible, size wins).

### AC-2: locked, no tap, hold elsewhere or key sends anything, also in a show with a timed cue and a data source. Each cause in D5 locks.

### AC-3: Play puts exactly its cue on air; Out exactly its graphic off; a double tap sends one command. Out pressed while Play has no answer leaves the graphic off.

### AC-4: a tap on All out or Reset clock sends nothing; a full hold sends one command.

### AC-5: a Play made offline or cut off is not on air after the connection returns (30 seconds later, and after the page was hidden and shown again). The same for a goal on a score connected to production data. An ordinary Out pressed beside a Play that times out still lands.

### AC-6: a goal from the phone shows on the computer and the output, and the other way round; both pressing at once: both count, or the refused one says so on its own screen.

### AC-7: opening the phone page publishes nothing, takes no panel and starts no data reading. It may ask the server which graphics wait for a cell, which writes nothing.

### AC-8: a signed-out person with the link, and an account outside the team, can do nothing.

### AC-9: iPhone Safari and Android Chrome, 20 minutes with a test show: pocket, call, screen off, flight mode. Time from press to picture, first load and memory are measured here, and in phase 1 already in the imitated phone. Checked on real phones by Mirko or a tester.

Layers: hold, lock and age rules as Node tests; the rest in one browser journey and the configured
suite for AC-5, AC-6 and AC-8.

## Phases

1. The page behind an unlisted address, high risk class (it puts things on air), rules reviewed before
   code. 2. Real phones, repairs. 3. The Phone line in Setup > Links, for everybody, after Mirko's second approval.

## Failure cases tested before landing

1. A press leaves while the phone is locked, or a key or a tap elsewhere sends one.
2. Play turns into Out, or a double tap sends twice.
3. Out is refused while a Play has no answer, or the Play lands after that Out.
4. A Play or a goal arrives late after the connection returns or the page wakes, also a goal on a
   figure bound to production data.
5. One press timing out cuts another press, above all an Out.
6. The phone ends a timed cue, reads a data source, publishes, or takes the hardware panel.
7. The page claims an air state it has not heard.

## Phase notes

Phase 1, 28 December 2026. Tested in Chromium imitating an iPhone 13, against a local backend.

- An Out is drawn as "Sending" until it is answered. The page's own air drops the graphic at the press,
  and the row then said "Off air" with nothing answered.
- A Take replaces what is on its layer, so a pending Play also carries the Out of the graphic it replaces. An
  Out pressed on that graphic ends such a Play at once: the row says "Not confirmed".
- Play waits, greyed, for an Out on its layer that has no answer. Otherwise it would replace that Out, end after ten
  seconds itself, and leave the first graphic up with nothing being sent.
- Coming back to the page, the air it knew is "Last heard" until the log is read again.
- A cue with a live candidate says "Use the computer" too: the page that plays it keeps it up to date.
- Two operators adding to a figure that is not connected to production data at the same moment: the server
  refuses one, and that screen says so. On a connected figure both count.
- All out clears graphics. It does not stop clips or OBS items that the computer started, because the phone
  holds no Bridge connection.
- D2's "no graphic iframes" has one exception. A cue that this phone can play and whose place or size depends on
  where its graphic paints is loaded hidden and measured, one at a time. Without that box a Play that takes another
  graphic off its layer lands in the wrong place, because the outputs do not work the place out for such a Take. Most
  shows have no such cue.
- The first open on a device copies the whole account before the show appears, as every page does: with 21 productions
  and 252 graphics 11 s on a fast computer, 50 s with its processor slowed four times; later opens 2 s and 6 s. Phase 2
  measures it on real phones. Until then, open the page well before the show.
- After a page slept during an Out, a score card on air can show no names or figures until the next press of
  it or a reload.
- The production record keeps the figure a press leaves on air, from the phone as from any other page.
- Pinned graphics without live controls and without a pinned cue are not drawn.
- Opening the page sends nothing to air. Like every page, it may save upkeep to the record, such as noting a publication
  its record does not show yet. An unsaved edit elsewhere is merged with that, or kept as a conflicted copy when that
  browser has no merge base.
