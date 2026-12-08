# src/templates/frames - chrome around a HOLE

## frames/ - chrome around a HOLE

fr01…fr18 (prefix 'frame', type 'frame', SELF-ASSEMBLED like infographics: the
DESIGN owns its fields, because a frame's field count follows its camera count - 2 lines for
one camera, 4 for a two-up) + framePresets.ts (frame-draw / frame-fade / frame-slide). The one
category that is not a panel of words: it is chrome around a HOLE, so `.frame-window`
interiors stay transparent, the stage is `pointer-events: none`, and every design states its
window rectangles in 1080p design px in its own header (that geometry IS the contract with the
switcher). A split design repeats `.frame-window` / `.frame-plate` so ONE preset drives one
camera or four - the trade is that a repeated class is not a unique selector, so an individual
window is not a registry part (root, stage and every text line are).

fr16 "Speech Bubble", fr17 "Film Strip" and fr18 "Round Cam" carry their OWN motion on top of the
preset bank through `defineFrameVariant`'s refine, using `lowerThirds/designMotion.ts` the way
lt71 and lt72 do: the refine replaces the preset's `.frame-window` and `.frame-plate` tracks,
keeps the stage's (`.frame-box`) Enter tracks on their own clock, drops its Out track so a
fading stage never hides the design's own exit, and delays its line tracks. fr16 and fr17 skip it for
`frame-fade`, whose promise is a dissolve with nothing moving. fr18 runs it for every preset and
drops the stage's tracks too: its plate masks a LIVE square source, so it never fades or moves
(a fading plate shows the source's corners on air; `e2e/full-frame-offering.spec.ts` samples the
plate's corner mid-entrance and mid-exit for every preset). Every part a refine animates rests
visible in CSS, so a preset swapped later leaves a correct still frame. A window that is not a
rectangle keeps the switcher's rectangular source covered: fr16's square-cut rim sits outside
the source, and fr18 paints a plate over its square source with the round aperture cut out by
an even-odd `clip-path` polygon, so `.frame-window` itself (the ring) is never filled.
