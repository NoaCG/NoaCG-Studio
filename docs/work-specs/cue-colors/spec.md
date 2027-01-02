# Every graphic's colors can be changed under a cue's Adjust

Status: agreed by Mirko on 2 January 2027 ("Build it, step by step"). Phase 1 is being built.
Parent: [playout-adjustments](../playout-adjustments/spec.md), whose rules for scope, precedence,
Take, Update, "As designed" and undo apply unchanged. This spec replaces its rule that an imported
SVG always shows "as designed (imported artwork)".

## Problem

Adjust offers a color only when the stylesheet paints with one of four names (`--accent`,
`--text-color`, `--text-dim`, `--panel-bg`; `src/control/cueStyle.ts` `styleReach`). A color written
as `#E4002B` has no name, so nothing is offered. Imported drawings are refused outright.

| Way in | Today | After this |
|---|---|---|
| Our own designs (563) | the named colors | the same. 185 of them also hold fixed colors, some on purpose (a wrong answer's red); those wait |
| SVG, and a PSD that becomes an SVG | nothing | its drawn colors, with the limits below. Credits, rings and self-inking boards wait for phase 4 |
| PDF or Illustrator file, rebuilt by an agent in Creator | what the agent named | that, plus its own names and fixed colors (phase 3) |
| Creator and command line agents | 58 of 59 test graphics use some of the names, 39 all four | that, plus their own names and fixed colors, median 2 fixed (phase 3) |
| Flat picture (PNG, JPG) | placed texts that use the text color role | every text placed on it (phase 3). The picture itself can't change |
| NoaCG's own OGraf package, opened as an editable graphic | as our designs | as our designs |
| Another maker's OGraf package | place and size | the same |

## Goal

An operator changes the colors a graphic is drawn with, for all its cues or for one, on the production
page. Nobody prepares the graphic for it, and graphics people already have work too.

## Non-goals

- No link or step that leads to the editor. Issue #5425's link is dropped.
- No pixels recolored in pictures or video, and nothing done inside another maker's OGraf package.
- The production look (one brand for the show) does not reach drawn colors. It would have to know which
  drawn color is the accent, and that is the person's choice. Later, and only with a yes of its own.
- Rendered video files. A render is made from the graphic alone today and takes no adjustment at all.
- Typefaces of imported drawings. Fixed colors in our own catalog designs.

## How it works

**No step at import.** The first idea was to add names when a graphic is imported or built. Reading
the colors when the graphic is drawn is simpler: no saved graphic changes, nothing has to be
imported or published again only for this, and a graphic made last month works like one made today.

1. One pure module, `src/blocks/paints.ts`, rewrites each color literal in a stylesheet, a `style`
   attribute, an inline `<style>` and the SVG paint attributes as `var(--paint-<color>, <as written>)`.
   With nothing set, the fallback is the color as written, so the picture is the same.
2. **The name is the color itself**, so nothing is numbered, stored or migrated. Equal colors share a
   name however they are written (`#fc0`, `#ffcc00`). The hex digits 0 to 9 are written as the letters
   g to p, because the runtime in already exported packages refuses a whole appearance, place and size
   included, when a name holds a digit.
3. **Text and shapes are separate.** One rule, `text, tspan, textPath { --paint-x: var(--ink-x); }`,
   makes drawn texts listen to `--ink-x`. CSS `color` uses `--ink-x` directly. Without this, a white
   plate and the white text on another plate would change together; 141 of 225 test drawings use one
   color for both.
4. **Names an author gave are labels, not a second kind of name** (phase 3). `--chip-bg: #E4002B` in
   `:root` is a written color like any other, so its value becomes `var(--paint-…, #E4002B)` and the swatch
   is labeled from `chip-bg`. The author's own name never travels. A variable that sizes or moves something
   (`--scale` in every imported drawing) can therefore never be overwritten by a color. A name the
   graphic's script mentions gets no swatch: boards set team colors that way (`boardRuntimes.ts`). Nor does
   one that begins with a text the script puts together into a name (`'--side-' + …` in
   `competition/esports/shared.ts`).
5. The choice is stored in the record that exists (`adjust.vars`) and travels in the appearance that
   exists. `readAdjust`, `patchAdjust` and `readAppearance` accept today's list, and `paint-` or `ink-` with
   exactly six or eight letters a to p and a color as the value. A cue may hold an empty value, which
   means "as designed here", as it does for the four roles. Nothing else is accepted.
   `measureStyleKey` treats these as paint only, so a color never holds a Take.
6. **A color change interrupts nothing on air.** The color itself only sets variables. It starts no
   repaint, refit, state change or replay, as for the four roles already (`composeDocument.ts`, TYPE AND
   COLOUR). But Update also sends the cue's values, and a drawing with a behaviour then starts a moving
   gauge again (`noacgRepaintData`), today too. So phase 1 adds one rule for imported drawings with the
   mark, on outputs, monitors and the exported receivers that take an appearance. The side that knows the
   look marks the Update when only colors differ: same place, size, typeface, weight and logo. The graphic's
   document then compares every value sent with what it holds: all updates merged in order, whoever called
   `update()`. If all are equal, the colors are set and `update()` is not
   called. The Update runs as today when a value differs or was never given, when an event wrote one since, when it carries `settle` or
   typed data, when the graphic is off air, or when the receiver can't tell. A skipped Update is still
   answered, recorded and reported, with the new look. `handed` in `stage.ts` is not that record: it holds
   only the last Update and no event. An Update without a color change acts as today.

**What is rewritten** is a list of paint properties: `color`, `background`, `background-color`,
`background-image` gradients, border and outline colors, `fill`, `stroke`, `stop-color`. Forms: hex,
`rgb()`, `hsl()` and every CSS color name. Phase 3 adds a `:root` variable whose whole value is a color,
except the four roles.

**What is never rewritten:** anything else. That includes comments, strings, `url(...)`, selectors,
`@property` and other descriptors (a `var()` there breaks the rule), `<script>`, shadows, filters, masks,
fully transparent colors, and a literal already inside one of our `var()`, so running twice gives the same
text. When a selector or a script looks at a color as text (`[fill="#fff"]`, `getAttribute('fill')`, a
GSAP `attr: { fill }`), the whole graphic is left as it is and offers only its named colors. NoaCG's own
runtime text is exempt: a ring's script compares the stroke of arcs it made itself (`behaviourRuntime.ts`).

**Which graphics are rewritten.** Phases 1 and 2: imported drawings only, which carry a certain mark
(`SVG_DESIGN_MARKER`). Every other graphic is drawn byte for byte as on main. Phase 3 adds agent-made
graphics and the texts placed on a flat picture. Nothing in a saved template tells an agent-made one from a
copy of a catalog design today: the library record has an `origin`, which is meant as information and
doesn't travel into a show. Phase 3 settles the mark, and until then those graphics keep
the colors they offer today. Catalog designs are never rewritten, except the one that is an imported drawing (`svg01`).

**Limits the person meets as "no swatch", never as a dead one:** colors a script draws or animates, Lottie
files, an SVG used as a picture, SVG's own animation values, color forms not listed above. A shadow or
glow keeps its color when its plate changes.

**Graphics that remember a color wait for phase 4.** Some imported drawings read a color once and keep or
copy it: ring and pie arcs, a text that changes its ink to stay readable over a lit answer
(`behaviourRuntime.ts` `noacgRing`, `noacgRingInk`, `noacgReadoutInk`), and credits lists, whose copied rows
carry computed fills (`creditsRoll.ts` `creditsLookOf`, `CREDITS_RIDER_KEEP`). They would keep showing the old
color. The repaint that exists can't be used: a state repaint stops a ring or gauge that is moving and
jumps it to its end (`noacgRing`, `noacgGauge`). Until phase 4 these drawings are not rewritten and keep
today's one line. Held back: a `NOACG_BEHAVIOUR.paint` table with a `ring` rule, or with both a `write` and
a `look` rule; a script that defines `stopCreditsRoll`; and any behaviour table that can't be read. This
catches more than it must, on purpose. Phase 4 gives them a step that changes only
paint, and leaves animation, layout, state, data and a waiting credits list alone. What it must allow for:
`noacgInk` is forgotten together with the drawn ink, or a text that needs the same readable ink again stays
hard to read; a state repaint makes a lit answer pop again, and every repaint moves a clock's gauge; nothing
is painted on a graphic that is off air.

**Which colors get a swatch.** Read once from the drawing's own markup: colors on elements that paint,
with a gradient followed from the shape that uses it. No swatch for a color used only in a mask, a clipping
shape, a definition nothing uses, a declaration another one overrides, or artwork the import hides for good
(`-outlined`, `-removed`). A look that is hidden until it is lit does count. Shapes or Text is read from the
variable the rewritten color ends up using, never guessed from the element: the outline of a text is Text,
a gradient that fills a text is Shapes, since its stops are not inside the text. Where `currentColor`
paints a shape, the `color` it comes from belongs to both groups, and the swatch stands under Text.

**One test for "is this a color".** Today the four names are listed by hand in several places. One shared
test replaces them in `measureStyleKey`, `ownStyle` ("1 cue keeps its own colour"), `adjustedSays` (the mark on
the rundown row), `styleWords` (the closed Adjust line) and the Colour row. The color reader learns `#rgb`,
`hsl()` and the CSS color names, which `parseCssColor` and `pickerHex` don't all read today.

**Where it runs:** `composeDocument`, before assets are put inline, and one place
in the export path for productions (beside `withAppearanceFaces`), there only for a graphic that has a
drawn color changed, for all its cues or for one. A graphic exported alone with
no adjustment keeps its bytes. Importing an exported package takes our
wrappers and the text rule off again, after the OGraf package's own check of its files (`sourceHash`).
OGraf's frame by frame rendering draws in a document of its own that gets no style variables today, not
even the four roles (`ograf.ts` `_renderOfflineFrame`). Phase 1 gives it them.

## What the operator sees

The Colour row that exists. No new panel, no explanation text.

- Named colors with their labels, as today.
- A drawing: `Shapes ■ ■   Text ■ ■`, in order of use. A swatch's tooltip names the layers it paints.
- A graphic with both (phase 3): the named ones, then `More ■ ■`.
- At most eight swatches, then a `+3` button. Two of 239 drawings hold more than eight colors.
- One RGB in several transparencies is one swatch. The transparency is part of the name, so there is one
  variable for each, and a pick writes them all, each with its own transparency. `fill-opacity` and
  `stroke-opacity` are not touched. A new drawing that adds one more transparency of that color shows it as
  drawn until the color is picked again.
- "As designed" puts back every color the drawing has now and every one stored earlier, for the cue or
  for all its cues, also when the drawing no longer holds it. The button is active while any is stored.
  Undo works as for every Adjust write.
- Flat pictures without placed text, and other makers' packages, keep today's one line.
- The boxes stay in place when another cue is picked, and can't be used until they show that cue. An open
  color picker closes. A pick always goes to the cue whose colors are on screen.

## What happens to what exists

- **Saved graphics and shows:** nothing is written and nothing looks different. The swatches are there,
  for imported drawings first.
- **On air:** nothing changes until Take or Update, as for every adjustment.
- **An output opened before the release** doesn't know the new names. It drops them and keeps place, size
  and the four roles, so it would air the drawn color while PROGRAM on the page shows the new one. An
  output loads a new build by itself only with nothing on air and no command for 60 seconds, so one that
  is always on may stay old. Outputs already report their build (`src/output/main.ts`, `livePath.ts`), and
  a build has no order. Phase 1 therefore adds a number for what an output understands to that report.
  Before Take and before Update the cue says so, in one of two ways: this output shows the color as drawn
  until it is reloaded, or it can't be seen which version the output runs (one that is not on the live
  channel still takes commands). Take and Update still go.
