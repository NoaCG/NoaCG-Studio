# OBS scene cues - change the scene in OBS from the rundown, with a stinger

## Problem and authority

A stinger made in NoaCG can be added to OBS as a transition, but the person who runs the rundown has
to change the scene in OBS itself, or through a Companion button. Until now NoaCG Bridge never changes
what OBS has on program (`docs/work-specs/bridge-obs-adapter/spec.md`, "Never sent by the adapter").

Authority: owner decision of 2026-12-26. NoaCG Bridge may start stingers and change scenes in OBS, only
from a cue made for it. Every other mixer goes through Companion.

## The rule this changes

Before: "NoaCG never changes what OBS has on program; the operator cuts scenes."

Now: NoaCG changes the scene in OBS only when a person takes an **OBS scene cue**. It is the one kind of
cue made for it, nobody has one until they add it, and it names its scene. No other press does it: not
Take, Update, Next, Out, Put on air, Take off, All out, connecting or reconnecting. The Bridge's `/act`
still cannot. NoaCG never adds, edits or removes a scene or a transition in OBS, and never changes which
transition OBS itself has selected.

## Facts this rests on (measured on OBS 32.2.2, Linux, obs-websocket 5)

- A scene has a transition of its own in OBS ("Transition Override"). Set it, change the program scene,
  set it back: 1 to 9 ms for all, the named transition plays whole, and the next change made in OBS uses
  the person's own transition. The same in normal and Studio Mode. OBS's selected transition is never
  touched.
- **A second scene change while a transition runs leaves OBS wrong.** OBS reports one scene on program
  and shows the other, until the next change. In normal mode the stinger is also cut short.
- `GetCurrentSceneTransitionCursor` tells only about OBS's selected transition (1 when idle, also in a
  fresh OBS). A scene's own transition does not move it. The events `SceneTransitionStarted` and
  `SceneTransitionEnded` tell about both, with the transition's name.
- When one transition cuts another short in normal mode, the end of the first is told before the start of
  the second, and the end of the second is never told.
- In normal mode a change to the scene that is already on program can give a start with no end.
- A transition that is not a stinger takes 300 ms as a scene's own unless a duration is set with it. OBS
  tells its own duration only while the selected transition has one.
- In Studio Mode with OBS's "Swap Preview/Program Scenes After Transitioning" on, the scene that leaves
  program becomes the preview, as after OBS's own Transition button.

## Derived decisions (this spec's, revertible)

- **D1. A fifth control cue.** `control: { v: 1, kind: 'obs-scene', scene, transition }`. An older build
  keeps a kind it does not know unchanged, shows it as read-only and refuses its Take. The rules of
  `docs/work-specs/osc-control-cues/spec.md` D3, D7 and D9 hold: one press sends once under one send id,
  nothing is resent, no on-air layer, no Out.
  The rundown calls it **OBS scene change**, because a folder can already be marked as an OBS scene.
- **D2. The transition is one that is already in OBS**, by name: a stinger the person added once, Cut,
  Fade. Empty means "as set in OBS", and then only the scene is changed. NoaCG does not send a stinger's
  file or its cut point: OBS needs about half a second between them and the change, and a person sets
  them once.
- **D3. The Bridge looks, then changes.** Missing scene or transition: refused, nothing sent. Scene
  already on program: nothing sent, and the answer says so. A transition still running, or a hand on the
  transition bar: refused. Presses are carried out one at a time.
- **D4. What it changes is put back**, also after a refusal or a lost answer. If that fails, the answer
  says which transition stayed on the scene, so that a person can set it back. A scene whose own
  transition is no longer in OBS ends with none: OBS plays its selected one either way.
- **D5. A running transition** is one whose start was heard and whose end was not. It stops counting
  when OBS's own cursor says the selected transition has finished, and after 20 seconds in any case, so
  that a start without an end cannot hold a cue up for long.
- **D6. Live state is a warning, never a block.** While its page is visible, a paired browser whose
  production has such cues asks the Bridge every three seconds. A row wears NO OBS, NO SCENE or
  NO TRANSITION. Only a cue without a scene, or a browser with no paired Bridge, refuses a Take before
  the press, so in an All together folder the graphic still goes up.
  Two OBS scene changes in one All together folder refuse its Take, because the later one would decide
  what is on program.
- **D7. What "Sent" means:** OBS accepted the change.
- **D8. A Bridge that cannot do it** does not list `obs-scenes` on `/health`, and the page says that the
  Bridge must be updated.

## Behaviour

### AC-1: The Bridge changes the scene once, with the cue's transition

Normal and Studio Mode: one press is one change, the named transition plays, the scene's own transition
is afterwards what it was, and OBS's selected transition is unchanged. A repeated send id changes
nothing. Layer: Bridge Node tests against the fake OBS; 20 recorded changes on a real OBS.

### AC-2: A press that cannot be carried out changes nothing

Missing scene, missing transition, a running transition, OBS switching scene collections, OBS away: no
change, and the reason. A change whose answer is lost is uncertain and is not sent again. Layer: Node
tests; a running transition also on a real OBS.

### AC-3: Nothing else changes a scene

The adapter's other verbs, `/status`, `/connect`, `/state` and `/list` never send
`SetCurrentProgramScene` or a transition request. Layer: the guard over every test in
`cli/test/obs.test.mjs`.

### AC-4: The rundown

+ Add, OBS scene change, choose a scene and a transition, Take: exactly one request. Save and
reload keep it; undo, duplicate and copy are those of every control cue. Each warning of D6 comes and goes and blocks nothing. A page that is hidden,
unpaired or without such a cue asks nothing. Layer: a journey in the production page's E2E file with the
fake Bridge; Node tests.

### AC-5: Practice, and older and newer versions

A practice page lists what would be sent and sends nothing. A build without this kind keeps the cue byte
for byte. Layer: Node tests.

## Non-goals

Preview scenes, a transition bar, adding a stinger to OBS, changing its file, starting a recording or a
stream, OBS on another computer, setting such a cue up by command.

## Risks

- A person who clicks in OBS in the few milliseconds of a press can still change scenes at the same time.
- If the Bridge or OBS stops between the change and the putting back, the scene keeps the cue's
  transition as its own.
- A Bridge that connects while a scene's own transition is running did not hear it start, so a press
  within that one transition is not refused.
