# Every graphic's colors can be changed under a cue's Adjust

Status: draft of 2 January 2027, not approved. Nothing is built.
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
| SVG, and a PSD that becomes an SVG | nothing | its drawn colors, with the limits below |
| PDF or Illustrator file, rebuilt by an agent in Creator | what the agent named | that, plus its own names and fixed colors (phase 3) |
| Creator and command line agents | 58 of 59 test graphics use some of the names, 39 all four | that, plus their own names and fixed colors, median 2 fixed (phase 3) |
| Flat picture (PNG, JPG) | nothing | the texts placed on it (phase 3). The picture itself can't change |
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
- Typefaces of imported drawings. Fixed colors in our own catalog designs.

## How it works

**No step at import.** The first idea was to add names when a graphic is imported or built. Reading
the colors when the graphic is drawn is simpler: no saved graphic changes, nothing has to be
imported or published again only for this, and a graphic made last month works like one made today.

1. One pure module, `src/model/paints.ts`, rewrites each color literal in a stylesheet, a `style`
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
4. **Names an author gave stay the language** (phase 3). The four roles come first. Another `:root` variable
   holding a color that a rule paints with (`--chip-bg`) is offered by its name, as Creator's Tune does.
   Three limits. Its name must match `[a-z][a-z-]{0,40}`, the only names an exported package accepts
   (`appearanceRuntime.ts`). It is declared once. And the graphic's script never mentions it: boards
   set team colors that way from a color field (`boardRuntimes.ts`, `competition/esports/shared.ts`), and
   Adjust would do nothing or, worse, take the team color away. `:root` declarations are not rewritten.
5. The choice is stored in the record that exists (`adjust.vars`) and travels in the appearance that
   exists. `readAdjust`, `patchAdjust` and `readAppearance` accept three kinds of name: today's list,
   `paint-` or `ink-` with six or eight letters a to p, and any other name only when its value is a
   color. Readers accept all three from phase 1, so the number an output reports (below) goes up once.
   `measureStyleKey` treats all colors as paint only, so a color never holds a Take.

**What is rewritten** is a list of paint properties: `color`, `background`, `background-color`,
`background-image` gradients, border and outline colors, `fill`, `stroke`, `stop-color`. Forms: hex,
`rgb()`, `hsl()` and every CSS color name.

**What is never rewritten:** anything else. That includes comments, strings, `url(...)`, selectors,
`@property` and other descriptors (a `var()` there breaks the rule), `<script>`, shadows, filters, masks,
fully transparent colors, and a literal already inside one of our `var()`, so running twice gives the same
text. When a selector or a script looks at a color as text (`[fill="#fff"]`, `getAttribute('fill')`, a
GSAP `attr: { fill }`), the whole graphic is left as it is and offers only its named colors. NoaCG's own
runtime text is exempt: a ring's script compares the stroke of arcs it made itself (`behaviourRuntime.ts`).

**Which graphics are rewritten.** Phases 1 and 2: imported drawings only, which carry a certain mark
(`SVG_DESIGN_MARKER`). Every other graphic is drawn byte for byte as on main. Phase 3 adds agent-made
graphics and the texts placed on a flat picture. Nothing in a saved template tells one from a copy of a catalog design today: the library record
has an `origin`, which is meant as information and doesn't travel into a show. Phase 3 settles the mark,
and until then those graphics keep the colors they offer today. Catalog designs are never rewritten.

**Limits the person meets as "no swatch", never as a dead one:** colors a script draws or animates, Lottie
files, an SVG used as a picture, SVG's own animation values, color forms not listed above. A shadow or
glow keeps its color when its plate changes.

**Graphics that remember a color.** The behaviours of imported drawings read some colors once and keep
them: ring and pie arcs, and the ink a text takes to stay readable on its plate (`behaviourRuntime.ts`
`noacgRingInk`, `noacgRing`, `noacgDrawnInk`). Their script is saved inside each graphic, so the source
alone can't fix the ones people have. When a style is applied, the document reads those colors again and
asks for a repaint, with the same step in the composer and in the exported runtime. Only the colors are
read again, and the step is added only to graphics with the mark above, so every other document and
export stays as it is. A ring's shape, arcs and shares are kept, or a second set of arcs would be drawn over the
first. A text's own fill is put back before it is read, or the replacement ink would pass for the drawn
one. The repaint is a state repaint, so nothing moves. Where a graphic's script is
not one this step knows, the graphic offers no drawn colors.

**Where it runs:** `composeDocument` and `composeRenderDocument`, before assets are put inline, and one
place in the export path for productions (beside `withAppearanceFaces`). A graphic exported alone with
no adjustment keeps its bytes. Importing an exported package takes our wrappers off again.

## What the operator sees

The Colour row that exists. No new panel, no explanation text.

- Named colors with their labels, as today.
- A drawing: `Shapes ■ ■   Text ■ ■`, in order of use. A swatch's tooltip names the layers it paints.
- A graphic with both (phase 3): the named ones, then `More ■ ■`.
- At most eight swatches, then a `+3` button. Two of 239 drawings hold more than eight colors.
- One RGB in several transparencies is one swatch. Each keeps its own transparency.
- "As designed" puts all colors of the row back, drawn ones and ones no longer in the drawing
  included. Undo works as for every Adjust write.
