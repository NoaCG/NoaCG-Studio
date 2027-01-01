# Step 6: moving buttons by dragging

The rules of the sixth step of [the plan](spec.md). A drag is another way to make the edits of [Arrange](board-rules.md) B5, and has nothing else of its own.

## G1. What can be dragged

- A button, by any part of it. A group, by its name.
- Only while Arrange is on. On a board that sends, a finger that moves is a press as before ([press rules](press-rules.md)).
- Everything a drag does can be done without one: *Left*, *Right*, *Earlier*, *Later*, *Move to page*, and *Move to group*, which comes with this step.

## G2. How it starts

- Mouse: down and 6 px away. Less is a press, which chooses.
- Finger or pen: held still for a quarter of a second. One that moves before that scrolls the page. Held and let go without moving is a press. While the page still glides from a scroll, a finger put down stops it and cannot drag.
- One finger. A second one down anywhere ends the drag, and nothing moves. What that one presses goes.

## G3. While it lasts

- Nothing on the board moves. The dragged one is dimmed, its name goes with the pointer, and a line shows where it would land. Without a line nothing would change.
- The name with the pointer is never red: it does not follow what is on air.
- A button lands in a group, before or after the button nearest in that row. A group lands before or after a group of the page.
- Held over ‹ or › for 0.6 seconds, the page turns, and goes on turning while it is held there. Page Up and Page Down turn it too.
- Near the top or bottom edge the page scrolls.
- TAKE, Out, All out and the keys work as always. What was pressed or dragged keeps no focus, so Space stays TAKE's.

## G4. How it ends

- Let go on a line: one edit on the newest saved pages, one step of Undo. The moved thing keeps its id, colour and size.
- What it would have landed before is gone meanwhile: it lands last in that group or page. Its group, its page or the thing itself is gone: nothing changes and the status line says so.
- Let go anywhere else, Escape, a cancelled pointer, the window losing the focus, a hidden tab, Arrange ending or the board going away: nothing changes.
- The click that the browser makes at the end of a drag is nobody's press. It chooses nothing, and after Arrange has ended under the finger it sends nothing.
  Only a click on the board is held back so: never one on TAKE, Out or All out.
- An end that the page does not hear (the window was left with the mouse down): the next move or press of that mouse ends the drag, and that press goes.

## Failure cases of this step

| Case of the plan | How it is met | Test |
|---|---|---|
| 3 a drag ends as a press | G1, G4 last line | browser |
| 5 somebody else changes the page during a drag | G4 | Node |
| 12 two people move the same button | the merge: it is there once, where it was saved first | Node (step 1) |
| 13 Arrange is left while a finger drags | G4 | browser |
| A drag that was never seen to end holds back All out or TAKE | G4 | browser |
| A finger that scrolls takes a button along | G2 | browser |

## A show on air when this is deployed

Nothing is sent and nothing on an output changes. Arrange shows only on a production that somebody added the dashboard to.
