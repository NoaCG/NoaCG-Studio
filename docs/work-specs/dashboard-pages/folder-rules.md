# Dashboard pages, phase 1 step 5: a button for a whole folder

For issue #4868. High risk class: it decides what a press puts on or takes off air. The last kind of button of phase 1, after [the press rules](press-rules.md),
[the board](board-rules.md) and [the clip rules](clip-rules.md). R2 (what a press holds) and R3 (just after a turn) hold here word for word. It stands on the
repair of #4862: an Out of the folder, or All out, pressed on any page stops what still waits.

Nothing new is sent. Take and Out are the folder's own, `take` and `out` of `src/control/folderPlayout.ts`, as its row, its pin and TAKE use them, with the Outs that its cues' own buttons send (F6). No new command,
server function, table or timer that sends.

## F1. Which folders

- **Play through** and **All together**, delays included, can be buttons.
- **One by one** cannot: each press would mean another cue. The list in Arrange shows such a folder with the words "One by one", and a press there says "… plays one by one, so each press of it would play another cue. Add its cues instead."
- A folder that is made One by one after it got a button keeps the button. While something of it is up it offers Out. Otherwise Take is greyed, and a press says why.
- An empty folder's Take is greyed: "This folder has no cues yet."

## F2. Where the facts come from

Each cue of the folder is asked what its own button would say (`buttonState`), so a folder never believes something of a cue that the cue's own button does not. Four facts
are the folder's: whether its own Take is still being sent (`running`), whether it owes a device its Out message (`owesOut`), whether such messages are on their way (`outsUnderWay`), and how many of its cues the last Take
missed (`takeMisses`). The words while it is up are the wording of its row (`folderAirWords`), counting only the cues
whose own button says they are up. The row counts at the press, so it can be ahead until the answers come.

## F3. What a folder's button offers

The first line that fits. *A cue* here is a graphic or a cue on a playout server; a device cue is never up.

| # | Facts | Offer | Word |
|---|---|---|---|
| 1 | The folder is gone | nothing | "This folder was removed" |
| 2 | A cue of it is surely on air | `out` | red, the row's words: "On air", "2 of 3 on air"; blue in a practice run |
| 3 | A cue of it was on air when last heard | `out` | the same words with a question mark, dark with a red edge |
| 4 | A cue of it is up and not on air (not published, a scene not on program, not confirmed) | `out` | as that cue's own button |
| 5 | Its Take is being sent, or a cue of it has a press out | `out` | "Sending" |
| 6 | A cue's Take got no answer | `out` | "No reply" |
| 7 | It owes a device its Out message | `out` | "Out owed" |
| 8 | Its Out messages are on their way | nothing; a press says "Its message is still being sent." | "Sending" |
| 9 | A cue of it was not read since the page opened | nothing; a press says "Still reading what is on air. All out works now." | "Checking" |
| 10 | A cue of it is "Unknown" or "Checking", or its graphic or file is gone from the show ("Unknown": it may still be up) | `take` | that word, never drawn as off |
| 11 | Its last Take missed a cue, and nothing of it is up | `take` | "Not taken", dark, as in the row |
| 12 | Everything else | `take` | "Off air" |

- A cue that is up by a press of its own counts, as in the row and the pin: Out takes the whole folder off. There is no second Take of a folder that is partly up.
- A button is red only once a cue is heard up. The row turns red at the press, before the answer, as it does for a single cue.
- "2 of 3" counts cues that can be on air. A light in the folder is not one of them, so two graphics and a light read "On air" once both graphics are up. The row says the same from now on; today it reads "2 OF 3 ON AIR" for good.
- A Play through folder's failed Take is kept as missed, as an All together folder's is, so that its row and button say "Not taken". It is the whole folder's: a Take of any cue in it ends it, and so does the folder's Out.
- Take is refused for what the pin's Play is refused for (`folderPlayRefusal`), and says it. Out is never greyed.
- Out of a folder from another page: this page knows of a run elsewhere only by what is up. Before anything is up its button says "Off air", and All out stops the run.