- **After a reload.** An output reports the look it applied, and a restart reads that report. A report
  written by an old output has lost the new colors, so a restarted output shows the drawn ones until the
  next Update. The page reads the same report, so the cue must then say that its color is not on PROGRAM yet.
- **Exported packages** made earlier stay as they are. In a new one the colors go where adjustments go
  today: the HTML overlay, SPX, CasparCG and OGraf carry those set for all of a
  graphic's cues, and the controller also
  carries the ones set for a single cue.
- **A changed drawing imported again:** a change holds while the color is still in the drawing. When the
  designer replaced that color, the new one shows as drawn.
- **Rollback:** a build from before phase 1 keeps the new colors through ordinary edits, but "Use for all"
  and a reset drop them (`promotedMembers` moves only what it can read), and its Take and Update
  go without them, so the drawn colors air. So phase 1 is on for everybody before phase 2 lets anyone pick a color, and a rollback of phase 2 stops at phase 1, which keeps them
  all. A production page left open since before phase 1 has the same fault until it is reloaded.

## Speed

Production build, 100 cues, four different graphics (three imported drawings), cloud machine, two
rounds in alternating order, 32 picks or 24 Take and Out presses per cell:

| Press | To the picture, median (mean) before | after | Own work, mean before | after |
|---|---|---|---|---|
| Pick a cue, Adjust closed | 32 ms (36.0) | 32 ms (36.3) | 24.8 ms | 25.9 ms |
| Take or Out | 32 ms (28.3) | 32 ms (28.7) | 19.0 ms | 19.2 ms |
| Pick a cue, Adjust open | 40 ms (41.0) | 40 ms (44.0) | 31.2 ms | 33.4 ms |

