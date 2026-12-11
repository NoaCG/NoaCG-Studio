# Showcase: three graphics inside today's contract (AC-8)

Made on 2026-12-12 with `@noacg/cli` 0.13.0 as built from this repository, before it was on npm.
Each graphic was made by a fresh agent session that was given one paragraph describing the
graphic, the CLI and the instruction to follow `noacg docs skill`. None was told how to build
it. Each worked in an empty folder outside this repository, with no account and no save.

This went ahead of the spec's own gate ("the owner decides after phase 3"): the session was
running unattended with the instruction to keep going until done, and the showcase doubles as a
real-use test of the loop. The owner can still decide that phase 4 is not wanted as written; the
only product change that came out of it is the slider fix named below. The owner's verdict on
how the graphics look is not recorded here and is still open.

## The three graphics

| Graphic | What it presses on | `validate` | Frames |
|---|---|---|---|
| `holding-slate/` "Open Studio Live" | A continuous loop: light ribbons that never return to a start point | 0 errors, 0 warnings | `on-air.jpg` |
| `matchup-card/` Arsenal v Newcastle United | Depth through CSS 3D: panels swing shut like doors, a badge sits in front, tiles stand up | 0 errors, 0 warnings | `on-air.jpg`, `entrance-350ms.jpg` |
| `quiz-question/` | A multi-step sequence with six operator buttons: four answers by Next, Lock A to D, Reveal, Reset | 0 errors, 0 warnings | `locked.jpg`, `reveal-wrong.jpg` |

Each folder holds the authored sources (`<slug>.html`, `css/template.css`, `js/template.js`) and
the full text of its last `validate` run. The generated half of each package and its fonts are
left out: `noacg validate` writes them again from these sources (the fonts with `noacg fonts
add`, or by scaffolding with the same `--font`: Manrope, Saira and Archivo).

How each was done:

- **Holding slate.** A hand-written 2D canvas outside the animation data, drawn only while on
  air. Four ribbons, each a sum of sine waves whose 21 periods are distinct primes from 29 to
  149 seconds, so no two moments twenty minutes apart look alike. The canvas is 320 by 360
  and CSS stretches it to the frame. An Update changes the text and the ribbons do not restart.
- **Match-up card.** Each row sits in a full-frame plane with the same `perspective`, so
  everything shares one vanishing point. The team panels are real slabs (`preserve-3d`, a front
  face and an edge face) hinged on their outer edges. Lighting is hand-keyed overlays: the edge
  catches the team colour while the panel is turned, and a light band crosses each face as it
  settles.
- **Quiz question.** A state machine with a default path (question, four answers, reveal) and
  two states off it (locked, answers open). Lock, Reveal and Reset are custom events with
  arrows only from the states where they make sense, so the panel greys them out elsewhere. The
  wrong answer shakes while the board holds still, then the right one lights.

## Frame rate

`validate` reports no frame rate and no frame times, in its text or its JSON, so each graphic
was measured with `frame-rate.mjs` beside this note: the package's own HTML at 1920 by 1080 in
headless Chrome, the time between animation frames recorded while each press plays. Bench
machine: Windows 10, an RTX 3080. This headless Chrome paces at 55.6 frames a second (18 ms), so
55.6 means every frame was on time.

| Graphic | Press | Frames a second | Longest frame | Same with the processor slowed 4 times |
|---|---|---|---|---|
| Holding slate | first Take (2 s) | 51.6 | 162 ms (one frame) | 51.1, 180 ms |
| | on air (6 s) | 55.7 | 18.6 ms | 55.6, 18.1 ms |
| | Out | 55.6 | 18.1 ms | 55.5, 18.5 ms |
| | second Take | 55.6 | 18.1 ms | 55.6, 18.1 ms |
| Match-up card | first Take (2 s) | 55.6 | 18.1 ms | 55.6, 18.1 ms |
| | on air (2 s) | 55.6 | 18.1 ms | 55.6, 18.1 ms |
| | Out | 55.5 | 19.4 ms | 55.1, 25.3 ms |
| Quiz question | Take | 55.4 | 34.8 ms (one frame) | 52.9, 54 ms |
| | each Next, Lock, Reset, Out | 55.5 to 55.6 | 18.1 to 19.3 ms | 54.7 to 55.7, up to 31.6 ms |
| | Reveal (2.5 s) | 53.2 | 90 ms (two frames) | 52.7, 90 ms |

The holding slate's own run also held for twenty minutes: every minute between 55.45 and 55.72
frames a second, no frame over 20 ms after the first minute, memory flat. With no graphics
card at all it dropped to 23 frames a second when the processor was also slowed 4 times.

Not measured: any real playout engine (CasparCG, OBS, vMix). These numbers say the graphics are
light enough for a current Chromium, not that an older engine plays them.

## Walls

### Would have needed WebGL

1. **Shading per pixel.** The slate's ribbons were meant to be full resolution, to curl and
   overlap with depth, with a thin bright fold and a soft bloom. In 2D canvas every ribbon is
   about 320 column blits per picture. The first version (960 by 540, every frame) cost 2.7 ms
   of script a frame and fell to 8 frames a second on a slowed machine with no graphics card.
   Holding the frame rate meant about one eighteenth of the pixels and 30 pictures a second, which
   leaves ribbons that have one height per column: no curls, no vertical ribbons, no fold
   thinner than about 5 px, no bloom.
2. **A light model for 3D surfaces.** The match-up card's lighting is overlays keyed by hand,
   once for the entrance and once for the exit. Change the swing and the light does not follow.
   A highlight that follows the angle, and one part casting a shadow on another, need a shader.
   The badge's shadow is a gradient placed by hand on each panel.
