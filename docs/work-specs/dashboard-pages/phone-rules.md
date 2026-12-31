# Rules for a dashboard page on a phone

Step 3 in [the plan](spec.md), first half. The second half, a page on a Stream Deck through Companion, has its own rules. High risk: it decides what a phone can put on air.

## What it is

The phone page (`docs/work-specs/phone-page/spec.md`) draws what was pinned on the computer. Here it can draw one page of the dashboard instead. Only *what* is drawn changes. How a press works stays the phone's own: the lock, *Play* and *Out* as two buttons in fixed places, the hold, the ten seconds, and the question while it cannot see what is on air. So a page looks different on a phone, and the same thing on it has the same state.

## Rules

**T1. The choice.** When the show has a dashboard with a page that has buttons, the head has one list: *Pinned*, and the pages by name. It works while the phone is locked, since it sends nothing. A show with nothing pinned starts on its first page, and stays there until that page is gone or another is picked. The choice stays on this phone, for this show. An address can name the page (`#/phone/<show>/<page>`), and that comes before what was chosen here before.

**T2. What a page draws, in the page's order:**

| On the page | On the phone |
|---|---|
| Any button of a graphic's own controls | That graphic's whole card, once |
| A cue of a graphic | On its graphic's card, as a pinned cue is today, or its own row |
| A folder, a device, a clip, an OBS scene, a list, a button that a newer version made | Not drawn. One line says "More on the computer." |

Cards stand before rows. Two buttons of one cue are one row.

**T3. Another page is another set of buttons.** However the page came to change (the list, the address, a save on the computer), that ends a hold that is under way and takes away a question that waits for a yes. A press that has already left goes on as it would, and its row or its card stays under *Also on air* until it is answered.

**T4. The page follows the computer.** A page that is arranged on the computer changes here when that is saved, as a new pin does. A page that is removed, or a dashboard that is turned off, brings the pins back. A row that moves because of that is under a finger only by chance, so a press counts only when what is under the finger as it lifts is what was there as it went down.

**T5. Nothing else is new.** It reads nothing more from the server, publishes nothing and changes nothing in the show. *Out* and *All out* are as today on every page, and *Also on air* shows everything that is up and not drawn, so nothing can be on air out of reach.

## What stays

The pins, the computer's own page, the Live dock and Operate. A phone with no choice made and something pinned looks as before.

## Failure cases to test

1. A page with controls, a cue, a folder and a list: a card, a row and one line, in this order.
2. A cue is up that the chosen page does not have: under *Also on air*, with its *Out*.
3. The page is changed while a *Play* has no answer: the *Play* keeps its ten seconds, and its *Out* is in reach.
4. The page is changed while *All out* or a cue that asks first is held: nothing is sent.
5. The chosen page is removed on the computer: the pins, without a reload and without a press being sent.
6. Locked: the list works, nothing else does.
7. A show without a dashboard: no list, and the page as before.
8. The address names a page that is gone: the pins.
9. A row moves under a finger that is down: nothing is sent as it lifts.