Reading a drawing takes 0.03 ms (median), 1.1 ms at most over 239 files, one of them 494 KB. It is done
once for each graphic.

Read honestly: with Adjust closed this run is 1.1 ms slower in own work and an earlier run of the same
pair was 0.6 ms faster, so the machine's noise hides any difference that small. With Adjust open the page
was about 2 ms slower. The new swatches are the likely cause, not a proved one: profile first.

**The work to remove.** Nothing is read for colors while Adjust is closed. Today the page reads the
stylesheet on every draw, open or closed, and remembers one graphic's answer only. The colors of a drawing are kept by its
HTML, CSS and script, so they are read once. Today every swatch is thrown away and built again on each pick
(its key holds the cue), so they stay and only change their value. They are updated after the click's picture, in
a row whose height doesn't change. First to try: each box a plain button, and one system color picker shared
by all, opened on a press. Main draws a system color control for each box, so this may make the page with
Adjust open faster than today. That is a guess until it is measured.

**The gate.** Before and after in alternating order, at least six rounds, the cloud machine and the Mac
mini, the first pick of each graphic counted on its own. Presses: pick, several picks in quick succession,
pick and Take at once, and Update with a changed color, each with Adjust closed and open. Compared with main:

- First main is compared with itself in the same way, to see how far two equal builds differ by chance.
- Mean own work: the upper end of the difference's 95% range is under 1 ms.
- Median time to the picture, the share of presses at 40 ms or more, and the slowest 5%: each within what
  main against itself shows.
