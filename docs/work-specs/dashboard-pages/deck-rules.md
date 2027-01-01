# Rules for a dashboard page on a Stream Deck

Step 3 in [the plan](spec.md), second half. High risk: a key on a Companion surface puts things on air. The wire is in [the panel protocol](../hardware-panel-control/protocol.md) §11, and everything it says about pairing, the lease, the order of presses and a repeated press id holds here.

## What it is

A page of the dashboard is laid on a Stream Deck once, key by key: "button 3 of Match". The page is then arranged in NoaCG only, and the keys follow. A key shows what its button shows, and a press of it is a press of that button, run by the page that answers the panel, whether that page has the dashboard open or not. The module decides nothing.

## Rules

**K1. A key is a place.** It holds the page's id and a number, counted in the page's reading order: the groups from the first, each from its first button. A page that was renamed or moved keeps its keys. A place with no button is dark, and so is every key of a page that was removed; a press of one says so and sends nothing.

**K2. The page that is open on the deck.** A key may hold "the open page" in place of one page. Which one that is belongs to the connection in Companion and to nobody else: no turn on a deck turns the page of a screen. Two decks on one connection turn together; a second connection has its own. Two keys turn it, back and on, and they stop at the ends. A page that is removed leaves its neighbour open.

**K3. What a key shows** comes from the page, as the button has it:

| Button | Words | Lit |
|---|---|---|
| A cue, a folder | Its name, and its word when that is not "Off air" | Red on air. Amber while it is being sent or nobody can say. Its own colour else |
| A figure | Its name and its figure, on two keys: plus on the button's own place, minus on a second key that says so | Its own colour |
| Another control of a graphic | Its name | Green for the option that is on air |
| A list | Its name and what waits; a press is its *Update* | Its own colour |
| A cue or folder that goes to PREVIEW | Its name, and "In preview" or its word | Red on air, green on PREVIEW. Its own colour else |
| Each cue and folder, once one of the show goes to PREVIEW | Also "→ PVW" or "→ AIR" on its last line, as on the page | |
| *Take*, *Out* or another verb | The verb and what it is about | *Take* that can go is white. Its own colour else |

Red stays for what is live, also when nobody answered the press that put it there. Only the button's own colour is sent, not the edge that the rundown's colour gives it on the page. A key that the page would not run now has grey words.

**K4. A press is for what the key showed.** The press names the button by its id and the version of the pages that its key was drawn from. The page compares that button then with that button now: what it points at, whether a press takes it or takes it off, which cue is on air there, its option and its step, and whether a press goes to air or to PREVIEW. Of one that goes to PREVIEW, whether its cue is on or off makes no difference. Any difference sends nothing and says that the button changed. A button that only stands somewhere else now is the same button.

**K5. A key that changed under the finger.** For half a second after a key has become another button, or its Take has become Out or the reverse, the module refuses it with "changed just now". So neither a page that is arranged during a show nor a second tap can press what nobody has read. For a list, its row and what waits are part of what the key showed; a text that changed under the same row is caught by K4.

A double tap goes once, as on the board: a second press of the same button within 400 ms is dropped by the module without a word, so the key goes on saying what the first came to, and by the page if it still arrives. Plus and minus, and an action that counts, count every press.

For a verb, what it is about is part of it too. One case is let through, since it is the point of the key: a cue key that goes to PREVIEW, and *Take* right after it. A key that goes straight to air is no such key: *Take* stays about what is on PREVIEW. A press of *Take* says which cue it is for. For two seconds after a key that goes to PREVIEW was pressed on the same connection in Companion, that is the cue of that key, whatever *Take* still says and whatever came of the press; else it is the cue that *Take* names. With any other cue on PREVIEW the page sends nothing. So a cue key that was refused, or that arrives late, never makes the *Take* after it air the cue before. The change of words to the cue just pressed does not start the half second; the same change on *Out* or another verb does, and so does a *Take* that was grey and can go now.

Two decks on one connection are one deck here, as in K2.

**K6. What runs is the button's own.** The same functions as for a click: a direct Take, the cue's own Out, a folder's, the graphic's own action for a step where it has one, a figure that counts off air, a list's *Update*. The rundown's selection stays.

- A cue that asks first is asked about on the page, and the key shows as refused with "Asks first: answer on the page".
- A Take with our sample name in it goes, and the page says what aired, as with every panel key today.
- A list that cannot be sure asks: the first press is refused with the question, the second one is the answer. The question belongs to the panel that was asked, and a tap within a second of it only gets the question again.
- *Out* is never held back by a question.

**K7. What came of it** is said as for a graphic action: running, done, failed with the reason, or not known. A verb is said to be done when its own send was answered, and *All out* when nothing it sent failed, the outputs say that all of it is off, and this page has nothing up that it takes off. One that is not known is never sent again; the Take of a clip or of a device message that got no answer is one of those.

**K8. Older parts.** An older module ignores the pages and works as before. A newer module on an older page has no pages and says so. No key that exists changes. Nothing is stored in the show, and the database is not changed.

**K9. Load.** The page works out what keys show only while a panel is answered here and the show has a dashboard, and never while a click is being handled. Only the pages that changed are sent. A change that needs several messages is taken in whole or not at all.

## Failure cases to test

1. One press of a cue key takes it; a second within half a second is refused; a later one takes it off.
2. A plus key pressed five times quickly: five points, on air and off air.
3. The button is moved on the page between the drawing and the press: the button that the key showed is pressed, and the key then shows the new one. Within half a second after that, the key is refused.
4. The cue goes on air by the rundown between the drawing and the press of its Take: nothing is sent.
5. The same press sent twice by the network runs once.
6. The dashboard is not open on the answering page: every kind of button works.
7. A cue that asks first: nothing on air, the question on the page.
8. The page is removed, and the dashboard is turned off: dark keys, nothing sent.
9. A message with a change, or one part of several, is lost: the next beat brings the whole pages, and a press from before is judged by what it showed.
10. A folder that plays one by one, a graphic off air, a clip with the Bridge down: grey, refused with the page's own words.
11. The operator page is moved to another computer: keys go on there, and a press from before the move sends nothing.
12. A double tap on a list that must ask, on *Next* and on a device cue: one press, and no answer to a question that nobody read.
13. A list moves to another row under the finger: refused.
14. An older module with a new page, and a new module with an older page.
15. Keys that go to PREVIEW: a cue key and *Take* sent together air that cue, somebody else's cue on PREVIEW sends nothing, and *Take* of what is up already takes nothing off.
16. A cue key that the page or the module refuses, that is lost or that somebody undoes, and *Take* right after it: nothing goes on air.
17. *Out* changes to another cue just after a cue key: a press within half a second sends nothing.
