# Footprint stability: the STAGE contract

Which graphics may change size with the operator's text, and which may not. The binding summary
lives in `src/templates/AGENTS.md`; this file carries the reasoning and the measurements behind
it, so the area contract stays inside its size budget.


`width: fit-content` (DESIGN_LANGUAGE §5) is the catalog's default and is only HALF right. On a
NAMEPLATE it is the broadcast convention - a strap cut to the guest's name. On a BOARD it is a
defect: the same panel is back all evening with different content, and an audience reads a
graphic that re-sizes itself as a broken one, however correct each frame is.

**The families.** HUG keeps `fit-content`: lower-third, corner-bug, end-credits,
imported-design, and the already-full-frame frame / transition / versus. Ticker too - its strip
is `width: 100%` and what grows is the scrolling track, which is the crawl working. FIXED
declares a stage: every other category. Decided 2026-08-20, with the overflow
answer - inside a stage text WRAPS first, then SHRINKS to the type floor, never widens the box.

**The width is fixed; the height is what the words need, up to the drawn room.** Decided by Mirko
2026-12-29, quizzes included. It replaces the part of the 2026-08-20 decision that held the height
too. A panel is as tall as its current text needs, it grows up to the rows of the design's own
example text, and past that the text gets smaller. Only at the smallest text size, or with more list
rows than the example, does it grow further. A text with as many rows as the example looks as the
example does, and a line left empty closes up. The panel keeps its anchor and moves in the same frame
as the words.

**Two kinds of panel keep their height** (`stageSteady` in stageFit.ts): a strip that is on air all
match (`data-stage-strip`), and the eight results tables with a Final press (st, tt). The press adds
FINAL to the heading, which can then need one row more, and the table would jump by it. Pressed
through on every staged design, no other panel moved at a press where the held height used to hide
it. A question list could, when its live row turns bold and its words no longer fit the row.

**The mechanism.** `stageBoxCss` (shared/base.ts) emits the width, the `--stage-width` marker,
`box-sizing` and where the slack goes; `stageExtraJs` (shared/stageFit.ts) emits the runtime that
holds each line to the rows its design was drawn for. A design declares `stageWidth` (px at
1080p) and gets both; omit it and the output is byte-identical to before.
`scripts/footprint-stability-sweep.mjs` is the instrument for both axes (a height that is lower with
short text is the contract, a taller one is not), `e2e/catalog/footprint-stability.spec.ts`
the gate for the width - it selects on the marker, never a list, so a category is covered the day
it flips. `e2e/stage-fit-determinism.spec.ts` holds the height: the same words give the same panel.

**The stage fit is the OPERATOR's, never the design's own words.** The size in the CSS is the size
that airs at the design's own sample, and only text typed PAST that sample shrinks - so the STAGE
puts no floor under a design's `line-height`.

**A LINE MASK still does, and that is a different mechanism.** Every masked line sits in a
`.<prefix>-mask` with `overflow: hidden` sized to the line box, while the face's glyph box is
~1.2em whatever line-height says - so a tighter leading pushes letters out of the MASK even though
nothing pushes the panel. Measured on lt64 at 1.05: the name is clipped 4px on y, and
`scripts/overflow-sweep.mjs` reports it as a regression while `stage-fit-sweep` reports it clean.
Two instruments, two mechanisms; a design whose line-height is pinned should say which one pins it.
`scripts/stage-fit-sweep.mjs` renders every staged design at its default content and compares each
line's declared size (computed, so `--scale` and `--type-scale` are already folded in) against the
size it actually ships at; `e2e/catalog/stage-fit-honesty.spec.ts` is the gate, at 1% tolerance.

That was NOT true until 2026-08-23, and the two ways it failed are both worth knowing, because
neither is visible in the source and every gate here was green through both.