- Presses the browser answers too fast to report are counted and named, since it reports in steps of 8 ms.
- The time until the boxes show the picked cue is measured too.

If it fails after one repair, phase 2 does not land. Only if the profile shows that the swatches are the
cost do they move to a small window opened from the Colour row.

## Phases

Each phase is one pull request and lands alone. All are high risk (output pages, what Take and Update
put on air): rules and second opinion before code, and a second opinion on the final diff.

### Phase 1: graphics understand it, nobody sees it

The module, the document composer, the export path, the wire and the record accept the names.

### AC-1: Nothing looks different until a color is changed
- Every catalog design and agent-made fixture composes to the same bytes as on main. Node test.
- Pixel comparison over the SVG corpus, each file taken through the real import, at rest,
  mid-entrance and after an update: equal to main. Chromium today, and Chromium 71 (CasparCG 2.3) on a sample. The
  result names how many graphics the module left alone or held back for phase 4, and why.
- Fixtures: `@property`, `@media`, `@keyframes`, `color-mix`, `currentColor`, comments, a color as an
  attribute selector, a script that reads a fill, an outlined text, a gradient on a text, several border
  colors in one line, animated colors.
- Running the module twice gives the same text. Node test.

### AC-2: A set color reaches every surface's picture
- PREVIEW, PROGRAM, the published output, a reloaded output and multiview show it.
- Rendered pictures from the exports: HTML overlay, CasparCG, SPX, OGraf (its shadow root) with a color set
  for all cues, and the controller also with one set for a single cue. Exported, imported and exported
  again: the same bytes, no wrapper left behind or doubled, and the OGraf check of its files still passes.
  OGraf is rendered frame by frame too, and the controller's own two monitors are looked at. An older package keeps place and size.
- Opaque, 75% and 25% of one color together, written as hex, rgba and hsl, in Chromium 71 too. Each keeps
  its transparency, and a reset gives each back.

### AC-3: A color change interrupts nothing
- An Update with only a color changed, halfway through an entrance, a moving gauge and a running clock:
  positions frame by frame equal to a run with no press at all, on an output and in an exported package.
  Exported means the HTML overlay driven by its controller.