- Flat pictures without placed text, and other makers' packages, keep today's one line.

## What happens to what exists

- **Saved graphics and shows:** nothing is written and nothing looks different. The swatches are there,
  for imported drawings first.
- **On air:** nothing changes until Take or Update, as for every adjustment.
- **An output opened before the release** doesn't know the new names. It drops them and keeps place, size
  and the four roles, so it would air the drawn color while PROGRAM on the page shows the new one. An
  output loads a new build by itself only with nothing on air and no command for 60 seconds, so one that
  is always on may stay old. Outputs already report their build (`src/output/main.ts`, `livePath.ts`), and
  a build has no order. Phase 1 therefore adds a number for what an output understands to that report.
  While an open output lacks it, the cue says before Take that this output shows the color as drawn until
  it is reloaded. The Take still goes.
- **Exported packages** made earlier stay as they are. A new export has the colors.
- **A changed drawing imported again:** a change holds while the color is still in the drawing. When the
  designer replaced that color, the new one shows as drawn.
- **Rollback:** an older build ignores the new names on read and keeps them in the record on write.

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
is slower: about 2 ms of work, because it draws swatches that an imported drawing did not have before.
That is not good enough, and phase 2 must remove it.

**The gate.** Before and after in alternating order, at least six rounds, the cloud machine and the Mac
mini, the first pick of each graphic counted on its own. Mean own work with Adjust closed: not more than
1 ms over main. Time to the picture, Adjust closed or open: median not higher, mean not more than 1 ms
over. The swatches are drawn after the click's picture from the start. If the gate fails after one repair,
the swatches move to a small window opened from the Colour row, and the page itself carries nothing.

## Phases

Each phase is one pull request and lands alone. All are high risk (output pages, what Take and Update
put on air): rules and second opinion before code, and a second opinion on the final diff.

### Phase 1: graphics understand it, nobody sees it

The module, the two composers, the wire and the record accept the names.

### AC-1: Nothing looks different until a color is changed
- Every catalog design and agent-made fixture composes to the same bytes as on main. Node test.
- Pixel comparison over the SVG corpus, at rest, mid-entrance and after an
  update: equal to main. Chromium today, and Chromium 71 (CasparCG 2.3) on a sample. The result names
  how many graphics the module left alone, and why.
- Fixtures: `@property`, `@media`, `@keyframes`, `color-mix`, `currentColor`, comments, a color as an
  attribute selector, a script that reads a fill.
- Running the module twice gives the same text. Node test.

### AC-2: A set color reaches every surface's picture
- PREVIEW, PROGRAM, the published output, a reloaded output, multiview and a rendered video show it.
  So do the exports: HTML overlay, CasparCG, SPX, OGraf (its shadow root) and the controller.
  An older reader, a package exported before this included, keeps place and size.
  Node test on the readers, one case in `e2e/playout-adjust.spec.ts`.

### AC-3: A graphic that reads its own paint still works
- A ring, a readable-ink readout, a lit answer, a gauge and a credits roll, each saved by today's main:
  a color changed on air and put back again shows everywhere it should, and the text stays readable.
  The ring has as many arcs as before, and nothing moves.

### Phase 2: the swatches

### AC-4: An operator recolors an imported drawing, for one cue and for all
- Pick, see it in PREVIEW, Update, see it in PROGRAM, undo, "As designed". One journey in
  `e2e/production-controls.spec.ts`.

### AC-5: The page is as fast as before
- The gate above, measured on the cloud machine and the Mac mini.

### AC-6: The cue says when an output can't show the color
- An output that reports no number, or a lower one: the line stands before Take, and goes when it reloads.

### Phase 3: agent-made graphics, and one language everywhere (may start after phase 1)

### AC-7: Creator and the command line show the same colors
- Adjust offers an agent-made graphic's own names and fixed colors, and the color of a text placed on a
  flat picture. Pixel comparison over the agent-made
  graphics, as in AC-1. Fixtures: names with digits or capitals, a name declared twice, team colors set
  by script. The gate under Speed is measured again.
- Creator's Tune offers drawn colors too, and writes the chosen one into the file. `noacg inspect` lists
  what Adjust will offer. The `cli/` copy is held equal to the studio's by a parity test, as `tune.ts` is.
- The skill text asks agents to name colors an operator will want to change, and the
  `style-contract-unpainted` note stops saying that only place and size can change.

## Risks

- **One pattern missed in somebody's stylesheet** breaks a graphic on air. AC-1 and AC-7 cover all we have. The
  module leaves a whole stylesheet untouched when it can't parse it with certainty.
- **Inherited text color.** A text that takes its color from a group follows Shapes (3 of 225 drawings).
  The swatch is then shown under Shapes only, never as a dead one under Text.
- **Shapes with no color written** are black by default and get no swatch (12 of 225). Phase 2 may give
  the drawing's root an explicit black; if that changes any picture, they stay without.
- **HTML graphics (phase 3):** an icon or border that follows its text's color (`currentColor`) changes with Text.

## Evidence

A trial in a local copy on main 8ce96eec, not for landing. 225 drawings compared at 1920 by 1080: 224
equal before any change, and all 223 with colors written in them changed when told. The remaining one,
`effects-smil-animated-bug.svg`, moves by itself: 8 loads of the
untouched file gave three different pictures.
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
