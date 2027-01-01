// The IMPORTED SVG DESIGN: a layered SVG the user made elsewhere, inlined VERBATIM, with its
// own <text> layers bound to operator fields (docs/SVG_IMPORT_PLAN.md).
//
// Architecture B from the plan: the SVG's own text nodes get id="fN" and the standard
// update() writes their textContent - the typography IS the designer's, nothing is redrawn.
// The only edits the markup takes are (a) id="fN" on the bound nodes, (b) sanitization
// (already done at import - assets/svgImport.ts), (c) the candidate markers stripped, and
// (d) a class on the root <svg> so the part registry can name it. Everything else ships
// byte-for-byte as the designer exported it.
//
// Like the raster imported design (shared.ts) this self-assembles from shared/base.ts: the
// ARTWORK decides the size, so the box is exactly the SVG's fitted width - never the standard
// assembler's fit-content text cap. The output is an ordinary standard-contract template
// (.imported-design-box), so the canvas, the timeline, the exports and the validation gate
// all work unchanged.

import type { SpxTemplate } from '../../model/types';
import { definitionScriptBlock } from '../../model/spxDefinition';
import { resolveEasing } from '../../model/easings';
import {
  paletteById,
  resolveOptions,
  type DesignSvg,
  type ResolvedOptions,
  type TemplateVariant,
  type WizardOptions,
} from '../../model/wizard';
import { svgFieldSelectors, svgLayerSelectors } from '../../model/structure';
import type { AnimData } from '../../blocks/animData';
import {
  baseSettings,
  computeScale,
  DATA_SOURCE_CLASS,
  dataSourceCss,
  documentHtml,
  resetCanvasCss,
  resolveHeadingFont,
  rootVarsCss,
  runtimeJs,
  zoneCssText,
} from '../shared/base';
import { clockRuntimeJs } from '../shared/clock';
import { matchClockJs } from '../shared/matchClock';
import { CLOCK_TIME } from '../behaviours/clock';
import { convertToDataRegion } from '../shared/standard';
import { attachMachine } from '../types/graphicType';
import { boundBehaviour } from './behaviour';
import { boundClock, countdownIndex, svgFields } from './artworkFields';
import { creditsArtworkFields, creditsArtworkLayers, creditsIndex, creditsRollCss, creditsRollRuntimeJs, creditsShipsFaces, creditsStyledCss, creditsStyledRuntimeJs, isArtworkCredits, isWholeArtworkCredits, styledCreditsConfig } from './creditsRoll';
import { creditsArtworkCss, creditsArtworkRuntimeJs, creditsWholeRuntimeJs } from './creditsArtwork';
import type { AnimPreset, PresetConfig } from '../lowerThirds/animPresets';
import { DESIGN_PRESETS } from './designPresets';
import { escapeHtml, PREFIX, zoneWithRoom } from './shared';
import { bindSvgMarkup, candidateLabel } from './svgBind';
import { svgFontCss } from './svgFonts';
import { hasQrLayer, QR_CSS, QR_HOOK, qrField, qrHolderHtml, qrRuntimeJs } from './svgQr';
import { LAYOUT_EL_ATTR, PANEL_SAFE, layoutDataJs, layoutLineJs, layoutRules, layoutTableJs, readLayoutLines, saidLines, type LayoutLine } from './svgLayout';
import svgFitSource from './runtime/svgFit.js?raw';
import svgFitBootSource from './runtime/svgFitBoot.js?raw';
import svgGrowthSource from './runtime/svgGrowth.js?raw';
import svgShapeShiftSource from './runtime/svgShapeShift.js?raw';

// Moved to the pass that owns them; the wizard keeps importing all four constants from here.
export { PANEL_SAFE, SVG_ALIGN_WORD } from './svgLayout';

/**
 * HOW NEAR THE MIDDLE COUNTS AS CENTRED, as a fraction of the box on the axis being asked about.
 *
 * A fraction rather than a constant because "near enough to be centred" scales with the thing it
 * is centred in, and it has to absorb the hand-placed wobble in a home-made file, where nothing
 * is ever exactly on the middle.
 *
 * EXPORTED because the wizard's mapping step reads the same answer off its own render of the
 * artwork, to show the reader which alignment was read from their drawing
 * (`MapSvgFieldsStep.boxFitOf`). Two numbers would be two answers, and the overlay would then
 * say "centred" over a line the runtime had left-aligned. It is filled into the fit runtime
 * (`runtime/svgFit.js`), so the emitted template carries the value rather than a reference to it.
 */
export const SVG_ALIGN_TOL = 0.05;

/**
 * A WRAPPED LINE'S STEP, IN EMS - the leading the ladder assumes where the file gives it none.
 *
 * EXPORTED for the same reason `SVG_ALIGN_TOL` is: the mapping step's overlay draws the room a
 * centred block has, and on that axis the room is HALF A LINE from each edge rather than the gap
 * the designer left, because that gap is half the centring rather than a margin (`measureSvgRoom`,
 * runtime/svgFit.js, owner 2026-09-02). Two spellings of half a line would be two rooms.
 */
