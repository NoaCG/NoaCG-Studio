# Rules for buttons of Bitfocus Companion on a page

Step 4 in [the plan](spec.md). A press makes Companion move a camera, a mixer or a light, so it is high risk. What a press sends, and when it is refused, is the Companion cue's as it is today ([its spec](../companion-cues/spec.md) D3 to D7): NoaCG Bridge looks that the button is still the one that was picked, presses it once, and sends nothing again. Nothing here changes that.

## Rules

**B1. A button of Companion is a cue with a button.** The same record, the same folder *Buttons* and the same mark *Only when pressed* as every new button ([N2 to N6](new-button-rules.md)). So Undo, *Ask first*, a folder, a Stream Deck and the rundown treat it as they treat the others.

**B2. From Companion…** stands in Arrange's *New* where this computer has a paired Bridge, in place of *Companion cue*, which makes an empty one. It shows Companion's pages as they are, one at a time. A press chooses a button or lets go of it, and never presses it in Companion. Buttons of several pages can be chosen. *Add* makes them in the order they were chosen, as one write and one step to undo.
- It says which Companion it reads, and in words when that is the one on the Bridge's computer. The address is that of the show's last Companion cue, `127.0.0.1:8000` at first, which is the computer the Bridge runs on. It can be changed there for the buttons that are made now. Changing it lets go of what was chosen.
- While it is open and its tab is in view it reads the page again every second and a half. An answer for a page or an address that is not shown any more is dropped.
- What is chosen is the button that stood there then. The cue takes the name it had then, and a button that was renamed or swapped since is refused at its press, as any renamed one is. When the page has another name, another page stands there by now, so what was chosen on it is let go of, as is a button that is gone. A button without text is named by its place.

**B3. A button whose words change by themselves**, such as a clock, would be refused by the name check. One whose words changed twice or more in one view of its page is made with that check off, so its place and its page's name are checked. The picker says so before *Add*, with the name it was chosen by and what it says now. Once is no proof: somebody may be giving it its right name. One that was not found out so is refused, says *Renamed*, and its form has the tick for it.

**B4. What the button on the page says.** The name that it has in NoaCG. Under it, while nothing else is said:
- *No Companion*, *No button*, *Renamed* or *Device fault*, from the look every three seconds that the rundown's row uses, with the reason as its tooltip. An OBS scene's button says the same of its scene.
- Else the words Companion has on it now, where they are others than its name. They are Companion's and prove nothing about the device.
- A press that is on its way or was not sent says that first. *Sent* gives way at once to a warning that a press does nothing, and after a moment to the words of a button that changes by itself. With a *Device fault* the press goes, so *Sent* stays, in the warning's colour: a second press of a switch would undo the first.
Never red: red is for what NoaCG has on air.

**B5. A warning never stops a press.** The last look may be old. The Bridge looks again at the press and refuses there.

**B6. A Stream Deck** shows a warning on the button's key, and not Companion's changing words. A Companion button that presses the NoaCG key of its own button would press itself in a circle; the cue's help says so, as today.

**B7. Colour from Companion is not shown.** It comes only over a port that is off by default and that lets any program press any button. Nobody is asked to turn it on for this.

**B8. A computer without the Bridge** shows the button greyed with the reason it has today. A phone page does the same.

## Failure cases to test

1. Two buttons of two pages are chosen: two cues with their own places in the order they were chosen, one Undo takes both back, and nothing is pressed.
2. The words change twice while the picker is open: made without the name check, and a press goes. They change once, or two buttons are swapped, or another page comes to stand there: the check stays, or the choice goes.
3. A button is renamed or removed later: the warning, and a press that is refused with the reason and not repeated.
4. Companion stops: *No Companion*, the press is tried and refused. It comes back: the words return by themselves.
5. The address is changed while an answer for the old one is on its way: that answer is not shown.
6. A press whose answer is lost: *No reply*, and nothing is sent again.
7. An older version of the page opens the show: an ordinary Companion cue.