## F4. What a press holds

The folder, its kind and the list of its cues, with the offer and its turns. When somebody adds, removes or moves a cue between down and up, nothing is sent and the button says so.
Our sample name asks as it does for the pin.

## F5. What the button hears back

`take` and `out` answer what they came to: done, or the sentence that they put in the status line. The button shows it for 6 seconds.

- A Take counts as done when every cue went. Partly: the button's word is the count, and the sentence names what did not go.
- A Take that an Out ended says nothing.
- An answer that comes after a newer press of the button writes nothing.
- The status line gets each sentence once.

## F6. Out

The folder's own Out. It stops its own Take in the middle, takes off what is up, and lets no later part come on.

A cue can have an Out to offer that the folder's Out does not know of. This button offers it, so it sends it too: at the same press, and once, each such cue's **own button's Out**. They are:

- a graphic whose Take got no answer while another cue is marked there (press-rules R5, 'lost');
- a graphic that is heard up while a press of this page that replaces it has no answer;
- a cue on OBS, vMix or an OGraf server whose Take has no answer, however it was taken. The one that the folder's own run still waits for is left out: the run takes it off itself;
- a file that nobody claims (clip-rules C2 line 4), on the clip's own place or the folder's.

What the folder's Out handles itself is never sent twice, and one graphic or one place gets one Out however many cues of the folder ask for it. The answers of these count: "✓ Out" is said only when they went too. An Out left out because a cue
outside the folder is up on that graphic by now is no failure: it is said behind "✓ Out". A clip whose unclaimed file is on two places goes off one of them, and the other is named as still on. The row, the pin and TAKE send what they send today.

## F7. Arrange and Fill

- The list has the folders first, then the cues. The find box finds both.
- Fill puts the folder's own button first in its group, then its cues.
- A folder has no colour of its own in the rundown, so its button is plain until it gets one. Its name is the folder's.

## F8. Pins

The pin of a folder takes the same words: "2 of 3" while a part is on air, "Out owed" and "Not taken". For everybody, also in Operate, the dock and the phone page where they show pins.

## Failure cases

| Case of the plan | How it is met | Test |
|---|---|---|
| 14 one of three is up, or fails | F3 line 2: the row's own words | Node; browser |
| 10 the connection is lost | lines 3 and 10, never "Off air" | Node |
| 15 something comes on after another person's Out or All out | #4862; the button of the other page turns, and R3 holds a press on it for 0.7 s | Node; two pages on a published show |
| 15 after sleep or a lost connection | #4862 F5 and F7. A later part that was sent without a connection got no answer, so this page's button says "No reply" and offers Out until one press settles it, as a cue's own does | two pages on a published show |
| 1 and 19 a double click | R3 | Node; browser |
| 4 the folder is removed, renamed, or changes its cues or its kind | F1, F3 line 1, F4 | Node |
| 11 a cue's Take has no answer | line 6 and F6, also with another cue marked there | Node |
| 16 Out takes off the cue that somebody else put there | the cue's own Out judges it, as on its own button | Node |
| "✓ Out" while something stayed | F6 | Node |
| 17 a clip inside a Play through folder starts the next cue | the clip's own button is a direct Take; the folder's Take starts the folder and nothing after it | Node |
| 24 reload while it is on | line 9, then the reading | browser |
| Out during the delays | the rest never comes on | Node; browser; published |
| Device cues only | "Off air" after the Take when no message is owed, else "Out owed" | Node |

## A show on air when this is deployed

Nothing changes for a page with no buttons open. For everybody, a folder's pin says "2 of 3" in place of "On air" while a part of it is on air, and "Out owed" or "Not taken" in place of "Off air". A folder with a light
reads "ON AIR" in the rundown once all its graphics are up, and a Play through folder whose Take failed reads "NOT TAKEN" there.