- Each of these, followed by an Update with a new color, ends with the same values on air as on main: an
  event changed a value and the cue sends the old one; a partial Update came between; the host called
  `update()` itself; a clock was paused, adjusted or had ended; the graphic was off air; the page had just
  reloaded; two color Updates came in quick succession; a color and a place, a typeface or a value changed
  together.
- An Update that also changes a value: equal to the same Update without the color.
- Credits, rings and self-inking boards offer no drawn colors.

### AC-4: Old and new versions side by side
- An old and a new output together, the old one reporting last; an output known only by its check-in;
  reload and recovery. What each output really shows is compared with what the page says.
- Records with old and new colors through save, "Use for all", reset, undo and reopening, in this build and
  in the one before phase 1. The losses are the ones named under Rollback and no others.

### Phase 2: the swatches

Moved here from phase 1, since they need a color an operator can set: PREVIEW, PROGRAM, multiview and a reloaded output (AC-2), the
controller's two monitors and a color for a single cue (AC-2), a package exported, imported and exported again with its `sourceHash`
check (AC-2), the sequences of AC-3 with a clock that was paused, adjusted or had ended, and two outputs side by side (AC-4).

### AC-5: An operator recolors an imported drawing, for one cue and for all
- Pick, see it in PREVIEW, Update, see it in PROGRAM, undo, "As designed". One journey in
  `e2e/production-controls.spec.ts`.
- Every box offered over the corpus, changed alone, changes pixels where its color was. Shared classes,
  inherited fills, `currentColor`, `use` and `symbol`, and overridden declarations included.
- The closed Adjust line, the mark on the rundown row and "1 cue keeps its own colour" name drawn colors too.
- Reset after the artwork was replaced, and the color then brought back; with a production look and with a
  cue that has its own.

### AC-6: The page is as fast as before
- The gate above, measured on the cloud machine and the Mac mini.

### AC-7: The cue says when an output can't show the color
- An old output and one whose version can't be seen: the line stands before Take and Update, and goes when
  the output reloads.

### Phase 3: agent-made graphics, and one language everywhere

Starts only when a graphic itself carries a mark that tells an agent-made one from a copy of a catalog
design. If outputs must rewrite more than phase 1 taught them, the number they report goes up again.

### AC-8: Creator and the command line show the same colors
- Adjust offers an agent-made graphic's fixed colors, labeled with the author's names where there are any,
  and the color of a text placed on a flat picture. Pixel comparison as in AC-1, over those graphics.
  Two names with one color: each gets a variable of its own, or they show as one box with both labels.
  Decided before this phase is built. Fixtures: a name declared twice, team colors set by script, with the name
  written whole and put together.
  The rule for an Update with only a color covers these graphics too. The gate under Speed is measured again.
- Creator's Tune offers drawn colors too, and writes the chosen one into the file. `noacg inspect` lists
  what Adjust will offer. One shared reader; the `cli/` copy is held equal by a parity test, as `tune.ts` is,
  and that test covers Creator's `tune.mjs` as well, which it doesn't today.
- The skill text asks agents to name colors an operator will want to change, and the
  `style-contract-unpainted` note stops saying that only place and size can change.

### Phase 4: credits, rings and boards that change their own ink

### AC-9: They take a new color without a jump
- A ring, a gauge beside it, a lit answer, a moving credits roll, held credits and credits cards, each saved
  by today's main: the color changes on air and back again, positions are equal frame by frame to a run
  without the change, the ring has as many arcs as before, the text stays readable, and a newer credits list
  goes on waiting for the next Take.
- The number an output reports goes up again, and the cue compares it with what its graphic needs.

## Risks

- **One pattern missed in somebody's stylesheet** breaks a graphic on air. AC-1 and AC-8 cover all we have. The
  module leaves a whole stylesheet untouched when it can't parse it with certainty.
- **Inherited text color.** A text that takes its color from a group follows Shapes (3 of 225 drawings).
  The swatch is then shown under Shapes only, never as a dead one under Text.
- **Shapes with no color written** are black by default and get no swatch (12 of 225). They stay without
  a box until giving the root an explicit black is proved harmless.
- **HTML graphics (phase 3):** an icon or border that follows its text's color (`currentColor`) changes with Text.

## Phase notes

### Phase 1: the rules it is built by

Written on 2 January 2027, before any code.

**Drawing (`src/blocks/paints.ts`, pure, its names in `src/model/paintNames.ts`).** R1 to R7.

