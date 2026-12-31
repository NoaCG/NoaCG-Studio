# Dashboard pages, phase 1 step 4: buttons for clips, sound, OBS and devices

For issue #4868. High risk class: it decides what a press puts on or takes off air. The third step of buttons after [the press rules](press-rules.md) and
[the board](board-rules.md): R2 (what a press holds) and R3 (just after a turn) hold here word for word. This page only adds what a button offers for the
other kinds of cue, and what its Out does. It stands on the repair of #4863 (an Out names its clip) in NoaCG Bridge 0.20.0.

Nothing new is sent. Take is the cue shortcut's own Take (`trigger-cue`), Out is the rundown's own Out, both through the page's own functions. No new command,
server function, table or timer that sends. NoaCG Bridge is not changed.

## C1. Where the facts come from

One module decides, `src/control/buttonPress.ts`, on facts from their owners:

- **What is on air** for a cue on a playout server: the page's own map (`serverPlayout.ownership`), which the pins and rows read too.
- **A Take with no answer**: `marks` of `src/control/serverTakesOut.ts` for CasparCG, OBS and vMix; for an OGraf server the place's own record of a Take on its way, which names
  the cue; for vMix also the Takes that All out still counts (`vmixUnsure`). `sending` until the answer, `unanswered` while it may still land. An OBS Take without an answer stops
  being "unanswered" after 30 s, since no reading names it.
- **Whether it was read**: `serverPlayout.sources` holds each source the page asks: `read`, `late` (read before; since then asking failed for 7 s, or nothing asks it any more) or `failed` (never read, and asking failed). One OGraf place that could not be read in a good answer counts as not read. Before the
  first answer nobody can tell Take from Out.
- `src/control/serverMember.ts` joins these for one cue, for its pin and its button.
- **A device's message**: the last send (`oscMarks`) and the owed Out message (`folderPlayout.owedOuts`).

## C2. What a button offers for a cue on a playout server

The first line that fits:

| # | Facts | Offer | Word |
|---|---|---|---|
| 1 | The cue is deleted, or the item it plays is gone from the show | nothing | "This cue was deleted" |
| 2 | A Take of this cue from this page is on its way | `out` | "Sending" |
| 3 | It is on air as the page last heard | `out` | "On air"; "On air?" when the Bridge or its source is not heard now, or the server did not confirm; "Not live" for an OBS source in a scene that is not on program |
| 4 | Its file is on its place and nobody says whose cue it is: the Bridge restarted, or another program took it | `out` | "On air?" |
| 5 | A Take of this cue from this page got no answer, and no reading has shown it | `out` | "No reply" |
| 6 | Its source has not been read since the page opened, and the page asks it | nothing | "Checking" |
| 7 | Its source was read before, and is `late` now | `take` | "Checking" |
| 8 | No Bridge answers this computer, the page does not ask this source, or it could never be read | `take` | "Unknown" |
| 9 | Its source reads and the cue is not there (its folder's place too, for a clip in a Play through folder) | `take` | "Off air" |

A refused Take is greyed and says why. An Out is never greyed.

- "On air" is red. A clip on a computer without NoaCG Bridge is "Unknown" and never drawn as off (failure case of D5).
- Publishing says nothing of these cues: they play through the Bridge whether or not the show is published.
- **A clip that a Play through folder is running** is one playback with its folder. Its word is "Folder on air", and the button says "Out takes the folder Opening off" in full. This differs
  from the plan's words "Out: folder", because the word on a button says what is on air, never what a press does. The page knows of the run only while its own record of it stands; after that
  the clip reads as any other, and Out still takes off what is there.
- The pins take their facts from the same function, so a pin and a button never say different things of one cue.

## C3. What Out does while its Take is out

New `src/control/serverCueOut.ts`, tested in Node. For **this cue only**:

1. A Take that has not left the page never leaves it (`mayLeave`). It ends as "was not sent: Out was pressed after it."
2. What is on air of the cue gets the rundown's own Out, which names the playback and the cue.
3. A Take that was sent to CasparCG gets an Out of its own at the place it went to, naming the cue. The Bridge runs one place's commands in the order they came, so it lands behind the Take.
   One Out for one place: the second is left out when the first was accepted there, as a folder's Out does.
   An OBS Out names nothing, so it waits for every Take still out on its source. It is not sent when its own Take was refused, when All out already cut it, or when a newer Take of any cue went on there: what was pressed last stays.
   An OGraf Out behind a Take that another cue's graphic was under waits for the answer too, and then names what that Take put up, or sends nothing. A newer Take on that place stays, as in OBS.
   A file with no name on the place of the clip's folder (C2 line 4) gets the Out there.
4. All out's cut is never used: it clears the layer whatever is on it.

A second Take of the cue is held back while the first is out (`serverTaking`), as today. An Out ends that hold, so a new press of Take is a new Take and goes behind the Out.
An Out that waits more than 9 s for a clip that is opening is answered "no reply" by the Bridge's own limit. It still stands in the queue, and the mark of the Take goes once the server took an Out behind it. After an Out with no answer the button keeps "No reply" and offers Out again.
All out leaves the word "Sending" on a clip that is opening until its Take is answered, since the cut goes behind it.

| System | Take | Out | Out while the Take is out | Heard by |
|---|---|---|---|---|
| CasparCG: clip, sound, picture | direct Take: only this file, on its own layer | names playback and cue; refused only when something else is known to be there. Its own fade out | the Out waits in the layer's queue behind the Take, by the cue's name. Not answered in 30 s: what the reading says | a reading twice a second while something is up, else every 3 s |
| CasparCG: template | the same | plays the template out | the same; it leaves a clip there alone | the same |
| vMix: clip, sound | direct Take on the player | names the playback on the player | waits its turn on the player, then names what that Take started. A lost answer: "No reply" until the next reading; Out says that it is not confirmed and All out works | a reading, as CasparCG |
| OBS: a graphic in a browser source | direct Take on its source | the source's own Out. It names no cue: when two cues use one source, Out of the one on air is the only one offered | the Out waits for the Take's answer, then goes unless the Take was refused | a reading of the scene |
| OGraf server | direct Take at its place | names its instance; the page's own record of the Take otherwise | the page's own rule for a place: a newer press there wins, and the Bridge runs the Out behind the Take. With two cues of one graphic, an Out for a Take that never left sends nothing unless its own cue is up, and an Out of the cue that is up names its instance, so the other cue's stays | a reading every 2 s, 10 s when nothing is up |

With a Bridge from before 0.20.0, Out works as the rundown's own does today: it stops what is on the layer.

## C4. Messages to a device, and OBS scenes

| Facts | Offer | Word |
|---|---|---|
| The message is being sent, either way | nothing; a press says "Its message is still being sent." | "Sending" |
| Its own Out message is owed | `out` | "Out owed", dark |
| Everything else | `take` | what the last Take came to on this page: "Sent 14:02", "Not sent", "No reply", "Failed"; before the first, no word |

- Never red and never "On air": nothing says what the lights do. The button says "Send" to a screen reader, where others say "Take".
- One press is one message. Nothing is sent again by itself.
- A message that a folder owes is the same message: the button offers Out, sends it once, and the folder does not send it again.
- An Out message that surely was not sent stays owed, for the button, the folder and All out alike, also one that went by itself because All out or an Out came while its Send was on its way. One with no answer may have gone and is not sent again.
- **An OBS scene** has a Take and never an Out: OBS changes to it and stays there. The same words.
- Kinds: OSC, HTTP, MIDI, Companion, OBS scene. One that this version cannot read cannot be a button, and Fill counts it.
- A locked cue's Take is refused with the reason, as its row's is.

## C5. Arrange and Fill

The list and Fill take every cue except those that this version cannot read. Fill keeps the rundown's order: a group for each folder with its cues, then the others.
A button for a folder itself comes in step 5; until then a folder's cues are buttons one by one.

## Failure cases

| Case of the plan | How it is met | Test |
|---|---|---|
| 18 Out of a clip stops another clip on the layer | C2 and #4863: the Out names its cue. In OBS an Out names nothing: it waits for the Take's answer | Node; the real CasparCG |
| Two cues of one graphic on an OGraf server: Out of one takes the other off | C3: decided at the press, or at the Take's answer | Node |
| Out in OBS, then another Take on the source before the first is answered | C3: the newer Take stays | Node |
| The Bridge was restarted while a clip is on | C2 line 4 | Node |
| A file takes more than 9 s, or more than 30 s, to open | C3: the Out stays in the Bridge's queue; the word follows the reading | Node; Windows |
| An Out message was refused | C4: it stays owed | Node |
| 25 the wrong clip was pressed and is still opening | C3 | Node; browser with the pretend Bridge; the real CasparCG |
| 26 a light was changed and its Out is owed | C4 | Node and browser |
| 10 the connection is lost | C2 lines 3 and 8: "On air?" or "Unknown", never "Off air" | Node |
| 24 the page was reloaded while a clip is on | C2 line 6, then the reading names the cue | Node and browser |
| Two people press Take of one clip | R2 and the reading twice a second. Inside that half second the clip starts again; written down, as today | written down |
| 15 a clip opening on one computer, All out on another | All out clears the layer in the queue behind the Take when both use one Bridge. With a Bridge on each computer the clip comes on after it, as today: the button then says "On air" and Out works | Node; written down |
| 17 a press starts the next clip | direct Take | Node |
| A clip where no Bridge answers | "Unknown", Take greyed with the reason | Node and browser |
| Out of a Take that waits its turn | C3.1 | Node |
| Out, then Take again at once | C3 | Node |
| two cues of one file | the mark names the cue, so only its own button is red | Node |
| All out while a button's Take is out | unchanged: All out stops every Take | Node |

## What a test on Windows must show

Tried on 29 December 2026 on Linux with this page, NoaCG Bridge 0.20.0, a real CasparCG 2.5.1 and a real OBS 32.0.4, by reading the server after every press:
Take and Out; a wrong clip over another, and its Out; Out of a file whose first bytes came after 6 s (nothing came on); a file that another program started ("On air?", and Out stops it);
another program's file in place of ours; a reload; a double click; in OBS two cues of one source, an Out behind a held Take, a scene off program, and a scene button. All right after one repair:
a show with nothing on CasparCG read "Checking" for good.

Still to try. These need Windows, or real devices. For each: the button's word, what is on the output, and how long it took.

1. **CasparCG on Windows.** Take and Out of a clip, a sound, a still and a template. A big clip (over 2 GB, or on a network disk): press Take, then Out before the first frame.
   Nothing may come on. The same with another clip on the layer: the other clip is gone or stays, but the wrong clip never shows.
2. **Two computers.** A clip taken on one: the other's button is red within a second. Out from the other. All out on one while the other's clip is opening.
3. **vMix.** Take and Out of a clip and a sound. Two clips on one player pressed quickly, then Out of the second before it starts. vMix closed while a clip is on: "On air?", and Out says why.
4. **OBS on Windows.** Take and Out of a browser source, with its scene on program and not. A scene button: the scene changes with its transition, and the button never offers Out.
5. **Lights.** An OSC cue with an Out message: Send, the desk changes, the button says "Out owed", a press sends the Out message once. The desk's network cable out: "Sent" is all OSC can say; an HTTP device says "Failed" or "Not sent".
6. **NoaCG Bridge stopped** in the middle of a clip: "On air?", never "Off air"; Out says why. Bridge started again: the word is right within some seconds.
7. **A touch screen**: a double press on a clip starts it once.
8. **An OGraf server**: Take and Out of a graphic; then two cues of one graphic, Take of the second and at once Out of the first, and the other way round.
9. **MIDI, HTTP and Companion**: a Send and its Out message each. With the Bridge stopped, Out of a light says why, the button keeps "Out owed", and a press after the Bridge is back sends it once.
10. **A file that opens slowly**, once over 9 s and once over 30 s (a slow network disk): Out while it opens. It must not come on, or must go off by itself.
11. **One Bridge for two computers, and a Bridge on each**: repeat 2 both ways. With two, a clip that opens on one can come on after the other's All out: its button must then say "On air".
12. **Play through folder**: "Folder on air" on the clip that plays, and Out takes the folder off.
13. **Reload the page while a clip is on**: "Checking", then "On air" within some seconds, and Out works.
14. **Two computers on one OBS source**: Take on one, Out on the other.

## A show on air when this is deployed

Nothing changes for a page that has no buttons open: the board opens only by its private address. Three things change for everybody, in Operate, the dock and
the phone page too where they show them.

**The words on the pin of a clip, and of a folder with clips:**

- "Sending" while the file opens, "Checking" until its source has been read, and "On air?" for a file on its place that nobody claims, each in place of "Off air".
- "No reply" after a Take that got no answer.
- "Unknown" in place of "Off air" when the source could never be read, or this page does not ask it.
- When the Bridge answers and the source has not been read for 7 s: "On air?" in place of "On air", and "Checking" in place of "Off air".
- "On air" and "Off air" without the doubt where the source is read though the page never asked for the Bridge's own status.
- A folder's pin can say "On air?" for a file that nobody claims while its Out is grey: Out goes by the cues known to be up. All out takes the file off.

**Out of a graphic on an OGraf server:** Out of one cue no longer takes another cue of the same graphic off. While another cue is on its way to that
place, Out of the cue that is up still goes, by the name of its playback; any other Out there is refused, with the reason. Behind a Take that was sent over another cue it waits for that Take's answer. Out of a Take that has not left yet stops it and says so.

**An Out message to a device that surely was not sent stays owed.** So Out of the cue and its folder stays offered, each All out sends it again, it outlives a reload, Undo and Redo
cannot remove the cue, and Practice does not start. When it can never go, because its device was removed from the show, that lasts until the device is
back, the cue or its Out message is changed and Out is pressed again, or the cue is deleted.