export const SVG_LINE_HEIGHT = 1.2;

/**
 * A SHAPE THIS MUCH OF THE FRAME IS A BACKPLATE, not a box: it holds every line there is. The
 * mapping step will not group by one (`withoutBackplates`), and the fit asks one LAST, after the
 * bar a line sits on - an exporter's unfilled artboard rectangle beat a tall name's bar and the
 * name ran off the frame (review of 2026-11-20). One number, filled into the runtime.
 */
export const SVG_BACKPLATE_SHARE = 0.7;

/** A FIGURE: digits and the marks a score or a clock carries, and no letters. A centred figure
 *  keeps no side margin beyond its own glyphs' bearings (`svgAlignOf`, runtime/svgFit.js), so a
 *  score drawn as "0" paints "100" at the drawn size while its plate holds it. EXPORTED for the
 *  mapping step's mirror (`boxFitOf`); the runtime's `svgIsFigure` is this rule in ES5, and the
 *  fit-rungs mirror gate compares the two. */
export function isSvgFigure(value: string): boolean {
  return /[0-9]/.test(value) && !/[^0-9\s:.,'+%\u2212\u2013-]/.test(value);
}

/** Stand-in used only when a preview (or the catalog baseline) renders the variant before an
 *  SVG exists. Deterministic on purpose - the baselines hash the emitted panes. */
const NO_SVG: DesignSvg = {
  markup:
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 270">` +
    `<rect width="960" height="270" fill="rgba(10,12,16,0.86)"/></svg>`,
  width: 960,
  height: 270,
  fields: [],
  images: [],
  outlines: [],
  fonts: [],
};

/**
 * A RUNTIME FILE AS THE GRAPHIC GETS IT (`runtime/`, plain ES5 so it lints as what it is). Each
 * `__NAME__` token is replaced by its value, so the emitted text carries the value rather than a
 * reference to it. A Windows checkout writes the file with CRLF line ends; the graphic gets LF
 * either way, so the emitted bytes never depend on the machine that built them. A token left
 * without a value throws here, where every build and test meets it, rather than on air.
 */
function fillRuntime(text: string, values: Record<string, string | number>): string {
  let out = text.replace(/\r\n/g, '\n');
  for (const [name, value] of Object.entries(values)) out = out.split(`__${name}__`).join(String(value));
  const unfilled = /__[A-Z][A-Z0-9_]*__/.exec(out);
  if (unfilled) throw new Error(`fillRuntime: ${unfilled[0]} has no value`);
  return out;
}

/**
 * The overflow-only text fit (plan §3): SVG text neither wraps nor clips, so a longer
 * operator value would simply run past the artwork. The runtime records each bound node's
 * original length on first measure and applies `textLength` + `lengthAdjust` ONLY when a new
 * value overflows it - never distorting by default, mirroring the raster flow's
 * shrink-not-condense rule. Design-owned JS OUTSIDE the marked region, so the data
 * conversion and every export carry it untouched.
 *
 * ONE FIT PER GRAPHIC (plan §6b). This runtime measures BOTH kinds of line an imported SVG
 * can carry: the `<text>`/`<tspan>` layers the designer drew, and the HTML lines PLACED on the
 * artwork afterwards - an outlined-text stand-in (plan §1.A) or a field added later. The
 * placed ones used to have a fit of their own (`fitPlacedText`, templates/shared/textFit.ts,
 * which the RASTER import still uses) with no room measurement, no height check and no
 * overflow report - so the operator's too-long warning covered the drawn text and went silent
 * on an outlined-text field. `blocks/designLayout.ts` now leaves a template carrying this
 * ladder alone, and update() calls this one hook instead of two.
 *
 * The room a PLACED line gets is its own SLOT - the width its wrapper declares - because
 * nothing was drawn behind it to measure a margin from. The slot is authored (measured from
 * the outlined group's box, or dragged on the canvas), which is why it beats any rectangle a
 * container search might find under it; and being a width alone, a placed line does not wrap.
 * The full reasoning is plan §6b "THE ROOM RULE FOR A PLACED LINE".
 */
// The runtime is `runtime/svgFit.js`; the leading line break is the one the string always began with.
const SVG_FIT_JS = `\n${fillRuntime(svgFitSource, { PREFIX, SVG_ALIGN_TOL, SVG_LINE_HEIGHT, SVG_BACKPLATE_SHARE, PANEL_SAFE })}`;

/**
 * THE FIT'S BOOT - the two load-time passes and the arrives-later observer - emitted LAST in the
 * design-owned JS, after the layout table and the growth runtime. In a page that is still
 * parsing the passes wait for DOMContentLoaded and the order never showed; in a document that
 * runs the template's JS after the markup is already in the DOM (an inline preview build, and the
 * OGraf wrapper until it held DOM-ready code for the end of the script, issue #964) the first
 * pass runs the moment this statement is reached, and reached before `var NOACG_LAYOUT` it read
 * a hoisted undefined - a growth rule threw, and a declared alignment was silently the derived
 * one, cached for the life of the document.
 */
const svgFitBoot = (smallest: number | undefined, resolution: SpxTemplate['resolution']) =>
  `\n${fillRuntime(svgFitBootSource, {
    PREFIX,
    SVG_FIT_SMALLEST: Math.round(((smallest ?? SVG_SMALLEST_TEXT) * Math.min(resolution.width, resolution.height)) / 1080) + (smallest === undefined ? '' : SMALLEST_SET),
  })}`;

/** THE SMALLEST TEXT that is not reported as too long, in px of a 1080 picture (owner,
 *  2026-12-23). `DesignSvg.smallest` replaces it for one graphic. */
export const SVG_SMALLEST_TEXT = 24;

/** THE TWO POINT SHIFTERS, emitted for a design that grows a panel or fills a gauge: a panel
 *  drawn as a path or a polygon grows by them, and so does a behaviour's gauge drawn that way
 *  (behaviourRuntime.ts `noacgGauge`), which is why they are not inside the growth runtime. */
// The runtime is `runtime/svgShapeShift.js`; it fills no value, so the guard is all it meets.
const SHAPE_SHIFT_JS = `\n${fillRuntime(svgShapeShiftSource, {})}`;

/**
 * THE HUG (docs/SVG_IMPORT_PLAN.md §3), emitted only for a design whose author said its panel
 * grows. Its doctrine is the raster stretch runtime's (importedDesign/stretch.ts): ONE measured
 * value - how far the longest bound line overflows the width it was drawn at - widens the
 * panel, and the text fit above then answers only what the frame's safe margin could not give.
 *
 * Everything is measured in SCREEN px and converted back through each element's own CTM,
 * because a group between the artwork's root and a layer may carry a transform, and comparing
 * raw attribute numbers across two such spaces is how a banner ends up growing the wrong way.
 */
// The runtime is `runtime/svgGrowth.js`. The string always began with a line break and never
// ended with one; the file ends with one, as a file does, so it comes off here.
const SVG_GROWTH_JS = `\n${fillRuntime(svgGrowthSource, { PREFIX, LAYOUT_EL_ATTR }).replace(/\n$/, '')}`;

/**
 * A BUILT IMPORT WITH SAID LINES ADDED to its layout table - what a reimport carries across onto
 * the fields it matched (`svgReimported`): the wrap, alignment and nudge a reader set on the
 * earlier graphic stay set when the artwork changes underneath them, as their titles do. A line
 * the build already says something about keeps the build's answer. A build with no table gets
 * one, right after the fit runtime, which is where the build puts it; null where the build's
 * text is not this module's and the table cannot be placed.
 */
export function withLayoutLines(js: string, add: LayoutLine[], titleOf: (el: string) => string): string | null {
  const have = readLayoutLines(js);
  // What the EARLIER artwork said about a line's place left with that artwork.
  add = add.map((l) => (l.nudge === 'file' ? { ...l, h: undefined, v: undefined, nudge: undefined } : l))
    .filter((l) => l.h || l.nudge || l.wrap === false || l.box || l.max);
  const fresh = add.filter((l) => !have.some((h) => h.el === l.el));
  // A line both sides speak of keeps what the build says and takes the rest: its alignment with the
  // nudge as one answer, its one line and its character limit each their own.
  const both = have.map((h) => {
    const l = add.find((a) => a.el === h.el);
    if (!l) return h;
    // The new artwork's own answer gives way to what the reader set.
    const theirs = h.nudge === 'file' && !!(l.h || l.nudge);
    return {
      ...h,
      ...(theirs ? { h: undefined, v: undefined, nudge: undefined } : {}),
      ...(theirs || (!h.h && !h.nudge) ? { ...(l.h && l.v ? { h: l.h, v: l.v } : {}), ...(l.nudge ? { nudge: true } : {}) } : {}),
      ...(h.wrap === undefined && l.wrap === false ? { wrap: false as const } : {}),
      ...(!h.max && l.max ? { max: l.max } : {}),
    };
  });
  if (fresh.length === 0 && JSON.stringify(both) === JSON.stringify(have)) return js;
  const said = [...both, ...fresh].map((l) => layoutLineJs(l, titleOf(l.el)));
  const table = /var NOACG_LAYOUT = \{[\s\S]*?\n\};/.exec(js);
  if (table) {
    const body = table[0].replace(/,\n {2}\/\/ Which edge each of these lines[\s\S]*?\n {2}lines: \[[\s\S]*?\n {2}\]/, '');
    const rows = /\n {2}rules: \[\n([\s\S]*?)\n {2}\]/.exec(body)?.[1];
    if (rows === undefined) return null;
    const rebuilt = /var NOACG_LAYOUT = \{[\s\S]*?\n\};/.exec(layoutTableJs(rows ? [rows] : [], said))![0];
    return js.replace(table[0], () => rebuilt);
  }
  const at = js.indexOf(SVG_FIT_JS);
  if (at === -1) return null;
  const end = at + SVG_FIT_JS.length;
  return `${js.slice(0, end)}\n${layoutTableJs([], said)}${js.slice(end)}`;
}

/** The smallest size as a build writes it: the author's own is told from the default by its mark. */
const SMALLEST_SET = ' /* set by the author */';
const SMALLEST_LINE = /^SVG_FIT_SMALLEST = (\d+)( \/\* set by the author \*\/)?;/m;

/** `js` with the smallest size the author set on the earlier version of the graphic, on this one's
 *  frame, unless the author set one this time too. */
export function withSmallestText(js: string, prior: { js: string; resolution: SpxTemplate['resolution'] }, resolution: SpxTemplate['resolution']): string {
  const was = SMALLEST_LINE.exec(prior.js);
  if (!was?.[2] || SMALLEST_LINE.exec(js)?.[2]) return js;
  const px = Math.round((Number(was[1]) * Math.min(resolution.width, resolution.height)) / Math.min(prior.resolution.width, prior.resolution.height));
  return js.replace(SMALLEST_LINE, `SVG_FIT_SMALLEST = ${px}${SMALLEST_SET};`);
}

/** The shared update()'s optional placed-text hook line (templates/shared/base.ts runtimeJs).
 *  An imported SVG REPLACES it with its own: its ladder (runtime/svgFit.js) fits the placed
 *  lines too, so this design calls one fit rather than two (plan §6b). Matched by shape, like
 *  blocks/designLayout does. */
const PLACED_TEXT_HOOK = `  // Designs that fit text to a fixed slot re-measure here (no-op otherwise).
  if (typeof fitPlacedText === 'function') fitPlacedText();`;
const SVG_FIT_HOOK = `  // The fit ladder re-measures here - every text layer, the ones the SVG drew and the ones
  // placed on it alike (no-op otherwise).
  if (typeof fitSvgText === 'function') fitSvgText();`;

/**
 * THE CLOCK'S HALF OF update() (templates/behaviours/clock.ts). The time layer IS the clock's
 * field, so once update() has written the operator's value into it the match clock adopts that
 * value as the clock's own truth: a changed time corrects it, a resend is painted over with the
 * running time (`matchClockUpdate`). Before the fit, so the ladder measures the time on air and
 * never a raw wire value.
 *
 * A DURATION also takes its LENGTH from the field: a time typed while the graphic is OFF AIR is
 * what the next Take, and every Reset after it, counts down from, as the countdown's minutes were,
 * so an operator sets the length without a second field. On air every typed time is a correction,
 * paused or running, and leaves the length alone. Off air is the machine's own answer: its main
 * group rests in its off state before the Take and after the Out (blocks/animMachine.ts
 * `MAIN_GROUP_ID`, `OFF_STATE_ID`; written out, since templates import nothing from blocks/).
 * Only a `CLOCK_TIME` is a length; anything else stays a correction.
 */
function importedClockJs(duration: boolean): string {
  return `// ---- The clock's field (the time layer IS it) ----
// THE FIT'S LINE SURVIVES THE TICK. A time the fit centred in its box rides one tspan whose dy
// carries the snap (svgPaintLines), and the match clock's paint replaces the whole text every
// second, which would drop the line back to its drawn baseline. So the paint is wrapped: the
// new time goes into that same tspan, and the fit's size and squeeze on the layer stay as set.
// A TIME THAT GROWS WIDER THAN THE FIT MEASURED IS FITTED AGAIN (#1884): a count-up at 10:00 or
// 1:00:00, or any tick whose figures are wider in a proportional face. The width the fit leaves is
// recorded each time it runs, and a tick that paints wider runs it once more; a narrower time
// already fits, so no other tick fits anything. A paint inside update() leaves it to update()'s
// own fit, which runs straight after.
var importedClockMatchPaint = paintMatchClock;
var importedClockFitted = -1;     // the time's width when the fit last ran, or -1 before it has
var importedClockUpdating = false;
function importedClockWidth(el) {
  try { return el.getBBox().width; } catch (e) { return -1; }   // not rendered: nothing to measure
}
if (typeof fitSvgText === 'function') {
  var importedClockFit = fitSvgText;
  fitSvgText = function () {
    importedClockFit.apply(this, arguments);
    var el = matchClockEl();
    if (el) importedClockFitted = importedClockWidth(el);
  };
}
paintMatchClock = function () {
  var el = matchClockEl();
  var line = el && el.children.length === 1 && el.firstElementChild.tagName === 'tspan' ? el.firstElementChild : null;
  importedClockMatchPaint();
  if (line && el.firstElementChild !== line) {
    line.textContent = el.textContent;
    el.textContent = '';
    el.appendChild(line);
  }
  if (!el || importedClockUpdating || importedClockFitted < 0) return;   // -1 too where no fit is emitted
  if (importedClockWidth(el) > importedClockFitted + 0.5) fitSvgText();
};

// importedClockUpdate(fields): the match clock adopts what update() just wrote into its layer.
${duration ? `var importedClockLast = null;     // the clock field's last value, to tell a typed time from a resend
var importedClockTakeAt = null;   // the origin the wire last stamped, for the next start
` : ''}function importedClockUpdate(fields) {
  var el = matchClockEl();
  if (!el || !fields || !Object.prototype.hasOwnProperty.call(fields, el.id)) return;
  importedClockUpdating = true;
  try { matchClockUpdate(el.id, fields[el.id]); } finally { importedClockUpdating = false; }
${duration ? `  // Off air the duration's field supplies the next Take and Reset length.
  var value = String(fields[el.id] == null ? '' : fields[el.id]).trim();
  // Off air the field is the next Take's length, even if it repeats an on-air correction
  // (#1884). Check before the resend guard: a score Update on air still changes no length.
  var offAir = typeof noacgMachineState === 'function' && noacgMachineState().groups.main === 'off';
  if (offAir && /${CLOCK_TIME.source}/.test(value)) el.setAttribute('data-start', value);
  if (value === importedClockLast) return;
  importedClockLast = value;
  // ON THE WIRE the length rides after the origin ("0:21@/0:30/0:30", control/matchClockWire.ts), so a
  // reload and every output learn it; and the origin the wire last stamped is kept for the next
  // start (below): the Take's, which the entrance would otherwise mint again on its first frame.
  var at = value.indexOf('@');
  var length = at === -1 ? '' : (value.slice(at + 1).split('/')[1] || '');
  if (/${CLOCK_TIME.source}/.test(length)) el.setAttribute('data-start', length);
  importedClockTakeAt = matchClockOriginOf(value);
` : ''}}${duration ? `

// THE TAKE'S ORIGIN. The entrance starts a duration (resetMatchClock, startMatchClock) on its first
// frame, off air or on a re-take; its start counts from the origin the wire last stamped when there
// is one, and from now otherwise (a playout host with no wire), so every output counts the same
// second.
var importedClockMatchStart = startMatchClock;
startMatchClock = function () {
  if (importedClockTakeAt !== null) {
    matchClockAt = importedClockTakeAt;
    importedClockTakeAt = null;
  }
  importedClockMatchStart();
};` : ''}`;
}
const IMPORTED_CLOCK_HOOK = `  // The clock adopts its own field's value before the fit measures it (no-op otherwise).
  if (typeof importedClockUpdate === 'function') importedClockUpdate(fields);`;

/** The preset to build with - always one of this category's, whatever a carried-over draft says. */
function designPreset(id: string): AnimPreset {
  return DESIGN_PRESETS.find((p) => p.id === id) ?? DESIGN_PRESETS[0];
}

/** Build the complete SpxTemplate for an imported SVG design. */
export function assembleImportedSvg(o: ResolvedOptions): SpxTemplate {
  const svg = o.designSvg ?? NO_SVG;
  const artworkRoll = isArtworkCredits(svg);
  // Credits in the artwork's own role and name layers, where a saved styled binding builds.
  const styledCredits = artworkRoll ? null : styledCreditsConfig(svg);
  const name = 'Imported SVG design';
  const artworkFields = svgFields(svg);
  // The behaviour's own fields sit AFTER the artwork's, and that order is load-bearing: the
  // behaviour's type shim mirrors it so a control's payload resolves to the right `fN`.
  const behaviour = boundBehaviour(svg, artworkFields);
  const ownFields = behaviour
    ? [...artworkFields, ...behaviour.fields(artworkFields.length)]
    : artworkFields;
  // A layer named QR draws its Join link as a code (svgQr.ts); its field comes LAST, so it moves
  // no field the artwork or the behaviour already numbered.
  const qrAt = hasQrLayer(svg) ? ownFields.length : -1;
  const fields = qrAt === -1 ? ownFields : [...ownFields, qrField(qrAt)];
  // Steps are off: the whole design is one unit - a layer can still be given its own press
  // later, from the timeline.
  const settings = baseSettings({ name, uicolor: '7' }, o, { steps: '1' });
  // Same anchoring rule as the raster import: frame-sized artwork covers the canvas as
  // drawn; anything smaller is a free-floating object and gets a zone.
  const fullFrame = svg.width === o.resolution.width && svg.height === o.resolution.height;
  // Frame-sized artwork is in this frame's own px already, so only the author's size applies.
  const scale = fullFrame ? o.sizeScale : computeScale(o);
  const rootPosition = fullFrame
    ? `  left: 0;                         /* the artwork is frame-sized - it covers the canvas as drawn */
  top: 0;`
    : zoneCssText(zoneWithRoom(o.zone, svg.width * scale, o.resolution), o.nudge, o.resolution);

  // The SVG rides inline, indented to sit inside the box - no asset path, no fetch, so every
  // single-file export target stays single-file.
  const boundSvg = bindSvgMarkup(svg, o.previewMarkers);
  // Indenting every source line would also indent meaningful newlines inside SVG text runs.
  const inlineSvg = artworkRoll ? boundSvg : boundSvg.split('\n').map((line) => `    ${line}`).join('\n');

  // The countdown (plan P2 "clock ftype"): the chosen layer is the clock DISPLAY
  // (`.{prefix}-clock`, painted by the shared runtime), and the operator's minutes live in a
  // hidden data source the runtime reads - the exact contract every catalog countdown uses.
  const clock = countdownIndex(svg);
  const clockField = clock === -1 ? null : artworkFields[clock];
  // The CLOCK part drives the match clock through its own time layer (svgBind.ts), and never the
  // countdown engine above: `countdownIndex` is -1 on a design that carries it.
  const matchClock = boundClock(svg);
  const clockHolder = clockField
    ? `
    <!-- ${escapeHtml(clockField.title)} (${clockField.field}) - the countdown's length in minutes, written by SPX
         and read by the clock runtime in template.js; the drawn clock layer shows the count. -->
    <div id="${clockField.field}" class="${DATA_SOURCE_CLASS}">${clockField.value}</div>`
    : '';
  // The credits list (docs/END_CREDITS.md): the same contract as the clock - the drawn Credits
  // text is the SAMPLE the roll copies its looks from, and the operator's whole list lands in
  // this holder for the roll engine to render (creditsRoll.ts). Escaped, because a sample may
  // carry an ampersand and the holder is markup.
  const credits = creditsIndex(svg);
  const artworkCredits = creditsArtworkFields(svg);
  const creditsField = credits === -1 ? null : artworkFields[credits];
  const creditsHolder = artworkRoll
    ? artworkFields.filter((_, i) => artworkCredits.has(i)).map((field) => `\n    <div id="${field.field}" class="${DATA_SOURCE_CLASS}"></div>`).join('')
    : creditsField && styledCredits
    ? `
    <!-- ${escapeHtml(creditsField.title)} (${creditsField.field}) - the whole credit list, one line per role or name,
         written by SPX and drawn by the credits engine in template.js in your own role and name
         layers. Its line breaks are the list, so the code formatter leaves it as written. -->
    <!-- prettier-ignore -->
    <div id="${creditsField.field}" class="${DATA_SOURCE_CLASS}">${escapeHtml(creditsField.value)}</div>`
    : creditsField
    ? `
    <!-- ${escapeHtml(creditsField.title)} (${creditsField.field}) - the whole credit list, one line per name, written
         by SPX and rolled by the credits engine in template.js; the drawn Credits text is its sample.
         Its line breaks are the list, so the code formatter leaves it as written. -->
    <!-- prettier-ignore -->
    <div id="${creditsField.field}" class="${DATA_SOURCE_CLASS}">${escapeHtml(creditsField.value)}</div>`
    : '';

  const html = documentHtml({
    title: name,
    definitionBlock: definitionScriptBlock(settings, fields),
    body: `  <!-- Imported SVG design - your artwork, exactly as exported. The text layers chosen at
       import carry id="f0", "f1", … and update() writes the operator's values straight into
       them; everything else is untouched. -->
  <div class="${PREFIX}">
    <div class="${PREFIX}-box">
${artworkRoll ? '    <!-- prettier-ignore -->\n' : ''}${inlineSvg}${clockHolder}${creditsHolder}${behaviour ? behaviour.html(artworkFields.length) : ''}${qrAt === -1 ? '' : qrHolderHtml(qrAt)}
    </div>
  </div>`,
  });

  const fontCss = svgFontCss(svg);
  const css = `/* ${name} - generated by NoaCG Studio. Edit freely: this file is yours. */

${rootVarsCss(o, resolveHeadingFont(o).stack, scale, { typeScale: false })}

${fontCss ? `${fontCss}\n\n` : ''}${resetCanvasCss(o.resolution)}

/* ── Root position ── */
.${PREFIX} {
  position: absolute;
${rootPosition}
  opacity: 0;                      /* hidden until play() runs the entrance */
}

/* ── The design unit: the SVG and its bound text animate together as one box. ── */
.${PREFIX}-box {
  position: relative;              /* a placed HTML field (over outlined text) positions against it */
  width: calc(${svg.width}px * var(--scale));  /* the artwork's own width drives the size */
  will-change: transform, opacity; /* hint the browser: this element animates */
}
.${PREFIX}-art {
  display: block;
  width: 100%;                     /* fills the box - so --scale resizes art and text together */
  height: auto;                    /* the viewBox keeps the aspect */
}
${svg.outlines.length > 0 ? `
/* Outlined text replaced by a live field: the original shapes stay in the file, hidden.
   Delete this rule to see them again beside the text that stands in for them. */
.${PREFIX}-outlined {
  display: none;
}
` : ''}${(svg.hidden?.length ?? 0) > 0 ? `
/* Text the author took off the artwork: the layer stays in the file, hidden.
   Delete this rule to put the designer's own words back. */
.${PREFIX}-removed {
  display: none;
}
` : ''}${clockField || behaviour || qrAt !== -1 ? `
${dataSourceCss}
` : ''}${behaviour?.css ? `
${behaviour.css}
` : ''}${qrAt !== -1 ? `
${QR_CSS}
` : ''}${creditsField ? `
${artworkRoll ? creditsArtworkCss(PREFIX) : styledCredits ? creditsStyledCss(PREFIX) : creditsRollCss(PREFIX)}
` : ''}`;

  const preset = designPreset(o.animation.presetId);
  const ease = resolveEasing(o.animation.easing, preset.autoEase);
  // What the design says about its layout: a growth rule, a line the author aligned.
  const grows = layoutRules(svg).length > 0;
  const aligned = saidLines(svg).length > 0;
  const cfg: PresetConfig = {
    prefix: PREFIX,
    lineCount: 0, // the design presets animate the whole box; the SVG's text is inside it
    hasAccent: false,
    // The artwork's own top-level layers - what the per-layer stagger walks. Read off the
    // emitted HTML by the same function emitPresetRegion uses, so create and re-apply agree.
    layers: svgLayerSelectors(html),
    fields: svgFieldSelectors(html),
    steps: false,
    speed: o.animation.speed,
    easeIn: ease.easeIn,
    easeOut: ease.easeOut,
  };

  // The clock runtime is design-owned JS outside the marked region, like the SVG fit: the
  // data conversion and every preset swap leave it alone, and the presets only CALL it.
  // A bound behaviour repaints on every update() for the reason quiz/shared.ts gives: a data
  // write must never erase a state the machine still holds, and a snap recovery replays states
  // with callbacks suppressed, so the trailing update() is what puts the drawn states back. It
  // is also where a LIVE VOTE's bars move: data never causes a transition, so the tally animates
  // inside whatever state the board is in (docs/GRAPHIC_BEHAVIOUR_PLAN.md §12).
  // A bound countdown re-derives its length from the value just written - the same hook the
  // catalog's own countdowns call, so an imported clock answers Update identically (the
  // reasoning is in shared/clock.ts). Emitted only for a design that actually bound one.
  const clockHook = `  if (typeof clockDataUpdated === 'function') clockDataUpdated();  // the countdown's length (below)`;
  // A bound credits list rebuilds its rows from the value just written, in the sample's looks.
  const creditsHook = `  if (typeof creditsDataUpdated === 'function') creditsDataUpdated();  // the credit roll's rows (below)`;
  const js =
    runtimeJs(name, preset.emit(cfg)).replace(
      PLACED_TEXT_HOOK,
      `${matchClock ? `${IMPORTED_CLOCK_HOOK}\n` : ''}${behaviour?.preFitHook ? `${behaviour.preFitHook}\n` : ''}${SVG_FIT_HOOK}${behaviour ? `\n${behaviour.updateHook}` : ''}${clockField ? `\n${clockHook}` : ''}${creditsField ? `\n${creditsHook}` : ''}${qrAt !== -1 ? `\n${QR_HOOK}` : ''}`,
    ) +
    SVG_FIT_JS +
    // The relationship TABLE rides only for a design that declares something in it - a growth
    // rule, or a line's alignment - and the growth runtime that loops the rules only with a rule
    // to loop: a board emits neither and cannot move (plan §6c). A board whose author aligned one
    // line gets the table and no growth runtime, and still cannot move.
    (grows || aligned
      ? `\n${layoutDataJs(
          svg,
          // The comment above each rule names the element the way the reader knows it: a bound
          // field by its operator title, anything else (the usual case - a panel rect) by the
          // layer name the designer gave it in their own file.
          (id) =>
            svg.fields.find((f) => f.candidateId === id)?.title ?? candidateLabel(svg, id) ?? 'Layer',
        )}${grows ? SVG_GROWTH_JS : ''}`
      : '') +
    '\n' +
    (clockField ? `\n${clockRuntimeJs(PREFIX, clockField.field)}\n` : '') +
    (matchClock ? `\n${matchClockJs(PREFIX, { target: matchClock.mode === 'target-time' })}\n\n${importedClockJs(matchClock.mode === 'duration')}\n` : '') +
    // The point shifters a path panel grows by and a path gauge fills by.
    (grows || behaviour?.fillsGauge ? `\n${SHAPE_SHIFT_JS}` : '') +
    (behaviour ? `\n${behaviour.js(artworkFields.length, grows)}` : '') +
    // AFTER the behaviour's table: the roll engine reads its field ids out of NOACG_BEHAVIOUR the
    // moment it first renders, and in a document whose markup is already parsed that is now.
    (creditsField ? `\n${artworkRoll ? (isWholeArtworkCredits(svg) ? creditsWholeRuntimeJs(PREFIX, o.resolution.height) : creditsArtworkRuntimeJs(PREFIX, o.resolution.height, creditsArtworkLayers(svg).length > 0)) : styledCredits ? creditsStyledRuntimeJs(PREFIX, styledCredits) : creditsRollRuntimeJs(PREFIX, creditsShipsFaces(svg))}` : '') +
    (qrAt !== -1 ? qrRuntimeJs(qrAt) : '') +
    svgFitBoot(svg.smallest, o.resolution);

  // The design presets know nothing of clocks, so the lifecycle hooks are added to the DATA
  // (the step-calls model, docs/STATE_MACHINE_SCHEMA.md): startClock as the entrance lands,
  // stopClock the moment the exit begins - exactly what the catalog's countdown presets emit.
  const withLifecycleCalls = clockField || creditsField || artworkRoll
    ? (data: AnimData): AnimData => {
        const steps = data.steps.map((s) => ({ ...s }));
        const enter = steps[0];
        const out = steps[steps.length - 1];
        if (clockField) {
          enter.calls = [...(enter.calls ?? []), { time: enter.duration, call: 'startClock' }];
          out.calls = [...(out.calls ?? []), { time: 0, call: 'stopClock' }];
        }
        if (creditsField || artworkRoll) {
          out.calls = [...(out.calls ?? []), { time: 0, call: 'stopCreditsRoll' }];
        }
        return { ...data, steps };
      }
    : undefined;

  const template: SpxTemplate = {
    name,
    type: 'imported-design',
    resolution: o.resolution,
    fps: o.fps,
    html,
    css,
    js,
    fields,
    settings,
    // The SVG is inline; only embedded font files ride as assets.
    assets: svg.fonts.filter((f) => f.customFont).map((f) => f.customFont!.asset),
    // The countdown's layer is the clock display and the credits layer is the roll's sample,
    // not text fields - both left out here.
    layers: svg.fields.flatMap((f, i) =>
      i === clock || i === credits || artworkCredits.has(i)
        ? []
        : [{ id: `f${i}`, type: 'text' as const, label: f.title, fieldId: `f${i}`, text: f.sample, styles: {} }],
    ),
  };

  // Compose the two data refinements: the clock's lifecycle calls, then the behaviour's own extra
  // step (the quiz's Reveal, the vote's Result). Order matters only in that the clock's
  // `stopClock` must stay on the LAST step, and the extra step is spliced in front of it - so
  // the behaviour's refinement runs second.
  const refine =
    withLifecycleCalls || behaviour
      ? (data: AnimData): AnimData => {
          const withCalls = withLifecycleCalls ? withLifecycleCalls(data) : data;
          return behaviour ? behaviour.steps(withCalls) : withCalls;
        }
      : undefined;
  const built = convertToDataRegion(template, refine);
  // The machine last, on the finished data: `attachMachine` derives the default path from the
  // steps, so the behaviour's own step has to already be there when the arc's path events
  // (`judge`, `result`) are compiled onto it.
  return behaviour ? attachMachine(behaviour.type(svg), built) : built;
}

export const IMPORTED_SVG: TemplateVariant = {
  id: 'svg01',
  category: 'imported-design',
  name: 'Imported SVG design',
  styleTag: 'minimal',
  description: 'Your own SVG artwork, its text layers bound as editable fields.',
  maxLines: 3,
  suggestedLines: [],
  // The fields are the SVG's own text layers, chosen at import - never an open line list.
  fieldPlan: { kind: 'fixed', reason: 'The fields are the SVG’s own text layers, chosen at import.' },
  // The artwork IS the design - a logo drawn into it needs no slot from us.
  logo: 'none',
  // The whole-unit presets plus the per-layer stagger - only an SVG has layers to stagger.
  animationPresets: ['design-fade', 'design-slide', 'design-pop', 'design-blur', 'design-stagger'],
  defaultPalette: paletteById('ivory'),
  defaultFontId: 'inter',
  defaultZone: 'bottom-left',
  create(options?: WizardOptions) {
    return assembleImportedSvg(resolveOptions(IMPORTED_SVG, options));
  },
};