- R1. Only a drawing with `SVG_DESIGN_MARKER` in its script is rewritten, and only if it isn't held back: a
  `NOACG_BEHAVIOUR` literal that `parseBehaviourData` can't read, a `ring` rule, both a `write` and a `look`
  rule, or `function stopCreditsRoll`. Left alone too: one whose selector tests the value of `fill`, `stroke`, `style`,
  `color` or `stop-color`, or whose script reads or animates one of them as text, or any attribute by a name it puts together
  (`getAttribute(name)`, `attributes`, `cssText`, `outerHTML`), outside NoaCG's own runtime lines, which are
  known by the exact text of the whole line, those of earlier builds whose drawings are still in use included. Reading a computed style
  isn't reading a color as text. A test runs drawings saved by earlier builds, and AC-1 names each one left alone because of an
  unknown line. Everything else composes to the same bytes as on main, script included.
- R2. `composeDocument` rewrites only a document that can be told a style (`liveControl`) and isn't the
  editor's (`authoring`, `canvasControl`, `simulate`). Thumbnails and the editor keep main's bytes. The wizard's preview and the
  check of a graphic's network requests (`validation/networkBench.ts`) do tell one, so they draw the same copy an output does.
- R3. The CSS reader knows style rules, and the same inside `@media`, `@supports`, `@layer`, `@container` and
  `@keyframes`. Any other at-rule is passed over whole. Unbalanced text, a rule nested in a rule, or text
  behind the last rule leaves the whole graphic as it is, never half of it.
- R4. A value is rewritten only when every part of it is known, since a browser drops a declaration it can't
  read and uses the one before, but doesn't do so once the value holds a `var()`. So: one color literal for
  `color`, `fill`, `stroke`, `stop-color`, `background-color` and the single border and outline colors; one
  to four for `border-color`; known widths, styles and one literal for the border and outline shorthands; known
  positions, sizes, repeats, `url()` and linear or radial gradients for `background` and `background-image`.
  Order counts as it does for a browser: `linear-gradient(left, …)` or a size with no slash before it is dropped by one.
  Anything else in the value leaves that declaration alone. `!important` stays where it is.
- R5. In the markup only the paint attributes of elements inside `<svg>`, `style` attributes and `<style>`.
  Never comments, scripts or a value without quotes, which can't hold a name. What a mask shows must not change with a color: every `<mask>`, `<clipPath>` and
  `<filter>`, and every gradient or pattern one of them reaches by `url(#…)` or `href`, through chains, by attribute, style or
  class, gets an attribute of our own, also when a painted shape uses the same gradient. One rule sets every `--paint-*` and
  `--ink-*` the graphic has to `initial` there and in all it holds, so the color as written paints. The rule names no id, since
  OGraf stops renaming an id a selector names. It can't undo a color a mask takes over from what it stands in (`<g fill="#fff"><mask>`),
  so a graphic where one may is left as it is.
  The two rules, for text and for this, stand at the end of the stylesheet, outside any layer, the text rule first.
- R6. A color is read strictly as CSS reads it. Alpha 0 is left alone. The name holds the color, and its alpha when below 1.
- R7. Twice gives the same text as once, and the unwrap gives back the exact bytes from before, rules and attribute included.

**Record and wire.** R8 to R10.

- R8. `paint-` or `ink-` with six or eight letters a to p. In the record: a color or an empty value. On the wire: a color.
  A color is what R6 reads, kept and sent as hex or comma `rgba()`, which every engine reads.
  A value that is neither is dropped by itself, and place and size still apply.
- R9. One test, `isColourVar`, in `measureStyleKey`, `ownStyle`, `adjustedSays` and `styleWords`.
- R10. An output's report carries `paints: 1`. Nothing reads it for the user before phase 2.

**An Update with only a color.** R11 to R14.

- R11. The stage marks the Update when the look it puts on differs from the one on in colors alone, and in at
  least one. The HTML overlay's relay receiver compares its root before and after: transform, type and every
  variable that isn't a color.
- R12. Only a *rewritten* graphic's document, and a *rewritten* package's receiver, carries the code that acts on it. It keeps
  every value given to `update()` by anyone. A field an accepted event's payload wrote, and every field after a `noacgSnap`,
  counts as not known until an `update()` gives it again: the event only writes the text, and fitting and clocks run in
  `update()`. It calls `update()` as today unless the graphic is up, no refit is owed by the style the Update rides with, and every
  value sent equals the one kept. Up: a play or snap since the last stop, and the machine's main group (`groups[0]`) not at its
  initial state. With no machine the play or snap decides. One `update()` whose argument it can't read ends this for the life
  of the document.
