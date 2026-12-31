# Only when pressed: a cue outside the running order

The first part of step 2 in [the plan](spec.md). High risk: it decides what goes on air by itself.

The owner's rule: a cue made for a button is a normal cue that everybody sees in the rundown, and nothing but a press ever takes it. A folder at the end is no safety boundary, so the cue says it itself.

**The version that reads the mark goes out before the first one that sets it.** This part reads. No control in it sets the mark, so no show changes when it is released. Only a file that already has it (a pack) or a teammate on a later version can bring one in.

## P1. The mark

- `ShowCue.onlyPressed`, additive and optional. Read only through `src/model/onlyPressed.ts`. Absent is today's cue.
- A value that this version does not know counts as marked. Not going by itself is the safe way to be wrong.
- It goes with the cue: a copy, a duplicate, a pack, a downloaded control page, Undo and a merge of two people's edits keep it. It is one choice of its own in the rundown's history.

## P2. What passes the cue by

| What advances | With a marked cue |
|---|---|
| A timed end that takes the next cue | Looks past it to the next graphic cue in the order. With none, there is nothing to take, as after the last cue today. |
| A timed end armed before the cue was marked | The mark is read again when the time is up. The cue is not taken, and the page says why. The *Out* of the same end still goes. |
| *Play next* of a clip | Looks past it. |
| A clip run already handed to CasparCG or vMix | Goes on as handed over. The player has it, and the page cannot take one clip out of it. |
| The arrow keys, here and on a downloaded control page | Step over it, and over a folder that holds only such cues. A click still selects it, and the arrows then leave from there. |
| A folder's Take: All together, Play through, One by one | Takes the others. What would refuse the folder because of this cue does not. |
| A One by one folder's step | Does not take it, does not take it off, and does not move when it was taken by hand. |
| An OBS scene: a graphic that joins it on air at a publish, and its *Ready* | The scene's first cue that is not marked. A graphic with only marked cues there is never taken by the scene, and *Ready* leaves it as it is, up or off: while it is up, *Ready* asks for nothing else on its layer. Its file for a lost network starts off. |
| An agent's or a pack's added cues | What would be refused because a timed cue takes the next one is judged on the next cue of the order. |
| A page that opens with nothing selected | Selects the first cue of the order. A rundown with only marked cues selects its first one. |

- A folder with only marked cues has no Take: "Its cues go on air only when they are pressed."

## P3. What still takes it

- Its own Take after it was selected, its button, its shortcut, a panel key or a pin of that very cue, and an agent's take of it. All as today, with every check that they have.
- It takes nothing after it: its own timed end does its *Out*, never a next cue. A marked clip set to *Play next* is refused with the reason, as a last clip is today. A marked clip in a Play through folder plays alone, on its own place, and has no say in which player the folder plays on.

## P4. Off and counting

- *Out* of a folder and *All out* take it off like any other. A mark never keeps something on air.
- The cue does not make the folder itself count as taken. With only it up, the folder's *Take*, its pin and its button still take the folder, and *Out* is offered beside them. The folder's own button has one press at a time, so it says *Off air* and takes. A marked server cue never makes the folder wait for NoaCG Bridge.
- A folder's row shows ON AIR while the cue is up. In an All together folder it counts while it is up ("2 of 3"), and it is not missed while it is not.

## P5. A show on air when this is released

- Nothing changes: no cue has the mark. A page left open from before this version does not know the mark. When the mark is first set, by the next version, such a page would still take the cue at a timed end. That is why this part goes out first, by at least one release, and why the button's cue also stands last in the rundown.
- An older version that opens a pack keeps the cue and loses the mark. The export already drops a *Next* that would take another cue there than here.

## Failure cases, each with a test

1. The cue after a timed cue is marked: the one after it is taken.
2. Marked between the Take and the end: nothing is taken, the *Out* goes, the page says why.
3. The mark is taken off again before the end: the cue is taken, as it was armed.
4. Only marked cues follow: nothing to take.
5. *Play next* over a marked clip on the same place; a marked clip with *Play next*.
6. All together with a marked cue that shares a layer with another: goes, without it.
7. Play through with a marked graphic in the folder: goes. Loop does not come round to it.
8. One by one: the step skips it, leaves it up, and stays where it was after it is taken by hand.
9. A folder with only marked cues: no Take in any mode, on the page, from a panel and from an agent.
10. *Out* of the folder takes it off.
11. The page opens on the first cue of the order, also for the guard on a row that moved by itself. Arrows from the last cue of the order, from a marked cue, and with nothing selected.
12. A copy, a pack, Undo and a merge of two people's edits keep the mark. A value from a later version counts as marked.
13. A scene's join and its *Ready* with a marked first cue, and with only marked cues.
14. Only the marked cue of a folder is up: Take from the bar, a pin, the button and an agent takes the folder. Out takes all of it off.
15. The next cue is marked while its values are still being read: the *Out* waits for nothing.

Known and left: marking the cue at which a One by one folder stands makes the folder read its place from what is on air. Marking the clip that is playing in a Play through run makes the folder read as not up until its next clip starts.