- **A LINE BOX IS NOT A CONTENT BOX.** The reserve was `getBoundingClientRect().height`
  (font-size x line-height); the shrink test read `scrollHeight`, which is the face's own glyph
  box - about 1.2em whatever line-height says, and per face: Archivo 1.03, Inter 1.14, Space
  Grotesk 1.17, Manrope 1.24, Oswald 1.29, Saira 1.35. Comparing the two meant any line whose
  declared line-height sat under its face's content ratio reported `tallBy > 1` at the design's
  OWN default text and was shrunk by `sqrt(1/tallBy)`, permanently, at load, with no operator
  input. Measured over the registry: **200 of 290 staged designs, 457 of 459 shrunk lines, worst
  -23%** - ig31 declaring 103px and airing 79px. The cliff is the FACE's ratio, so `grep
  line-height` is a suspect list and never a finding. **The fix is a second calibrated number:**
  `data-stage-fill` records what the design's own sample actually filled, the reserve stays the
  line box (that is what holds the panel, and it is still a `height`), and the excess is measured
  against the larger of the two. A sample fits itself by definition; only the operator's text
  past it shrinks. A row the design never showed us is left alone while it is one row
  that fits, and otherwise gets one row's height and content height read off that row with its wrapping
  held. A per-face probe used to answer instead, and it returned half the glyph box, so every
  rebuilt row shrank at the first Update on air (#4190, 54 designs).
- **A PAINTED BACKDROP IS NOT THE TEXT.** The width axis read `scrollWidth`, and a design's slab
  is often a pseudo-element that overhangs on purpose - ss02's chip and headline both lean
  `skewX(-8deg)`, which counts towards scrollable overflow. So a 16px lean on a 920px row read as
  the headline running out of its box: **92px shipped at 66px** at the design's own words. The
  width test now measures a `Range` over the element's own text nodes against its content box, so
  the widest ROW is compared and painted decoration is not. Take the content box from the RECT,
  not `clientWidth`: the latter is rounded to whole pixels and the text width beside it is not,
  which is half a pixel of phantom overflow and left seventeen designs just past the fit's 0.5%
  tolerance on nothing at all.

Five more readings, binding on anyone extending this:

- **…AND NEVER A HEIGHT ON A MULTI-COLUMN BLOCK.** A definite height is what tells a multicol
  container to stop balancing: it fills column one to that height, then column two, then lays the
  rest out in OVERFLOW COLUMNS to the RIGHT, past its own box - where the design's reveal mask
  (`overflow: hidden`) hides them. The words do not bleed a hair past the bottom where somebody
  would see it; they vanish, with the graphic looking finished. Both of the fit's probes call it
  a fit while it happens: `scrollHeight` sees no vertical overflow because there genuinely is
  none, and the Range it measures the width with returns LINE BOXES, each one sitting inside a
  column and so narrower than the box it is spilling out of. So the height is simply not pinned
  there - which is also what the shrink lever needs, because an indefinite height makes the
  overflow vertical again and the ordinary square-root pass handles it. card80's two-column
  standfirst is the catalog's only multicol today; it settled 0.25px inside its reserve at its own
  sample, so one renderer opened a third column where another did not (issue #36) and the nightly
  overflow sweep reported `.info-card-mask:x`. The gate is
  `e2e/catalog/multicol-containment.spec.ts`, and it calibrates BEFORE it types: drive `update()`
  before the webfont swap and the runtime takes its reserve from the long copy instead, everything
  fits by construction, and the gate passes on a build that is losing words.
- **THE RESERVE IS A HEIGHT, NEVER A MAX-HEIGHT, WHILE THE TEXT IS FITTED.** Every fit starts from
  the full drawn room (`stageStartFull`), empty lines included, or the text before this one would
  decide how this one fits. Only afterwards do the lines at their drawn size and the empty ones let
  their height go (`stageGiveRowsBack`), and only when the panel gets lower by more than 10px: a
  rebuilt row differs from the drawn one by up to 6. A line that had to get smaller keeps its room.
- **A LINE THE DESIGN NEVER SHOWED US IS ONE ROW.** A poll's options, a standings row and a
  queue entry are BUILT by the design's runtime and replaced wholesale on every update, so
  anything remembered on them is gone and re-measuring takes the reserve from the operator's
  value instead of the design's. After calibration, a new leaf gets one row - which is what a
  board does with a long club name: keep the row, shrink the name. `play()` builds the rows again, so
  it fits them again too: what the Take shows is what the next Update shows. The panel holds its own measured height
  during the fit too, so a reflow the line fit never saw cannot make it taller.

- **MEASURE BOTH AXES.** A `min-width` floor does not stabilise a board, it changes which
  dimension moves. qz01 is pinned at 1080px wide at every length - the floor makes the abspos
  root shrink-wrap to exactly the floor, so `fit-content` has no room to grow into - and the text
  wraps and makes it 26% TALLER. A width-only sweep called it clean.
- **A NULL BOX IS NOT A STABLE BOX.** A full-frame design has no plate under the sweep's 95% rule
  and often no `-box`, so the verdict must come from the boxes actually MEASURED. And a rect is
  LAYOUT, not paint: a clipped row still returns its full box, so the sweep cuts every rect by its
  clipping ancestors or a panel holding its height perfectly reads as still growing.
- **THE STAGE IS THE DESIGN'S NUMBER, NEVER THE CATEGORY CAP** (identical slabs), **and never its
  own SAMPLE either** - tried: at 505px sb03 clipped "MANCHESTER UNITED" to "MANC". Size it for
  the longest content it will really carry; short content leaves reserved void, the strap floor
  one level up.
- **WHERE THE SLACK GOES IS PART OF THE FIX.** It falls where the anchor already reads, so panel
  edges stop moving without the words moving instead. **A box that paints edge-to-edge furniture
  needs its text cells to absorb the slack too**: sb23's accent rule is `left:0;right:0`, so a
  stage wider than its cells left a hairline in empty space until the club cells took `flex: 1 1 0`.

Nine categories are stable on both axes; what remains is an inner element growing inside a fixed
panel, which is this same fix one level down.


## The text-size ladder is an AXIS, and every instrument measured one step of it

`--type-scale` is the operator's text-size knob (S/M/L = 0.85/1/1.2, `TYPE_SIZE_STEPS` in
`src/model/styleVocabulary.ts`), and **only `font-size` consumes it**. So a design that sizes a BOX
off the same variable while its padding stays fixed - or the reverse, a box on `--scale` alone
holding text that grows with `--type-scale` - changes SHAPE as the operator moves that knob, and it
can fit at M and clip at S or L. The alerts flag was the first one caught, by arithmetic rather than
by measurement: its `min-width` followed `--type-scale` and its padding did not, so it sat ~2px over
its box at M and ~7px at S, and nothing could see the S half because every instrument rendered M.

`scripts/stage-fit-sweep.mjs`, `scripts/type-floor.mjs` and `scripts/overflow-sweep.mjs` all take
`--type-scale s|m|l` now. The step goes through `create()`, the wizard's own path - not a CSS
override on the finished document, which would also move type in an imported design that declares no
`--type-scale` at all. The number is read from `TYPE_SIZE_STEPS` in the page, so no script holds a
copy of the ladder. Two rules keep the gates honest: `overflow-sweep` REFUSES `--update-baseline` at
a non-default step (a baseline recorded off-axis blesses that step's shape changes for every step),
and `type-floor` at a non-default step REPORTS and exits 0 - a line authored at the 20px floor
renders at 17px the moment somebody picks S, which is the operator's choice, not a catalog defect.

**First reading, 2026-08-23** (291 staged designs, 505 variants):

- **Stage fit is clean at every step.** Zero shrunk lines at S, M and L - the reserve/excess fix
  holds across the ladder, not only at the step it was measured on.
- **Type floor at S: 435 of 505 variants dip under it**, almost all of them exactly `floor x 0.85`.
  That is the ladder's arithmetic, not a defect list - but it says the catalog is authored AT the
  floor with no headroom, so picking S puts most of it under 20px. Whether S should be allowed to,
  or the floor should ride the ladder, is a product decision nobody has taken.
- **Containment at L: 22 designs report a clip they do not report at M - and they are TWO
  mechanisms, one of them not about the ladder at all.** Read them apart before fixing either:
  - **THREE ARE THE LADDER, and they are the real ones**: a line whose BOX width does not follow
    `--type-scale` while its text does, so the word is cut sideways. `.lower-third-mask` on ls07
    ("Commentary": fits at S and M, **32px cut at L**), `.info-card-mask` on card48 ("PRESENTED BY",
    5px) and `.lower-third-mask` on lt51 ("Anchor · Evening News", 3px). Measured against the same
    render with the mask released, ls07's differing pixels start exactly ON the mask's right edge -
    ink, not leading.
  - **THE OTHER NINETEEN ARE PROPORTIONAL AND EXIST AT EVERY STEP**, hidden at M by the sweep's own
    2px tolerance: the mask takes its height from the LINE box (`line-height`) while the span inside
    reports the face's ~1.2em CONTENT box, so a design with `line-height` under that ratio overflows
    by a fixed fraction of its type at any size (lt14 2/2/4px at S/M/L, sb18's `.scoreboard-mask`
    6/8/10px at `line-height: 1`). Same mechanism as lt64's line mask, one level out - the fit
    routine is not involved, which is why `stage-fit-sweep` reads clean through all of it.
  - **AND MOSTLY IT CLIPS NOTHING VISIBLE.** Toggling `overflow` on the settled render and diffing
    the pixels: sb18 (10px) and fr11 (4px) lose **zero** ink - the overflow is the face's empty
    ascent/descent metric. lt14 loses **one antialias row** of its descenders. So the vertical family
    is a measurement finding, not an on-air one, and the priority order is the three ladder cases
    first. **Toggle `overflow` on ONE settled render, never diff two renders**: a released mask stops
    being a formatting context and the text re-lays out (card48's difference sits INSIDE the box and
    starts left of it - that is re-layout, not revealed ink), and two separate renders desynchronise
    any looping animation, which reads as a huge diff that is entirely the loop.
- **Containment at S: cr03 was NOT a finding, and the reason was the instrument.** It reads
  `.credits-box:xy` at the default step and `.credits-box:y` at S - strictly LESS - and the
  baseline compared whole strings, so `:y` was "not in" `[':xy']` and an improvement failed the
  gate. Signatures are now one entry per axis and per side, so a row can only fail on an axis it
  did not have before (mutation-tested: delete `.credits-box:y` from the baseline and the sweep
  fails on it). Measured while chasing it, and worth keeping: **the stage clips nothing anybody
  can see.** The 14px vertical is the two PARKED pages and the end card resting at their entrance
  offset (`translate(0, 14px)`, `opacity: 0`) - the pose the pages preset animates from. The 8px
  horizontal is the heading chip's `skewX(-8deg)` `::before`: turning that one transform off drops
  `scrollWidth` from 1208 back to 1200 exactly. Both are decoration and neither is a glyph, which
  is the same "`scrollWidth` counts a skewed painted pseudo-element" trap the width fix above
  started from.
- **A CRAWL IS MEASURED MID-TRAVEL, so read ticker and credit-reel rows twice before believing
  them.** tk01, tk12 and cr06 report new escapes at S and tk05 at L purely because narrower items
  cover a different distance inside the sweep's fixed settle - reproducible, and not a defect.

**The floor does NOT ride the ladder (owner, 2026-08-23).** A line that renders under 20px because
the operator picked S is fine: they chose smaller text, the same way they choose longer words. So
`type-floor --type-scale` stays a report and the gate stays at the default step - no S gate, and
nothing in the catalog is re-authored to keep 20px at 0.85.

**Fixed, 2026-08-23: ls07, the one that cut ink.** A reveal mask is `overflow: hidden`, and an
overflow that is not visible switches OFF a flex item's automatic minimum size - so the label's
mask had no floor and the flex row squeezed it under its own `white-space: nowrap` width. `flex:
none` on that mask gives the label its width back and lets the callers, which wrap for a living,
absorb the row. Measured after: no horizontal overflow at any step, and `catalog-render-baseline`
did not move, so the default step renders pixel-identically.

**card48 and lt51 were NOT fixed, because they clip no ink.** Their 5px and 3px are the trailing
letter-space of tracked caps, which `scrollWidth` counts and no glyph occupies (measured: a Range
over card48's line reports 162px against a 157px box, and its tracking is 4.8px; releasing lt51's
mask changes zero pixels). They belong with the nineteen vertical rows above - the sweep's
tolerance is what changes at L, not the design.


## The reserve is a LAYOUT number, and three things kept making it a measurement of the moment

**Found 2026-08-24**, chasing a flake rather than a design: `e2e/catalog-baseline.spec.ts` ("every
catalog variant renders identically") failed under a loaded machine with a DIFFERENT set of elements
each run - al01's four severity tiles and gt04's clock together on one run, al01 alone on the next,
and both passing when the same tree was run on its own. A drifting set is the signature of a race,
not of drift, and the race was here: nothing about the graphics had moved, the measurement had.

The reserve is not a private number. `stageFitRuntimeJs` writes it into the template as an inline
`height` on each line and a `min-height` on the panel, and those stay - so whatever the fit measured
at load is what the graphic SHIPS, what the render baseline fingerprints, and what an exported
package puts on air. (The baseline's `gsap.set(..., {clearProps: 'all'})` does not take it back off:
GSAP clears what GSAP wrote, and this was written by the design's own runtime.)

Three separate ways the same number came out differently on two runs of the same unchanged design:

- **The reserve was read off the VISUAL box.** `getBoundingClientRect()` reports the box after every
  ancestor transform, so a line inside a CSS-animated badge is measured through whatever that
  animation was doing on the frame the fit ran. gt03's badge SCALES as it pops, and its clock
  reserved **418px on one run and 412px on the next for an element that is 400px in layout** - the
  reserve was the pop, frozen at a random moment. gt04's badge only TRANSLATES, which should cost
  nothing, and still came back 399.9999694824219 or 400.0000305175781 from one frame to the next, so
  `Math.ceil` shipped 400 or 401. Fixed by reading the layout box (`stageLayoutHeight`:
  `getComputedStyle().height` plus padding and border, snapped to Blink's own 1/64px layout unit).
  `offsetHeight` is transform-blind too but rounds to a whole pixel, and a reserve rounded DOWN is a
  clipped design.
- **The recalibration kept the panel's own reserve while re-measuring it.** The `document.fonts.ready`
  pass exists to re-measure everything against the real face, and it cleared every remembered number
  except the `min-height` it had itself written - so the FALLBACK pass became a floor under the real
  one. The panel could only ever come back the same or taller, and what it kept was whatever the
  substitute face happened to fill: 189px held against a real 188.5px on the alert strip. Which face
  the first pass sees is decided by whether the woff2 arrived before DOMContentLoaded, which is a
  property of the machine's load - that is the whole path from "busy laptop" to "shipped reserve".
- **The recalibration re-measured while the OTHER lines were still pinned.** Each line clears its own
  inline height before measuring itself, which is not the same thing: the fit runs in document order,
  so while line 1 is measured lines 2..n still hold the previous pass's heights, and a row pinned
  half a pixel off its natural height moves the box the line above it sits in. The alert tiles
  reserved 188 with the siblings pinned and 189 from a clean sheet. `stageUnpin` now takes every line
  back to the design's own CSS before any of them is measured.

**A graphic that is not on the page has nothing to measure.** A production's Preview and Program load
their frames before they are shown. The calibration used to end there with nothing measured, and the
next update held every line to one row: gt03's digits sat 147px above the middle of their ring, and
299 of the 329 staged designs moved by more than a pixel (measured 2026-12-23). The calibration now
waits for the page before it measures.

**The room is the design's own, whenever the text arrives.** The calibration used to measure whatever
was on the page once the fonts were in. A value sent with the page (OGraf's `load()`, a web page
file's own values, an output opened again) counted as the design, so a long text kept its full size
and took more rows, and no later update put it right (#5140: 282 of 565 designs in OGraf). In a
package whose scripts are files of their own the fonts can be "ready" before there is a body; nothing
was measured, and every line was held to one row, the example text included (#5142). Now each panel is
copied at DOM-ready, after the design's own code built its rows and before any value. When the panel
holds something else by the time it can be measured, the copy stands in its place for that one
measurement and hands its reserves over (`STAGE_DRAWN_JS`). A value written before DOM-ready still
counts as the design. A saved graphic gets this through `prepareOutRuntime`
(`src/blocks/stageFitUpgrade.ts`); an exported package keeps the old code until it is exported again.

**The gate is `e2e/stage-fit-determinism.spec.ts`** (default suite, mutation-tested against all
three), and it asks the property directly rather than comparing a fingerprint: a reserve must come
back the same across repeated recalibrations of an unchanged layout, the same whether the
webfonts arrive immediately or 900ms late, and the same words give the same panel whether they came
with the page or later, and whatever was shown before them. It is deliberately platform-free - it compares a run
against itself, never against a recorded number - so it guards on every runner, while
`catalog-render-baseline` can only compare on the platform that recorded it (win32 today).

**Two different lists, two different questions.** The commit above lists the variants its own
instrument (the determinism spec) found sensitive to font-arrival timing - al01/al02/al04/al12,
card62, card76, gt02, gt03, sb23, sb25, ss15, ss20, tt02. The `catalog-render-baseline` re-record
answers a different question - which ids actually moved against ONE recorded reference frame on
win32 - and that list is: al01 (188 -> 189), al02 (202 -> 203), al04 (179 -> 180), al12
(239 -> 245), gt02 (156 -> 155), gt03 (418 -> 400), sb23 (60 -> 59), sb25 (245 -> 213), ss11
(371 -> 304), ss20 (456 -> 453), ig10 (297 -> 291), card62 (317 -> 279), tt02 (454 -> 440). card76
and ss15 sit in the first list but did not move against the recorded baseline; ss11 and ig10 moved
against the baseline without showing up in the first list. Neither list is wrong - they measure
different things - so a mismatch between them is not a regression.

Re-recording the baseline with the PRE-fix `src/templates/shared/stageFit.ts` reproduced the
committed baseline byte-for-byte, which is the cheap proof a platform-bound diff is attributable to
one file, not to machine load. The baseline stores HASHES, not values - the JSON diff shows only
which ids moved, and the actual rects live in `test-results/.../rendered/<id>.txt`.

**"Every one of them reserves less room than before" is false for al01/al02/al04/al12**, which
reserve MORE room (188 -> 189, 202 -> 203, 179 -> 180, 239 -> 245): the fallback-face floor
(the second bullet above) had been holding those four artificially low, and the fix let them settle
at their true layout height. The rest do reserve less - gt03's clock and sb25 lose the transform
padding, and the others drop the accumulated pinning error. The win32 `catalog-render-baseline`
therefore has these 13 variants to re-record, matched against the list above, not the determinism
instrument's list.