- R13. A skipped Update still sets the colors, answers, is recorded and is reported as before.
- R14. An Update without a color change, typed data, `settle`, or a Take's own Update while the graphic is down: as today.

**Exports.** R15 to R17.

- R15. `exportTemplateFor` rewrites a graphic only when its default or one of its cues carries a `paint-` or `ink-` name.
  Every other package keeps its bytes, except that the OGraf module changes for a graphic with style variables (R16).
- R16. OGraf's offline frame gets the baked variables on its root before `prepare` (#5461).
- R17. The import door unwraps after the package's `sourceHash` check.

**Reviewed before code** on 2 January 2027: AGREE WITH CORRECTIONS, nine findings, all in the rules above. The same
reviewer then read them: AGREE, with the lines of earlier builds added to R1.

**Must stay as on main:** every picture with no color set; every byte of a graphic that isn't rewritten; the
four roles; place, size and type; what Take, Out, Next and events do; saved shows; video renders.

**Left out on purpose:** the hosted receiver block (`control/hostedReceiver.ts`). No export puts it in a file
today, only tests call it, and blocks in old files can't be changed.

**Failure cases, each a test:** a class shared by a shape and a mask; a declaration with an unknown function after
a plain one; a stylesheet cut off; a fill read by a script; an entity in a `style` attribute; two alphas of one color; a cue
that masks the graphic's color; a longer text or a clock time written by an event, then the same value with a color; an event that takes the
graphic off while its clock runs; a mask whose gradient stands outside it, shared with a shape; a text used as a mask; a color while a
face still loads; a value changed by an event, by a partial Update or by the host before the
color; a countdown stopped by Out and taken again with a new color; two color Updates in a row; color with
place, type or value; an old output; a package exported, imported and exported again.

## Evidence

A trial in a local copy on main 8ce96eec, not for landing. 225 drawings compared at 1920 by 1080: 224
equal before any change, and all 223 with colors written in them changed when told. The remaining one,
`effects-smil-animated-bug.svg`, moves by itself: 8 loads of the
untouched file gave three different pictures. These were the raw files. The import takes SVG's own
animation out, so that file says nothing about an imported graphic, and AC-1 compares imported ones.
On the production page a drawing was recolored in PREVIEW, sent with Update, and only the chosen cue
held the change. The `var()` forms, the text rule included, were run in Chromium 71.0.3578 and gave
the right colors.

Not tried: the published output, exports, catalog pixel comparison, behaviours with a changed color, a
real CasparCG, the Mac.

## Second opinion

2 January 2027, an independent read of the draft against main 8ce96eec: AGREE WITH CORRECTIONS. It agreed
that reading the colors when drawing beats adding names at import. Its corrections are in the text above:
names a package accepts, team colors, remembered colors in saved graphics, the list of properties, stated
limits, old outputs, the speed gate, catalog designs left out, and the added acceptance cases.
A second read by the same reviewer asked for three more, also in the text: our own ring script is exempt,
colors are read again without deleting a ring, and which graphics are rewritten is stated. A third read
placed flat pictures in phase 3 and kept the repaint step to drawings.

A later review by Codex, asked for by Mirko on 2 January 2027: AGREE WITH CORRECTIONS, ten findings. All ten
were checked in the code and hold. Changed: no repaint on a color change, and the drawings that need
one moved to a new phase 4; author names became labels; video files left out; rollback, recovery after an
old output, which colors get a box, transparency, reset and the speed gate corrected. The first reviewer
read the result and asked for six more changes, also in: the rule for an Update with only a color, how held
back drawings are recognized, the output number in phase 4, rollback, chance in the speed gate, equal names. A
last read made the rule for an Update with only a color exact, in the reviewer's own words.

Another review the same day, of the version before those corrections: AGREE WITH CORRECTIONS, ten findings.
Half were in already. New and checked in the code: OGraf's frame by frame rendering, the places that list the
four names, names a script puts together, the readable ink that is kept, outlined and gradient texts, exports
changed only where a color was, and plain buttons with one color picker. One did not hold: that
Chromium 71 can't blend colors given as `var()` in `@keyframes`. Tried in 71 and 159, both blend them.