3. **Blur and fades inside a 3D scene.** `opacity` below 1, `overflow: hidden` and `filter`
   each flatten `preserve-3d`. Rows cannot share one scene and fade on their own, parts do not
   sort by depth against each other, and depth of field or motion blur on a 3D part is out.

None of the three needed a library. The quiz graphic met no rendering wall at all.

### Not WebGL: the contract, the checks and the docs

Each of these was reproduced by the run that reports it. They are proposed as issues; none is
filed.

4. **Nothing measures the frame rate.** The contract says motion must hold it, and `validate`
   passed the match-up card both while its first Take dropped five to seven frames of 180 to
   270 ms and after that was cured. A graphic's first Take after load is where the long frame
   is (see the slate's 162 ms above): every surface costs a slow frame the first time it is
   drawn, and the root has to be invisible before play. The match-up card works around it by
   drawing itself posed at an opacity of 0.004 for about 24 frames after load.
5. **A button's value does not reach a foreign OGraf host.** The manifest puts a custom
   button's `set` under `v_noacg.set`; a plain OGraf host sends the action with an empty
   payload, so "Lock A" there enters Locked with nothing locked. The quiz graphic reads the
   event's name instead.
6. **`coverage` cannot see a button that is live only in some states.** It presses every event
   from the settled Take. All six quiz buttons were reported as "shows no change on screen" and
   the command exits 1, while its own `coverage.json` shows the machine never moved.
7. **`validate` stops its state walk at three presses.** "Declared states the walk did not
   reach: Answer D, Revealed, Locked, Answers open" are the states the quiz graphic is about.
   The stress frame shows only the Take state, so the four answers are never in it.
8. **Next and Reveal are one verb.** The contract wants every state the show needs to be
   reachable by Next, so one Next too many spoils the answer. There is no way to say "a button
   on NoaCG's panel, Next only on a host that has nothing else".
9. **Keyframe data takes numbers only.** A swing angle or a start depth cannot be a `:root`
   value, so it cannot be on the Tune tab. The data form has no mirror or stagger either: two
   panels and three tiles came to about 25 tracks kept by hand.
10. **`screenshot --at` past about 90 seconds** ends in a raw browser error ("Target page,
    context or browser has been closed") after a minute and a half. Minute twenty of a
    twenty-minute loop cannot be shown.
11. **The generated OGraf manifest names layer 2** (`v_spx.playlayer`, `webplayout`) where the
    graphic's own definition and its README say 7.
12. **`validate` rewrites `js/template.js`** when its data is compact ("normalized to the
    package layout") without saying what it changed.
13. **A contrast warning from the middle of a colour transition.** The bench sampled white text
    on green 0.08 s into a 0.16 s change, a pairing that never rests on screen.

### What the skill and the docs do not say

- Nothing on 3D: that `rotationX`, `rotationY` and `z` work in the data form, or what flattens
  a 3D scene.
- Nothing on continuous motion: `loops` is named only in a comment in the scaffolded
  `template.js`, and there is no word on where a hand-written canvas loop may live, how it
  should start and stop, or that the screenshot tools drive their own clock.
- Nothing on a full-frame opaque graphic; the contract describes transparent overlays only.
- That each hop of a default path needs its own arrow (the first `validate` said "default path
  is not connected" four times), what the step keys `reveals`, `hides`, `spans` and `dynamics`
  do, and that Next from a state off the path needs an arrow with the event `next`.
- `--screenshots ./shots` is one fixed name. Three graphics side by side in one folder wrote
  over each other's frames, and one run opened another graphic's frame as its own.
- A list field scaffolded with `:lines` prints its raw text; the hidden holder pattern is shown
  only for `hidden` fields.
- The slug comes from the name (`match_up_card.html` inside `matchup-card/`), and renaming the
  class prefix also needs `NOACG_ANIM.root` changed.

### The preview and the Tune tab (this project's own work)

- All three graphics played in the real preview page, with their generated panels, in sandboxed
  frames. The quiz graphic's custom buttons grey out and come back with its state, and a
  selection made in one page showed in a second.
- 17, 19 and 20 `:root` values each got a control. The reference file's "five to ten" was
  too few for a graphic like these.
- **A small value got a slider too coarse to use.** `0.035` was offered 0 to 2 in steps of 0.01,
  and a letter-spacing of `-0.02em` was offered -4 to 4. Fixed in this change: a value under 0.1
  gets a slider of its own size (0 to 0.2 in steps of 0.001 for both).
- A slider can be dragged to 0 where 0 breaks the graphic (a perspective depth, a scale). Undo
  brings it back. Left as it is.
- With seven fields the generated panel's Play, Stop, Update and Next are below the fold in a
  pane-sized window. That is the generated panel's layout, not the preview's.
- `--json` on `preview status` and on `validate` prints the human summary on the error stream,
  so `2>&1` into a file gives JSON followed by text. This is the CLI's convention; an agent that
  captures both streams trips on it.

## What this says about an advanced tier (AC-9)

There is a real gap, and it is narrow: shading computed per pixel. It showed up as soft light
that could not be drawn at full resolution, and as 3D surfaces that cannot be lit. Everything
else these graphics wanted, including the depth, the continuous motion and the whole operator
sequence, was within today's contract. The larger share of the friction was not about
rendering at all: the frame rate that nothing measures, and steps and buttons that the checks
cannot walk. The design note is `../../advanced-tier.md`.
