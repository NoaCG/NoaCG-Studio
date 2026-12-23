// gate: factory
// needs: browser
// guards: src/templates/importedDesign/**, src/assets/svgImport.ts, src/templates/behaviours/**, src/components/wizard/import/**, src/model/fonts.ts, public/fonts/**, e2e/fixtures/svg-corpus/**, e2e/fixtures/jev-svg/**, docs/svg-samples/alert.svg, docs/tutorials/template-library/SVG/**, docs/research/editor-design-review-2026-09-17/f2-nested-scorebug.svg, scripts/ladder-values.mjs
//
// THE FIT LADDER'S RUNGS AND THE STEP'S MIRROR OF THEM, ON EVERY CORPUS FILE, WITHOUT THE WIZARD.
//
// The runtime every imported SVG carries is loaded here as text, filled the way `svg.ts` fills it,
// into a blank page holding one corpus file's bound artwork and its layout table, and nothing else:
// no template script, no timeline. Three of the four runtime files are loaded: `svgFit.js`, and
// `svgShapeShift.js` and `svgGrowth.js` where the table carries a growth rule. `svgFitBoot.js` is
// not: it only wires `refitSvgText` to the page's load, font and resize events, and the test calls
// the passes itself instead. The
// rungs are then driven by calling the runtime's own functions (`svgRestAndMeasure`, `fitSvgText`,
// `refitSvgText`, which run `measureSvgRoom`, `growSvgLayout` and `growSvgHeights`), and each
// contract rule of `src/templates/importedDesign/AGENTS.md` is asserted on every file it applies
// to, at rest and at every `LADDER_VALUES` length:
//
//   room          a line's room stops at its box's edge: unless it is reported too long, it never
//                 paints out of its box sideways
//   neighbour     a line's room stops at what is drawn beside it on its own rows (to its right,
//                 and to its left as well for a centred or end-anchored line, which grows
//                 leftwards): unless it is reported too long, it never paints across the neighbour
//                 that pens it. Which thing pens which line is found here, from the artwork's
//                 geometry at rest, never from the runtime's own `svgFitNeighbour` or
//                 `room.penned`, so a runtime that stops finding the neighbour fails this rung rather than
//                 skipping it
//   snap          a line the designer centred is anchored on its box's middle, and a block centred
//                 vertically sits on its band's middle, whatever its length
//   margin        growth never passes the margin the design kept on the anchored side, mirrored
//                 and floored at the row's safe margin, and never leaves the frame
//   settle        a second pass, and a full re-measure, give the same artwork to the byte
//   fits          the artwork at rest is the design, and a value the room holds is painted at the
//                 drawn size on one line, unreported, and moves nothing (a panel marked `hug` may
//                 close up around it, never widen; scripts/svg-panel-hug.test.mjs)
//   floors        type never goes below 30% of its drawn size, anything below 55% is reported, and
//                 a squeeze never goes past 70% of the glyphs' own advance and is always reported
//   overlap       no two bound lines paint over each other unless one of them is reported (#3652):
//                 a block wraps only into room already drawn, so a long value never covers another
//                 line on air with no warning. Two lines the designer drew overlapping are left out.
//                 Asked on the corpus, on the jev-svg development designs and on the sample designs
//                 whose long text once covered another line (#3812), which are asked `room` too
//
// Every rule must hold on at least MIN_FILES corpus files, so a corpus or a rule that stops
// reaching the case it is about fails here rather than passing on nothing. Where the runtime
// breaks a rule today, the file is a finding (D10, below) in RUNG_FINDINGS, fixed in its own
// pull request and never here; the test fails when that list changes.
//
// THE MIRROR GATE. The mapping step measures each line's box, alignment and insets on its own
// render of the artwork (`stageMeasure.ts`: `panelOfEachLine`, `boxFitsOf`, and `stageRoom.ts`, the
// port of the runtime's room), and the runtime measures the same things in the graphic
// (`svgFitPanel`, `svgAlignOf`, `measureSvgRoom`). The two cannot share code, so this compares them for every bound line of every
// corpus file, twice: which BOX each side chose, and, on the runtime's box, what each side READS
// (the box in the line's own units, the alignment, the nudge and the inset on each axis). A
// disagreement is a finding (docs/work-specs/svg-import-engine/spec.md D10): listed in
// MIRROR_FINDINGS below and printed on every run, never fixed here. The test fails only when the
// list changes (compared on Linux, where CI runs it: MIRROR_PINNED), so a new drift cannot land
// silently and a fixed one is taken off on purpose.
//
//   node --test scripts/svg-fit-rungs.test.mjs
//   SVG_FIT_RUNGS_SHOW=1 node --test scripts/svg-fit-rungs.test.mjs   # print every mirror finding as code to paste
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { LADDER_VALUES } from './ladder-values.mjs';
import { measured } from './measured.mjs';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const CORPUS = root('e2e/fixtures/svg-corpus/');
const FONTS_DIR = root('public/fonts/');
const RUNTIME = root('src/templates/importedDesign/runtime/');
/** The origin the bundled font files are served from inside the page. Never a real host. */
const ORIGIN = 'http://svg-fit-rungs.harness';
/** A rule must reach at least this many corpus files, or it is not testing the corpus. */
const MIN_FILES = 10;
/** THE MIRROR'S RECORD IS LINUX'S, where CI runs it. Two lines sit on an edge another platform's
 *  glyph hinting crosses (a webfont's fallback moves which plate the step groups a line under; an
 *  inset lands either side of its tolerance), so elsewhere the findings are measured and their
 *  differences listed in the skip message, not compared - the pass harness's RUNTIME_PINNED rule. */
const MIRROR_PINNED = process.platform === 'linux';
/** What the step and the runtime were last recorded disagreeing about (D10). Re-recorded on purpose,
 *  with the reason in the pull request: SVG_FIT_RUNGS_SHOW=1 prints the list as code. Issue #1145.
 *  Every entry left is a DELIBERATE difference, argued beside it (#2622). */
const MIRROR_FINDINGS = [
  // A stroked CIRCLE holds this subtitle, and the runtime measures in any drawn shape. The step's
  // boxes are the importer's shape inventory (assets/svgImport.ts), which offers rects, paths and
  // polygons only, so the step falls back to the backplate. Widening that inventory changes the
  // box picker and the growth offers on every file, so it is its own change. The law agrees: on
  // the runtime's circle the step reads the same room.
  'inkscape-text-on-path-bumper f1: box: the step and the runtime choose different boxes',
];
const RULES = ['room', 'neighbour', 'snap', 'margin', 'settle', 'fits', 'floors', 'overlap'];
/** The corpus files on which the runtime breaks a rung today (D10), by rung. */
const RUNG_FINDINGS = {};

const SPECS = [
  ['assets/svgImport.ts', 'NOACG_SVG'],
  ['components/wizard/import/draft.ts', 'NOACG_DRAFT'],
  ['templates/importedDesign/svg.ts', 'NOACG_IMPORTED'],
  ['components/wizard/import/stageMeasure.ts', 'NOACG_STAGE'],
  ['model/fonts.ts', 'NOACG_FONTS'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));

const corpus = readdirSync(CORPUS)
  .filter((f) => f.endsWith('.svg') && existsSync(`${CORPUS}${f.replace(/\.svg$/, '.expect.json')}`))
  .map((f) => ({
    name: f.replace(/\.svg$/, ''),
    markup: readFileSync(`${CORPUS}${f}`, 'utf8'),
    refuses: JSON.parse(readFileSync(`${CORPUS}${f.replace(/\.svg$/, '.expect.json')}`, 'utf8')).expect?.accepted === false,
  }))
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/** The jev-svg development designs (scripts/jev-svg-baseline.test.mjs), run for the overlap rung:
 *  real exports with stacks, scores and credits the corpus does not draw. */
const JEV = root('e2e/fixtures/jev-svg/');
const jev = JSON.parse(readFileSync(`${JEV}manifest.json`, 'utf8')).files
  .map((f) => ({ name: `jev/${f.id}`, markup: readFileSync(`${JEV}${f.path}`, 'utf8') }));
/** The jev designs on which a rung asked of them breaks today, by rung. */
const JEV_RUNG_FINDINGS = {};
/** The rungs asked of the jev designs. */
const JEV_RULES = ['overlap'];

/** Sample designs whose long text covered another line with neither reported (#3812): a word on a
 *  chip inside a wider card, a title shrunk onto two lines over its subtitle, a tilted scoreboard. */
const SAMPLES = [
  'docs/svg-samples/alert.svg',
  'docs/tutorials/template-library/SVG/match-event.svg',
  'docs/tutorials/template-library/SVG/switch.svg',
  'docs/tutorials/template-library/SVG/choice.svg',
  'docs/tutorials/template-library/SVG/alert.svg',
  'docs/tutorials/template-library/SVG/qr-card.svg',
  'docs/research/editor-design-review-2026-09-17/f2-nested-scorebug.svg',
].map((path) => ({ name: path, markup: readFileSync(root(path), 'utf8') }));
/** A card grown by the author's choice under a small box drawn on other rows, at its right edge. */
const PLAYER_CARD = 'docs/tutorials/template-library/SVG/player-card.svg';
SAMPLES.push({ name: PLAYER_CARD, markup: readFileSync(root(PLAYER_CARD), 'utf8'), grow: 'Stats card' });
/** A strip whose label reads up the screen, told to widen. */
const STRIP = 'a strip label reading up the screen';
/** The same faults in the shapes no sample is drawn in, one drawing each. */
const board = (name, body) => ({ name, markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080" font-family="Inter">${body}</svg>` });
SAMPLES.push(
  board('a chip over the headline that wraps under it', '<rect x="120" y="760" width="1300" height="220" fill="#123"/><rect x="150" y="780" width="160" height="44" fill="#c22"/><text x="165" y="812" font-size="28" fill="#fff">LIVE</text><text x="150" y="890" font-size="56" fill="#fff">Mayor resigns</text><text x="150" y="950" font-size="32" fill="#ccc">City hall</text>'),
  board('a chip with a dot over the headline that wraps under it', '<rect x="120" y="700" width="1300" height="260" fill="#123"/><rect x="150" y="725" width="170" height="50" fill="#c22"/><text x="190" y="760" font-size="28" fill="#fff">LIVE</text><circle cx="172" cy="750" r="8" fill="#fff"/><text x="150" y="860" font-size="56" fill="#fff">Mayor resigns</text><text x="150" y="925" font-size="32" fill="#ccc">City hall</text>'),
  board('two lines on one inner plate beside a tile', '<rect x="120" y="760" width="1300" height="200" fill="#123"/><rect x="120" y="760" width="200" height="200" fill="#c22"/><rect x="330" y="760" width="1000" height="200" fill="#345"/><text x="360" y="850" font-size="60" fill="#fff">Anna Virtanen</text><text x="360" y="920" font-size="34" fill="#ccc">Mayor</text>'),
  board('a tilted bar that widens over a strip below it', '<g transform="rotate(-4 700 500)"><rect x="200" y="400" width="600" height="110" fill="#123"/><text x="230" y="470" font-size="48" fill="#fff">Name</text><rect x="900" y="530" width="400" height="60" fill="#c22"/><text x="920" y="572" font-size="34" fill="#fff">Tag</text></g>'),
  board('a tilted label over a line filling towards it', '<g transform="rotate(-5 700 500)"><rect x="300" y="400" width="900" height="240" fill="#123"/><text x="330" y="470" font-size="44" fill="#fff">Name</text><text x="1170" y="590" font-size="44" text-anchor="end" fill="#fff">Role</text></g>'),
  { ...board(STRIP, '<rect id="Strip" x="0" y="0" width="120" height="1080" fill="#123"/><text transform="matrix(0 -1 1 0 74 880)" font-size="30" fill="#fff">RESULTS LIVE</text><text x="400" y="500" font-size="48" fill="#123">Round one</text>'), grow: 'Strip' },
);
const SAMPLE_RULES = ['room', 'overlap'];
/** Plates whose room above or below is a whole number of extra lines, to half a pixel, so a wrapped
 *  value takes the plate all the way to its vertical margin (#1153). No corpus file does: a block
 *  grows by whole lines, and on each one there the last line that fits stops short of the margin.
 *  The side margins are drawn equal, so nothing widens and all the growth is vertical. */
const CAPPED = [
  board('a card that grows down to its margin', '<rect id="Card" x="720" y="301.8" width="480" height="300" fill="#123"/><text x="750" y="381.8" font-size="60" fill="#fff">Quiz</text>'),
  board('a card that grows up to its margin', '<rect id="Card" x="720" y="482.2" width="480" height="300" fill="#123"/><text x="750" y="752.2" font-size="60" fill="#fff">Quiz</text>'),
];
/** Lines no shape holds, one drawing for each way the runtime bounds one: the step has to read the
 *  room the graphic airs with there too, since it offers "wraps" or "one line" by it (#3669). */
const BARE = [
  board('a name with its score below and to the right', '<rect x="100" y="960" width="1400" height="8" fill="#c22"/><text x="130" y="766" font-size="48">Team name</text><text x="1020" y="845" font-size="36" text-anchor="end">17</text>'),
  board('a name with nothing below it but a far line', '<text x="130" y="300" font-size="48">Team name</text><rect x="100" y="900" width="1400" height="80" fill="#123"/>'),
  board('a line on a picture', '<image x="100" y="700" width="1000" height="300" href="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA="/><text x="130" y="766" font-size="48">Team name</text><text x="1020" y="845" font-size="36" text-anchor="end">17</text>'),
  board('a line on a thick stroke', '<line x1="100" y1="850" x2="1300" y2="850" stroke="#123" stroke-width="260"/><text x="130" y="800" font-size="48">Team name</text>'),
  board('centred and end-anchored lines', '<text x="960" y="300" font-size="60" text-anchor="middle">Season finale</text><text x="1700" y="300" font-size="40" text-anchor="end">LIVE</text><text x="300" y="300" font-size="40">Today</text><rect x="100" y="700" width="1500" height="60" fill="#123"/>'),
  board('a clipped line', '<defs><clipPath id="c"><rect x="100" y="200" width="700" height="200"/></clipPath></defs><g clip-path="url(#c)"><text x="130" y="260" font-size="48">Team name</text></g><rect x="100" y="900" width="1400" height="80" fill="#123"/>'),
  board('a bare line over a boxed line that fills its box', '<text x="700" y="300" font-size="48">Headline</text><rect x="100" y="500" width="1400" height="120" fill="#123"/><text x="130" y="580" font-size="48">Name</text>'),
  board('lines reading up the screen', '<text transform="matrix(0 -1 1 0 300 900)" font-size="48">First name</text><text transform="matrix(0 -1 1 0 500 300)" font-size="36" text-anchor="end">17</text><rect x="800" y="100" width="60" height="800" fill="#123"/>'),
  board('a line reading up a picture', '<image x="100" y="100" width="300" height="800" href="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA="/><text transform="matrix(0 -1 1 0 180 850)" font-size="40">Results</text>'),
  board('a line beside curved text', '<path id="arc" d="M700,300 L1500,300" fill="none"/><text x="130" y="300" font-size="48">Team name</text><text font-size="48" text-anchor="middle"><textPath href="#arc" startOffset="30%">CHAMPIONS</textPath></text><rect x="640" y="420" width="40" height="20" fill="#c22"/><rect x="1500" y="900" width="300" height="80" fill="#123"/>'),
  board('three parts of one line reading up the screen', '<text transform="matrix(0 -1 1 0 300 1000)" font-size="40"><tspan x="0" y="0">First</tspan><tspan x="400" y="0">Second</tspan><tspan x="0" y="200">Third</tspan></text>'),
  board('a line in a circle', '<circle cx="600" cy="500" r="200" fill="#123"/><text x="600" y="515" font-size="48" text-anchor="middle">Team name</text><rect x="1500" y="900" width="300" height="80" fill="#c22"/>'),
  board('a line hanging off an ellipse', '<ellipse cx="600" cy="500" rx="300" ry="60" fill="#123"/><text x="320" y="515" font-size="60">Team name that runs off</text><rect x="1500" y="900" width="300" height="80" fill="#c22"/>'),
  board('tilted lines', '<g transform="rotate(-5 700 500)"><text x="330" y="470" font-size="44">Name</text><text x="1170" y="590" font-size="44" text-anchor="end">Role</text></g><rect x="100" y="900" width="1400" height="80" fill="#123"/>'),
];

// ── THE RUNTIME, FILLED AS svg.ts FILLS IT ────────────────────────────────────────────────────
// The token values are read from the files that declare them, and the page checks that every
// filled text is in the template the real build emitted, so this runs the shipped bytes or fails.
function constant(rel, name) {
  const m = new RegExp(`export const ${name} = (?:'([^']*)'|([0-9.]+));`).exec(readFileSync(root(rel), 'utf8'));
  if (!m) throw new Error(`${rel} declares no ${name}`);
  return m[1] ?? m[2];
}
const TOKENS = {
  PREFIX: constant('src/templates/importedDesign/shared.ts', 'PREFIX'),
  SVG_ALIGN_TOL: constant('src/templates/importedDesign/svg.ts', 'SVG_ALIGN_TOL'),
  SVG_LINE_HEIGHT: constant('src/templates/importedDesign/svg.ts', 'SVG_LINE_HEIGHT'),
  SVG_BACKPLATE_SHARE: constant('src/templates/importedDesign/svg.ts', 'SVG_BACKPLATE_SHARE'),
  PANEL_SAFE: constant('src/templates/importedDesign/svgLayout.ts', 'PANEL_SAFE'),
  LAYOUT_EL_ATTR: constant('src/templates/importedDesign/svgLayout.ts', 'LAYOUT_EL_ATTR'),
};
function filled(file) {
  let out = readFileSync(`${RUNTIME}${file}`, 'utf8').replace(/\r\n/g, '\n');
  for (const [name, value] of Object.entries(TOKENS)) out = out.split(`__${name}__`).join(value);
  const unfilled = /__[A-Z][A-Z0-9_]*__/.exec(out);
  if (unfilled) throw new Error(`${file}: ${unfilled[0]} has no value`);
  return out;
}
const CODE = { fit: filled('svgFit.js'), growth: filled('svgGrowth.js'), shapes: filled('svgShapeShift.js') };

/** Runs in the browser: one corpus file built as the wizard builds it, the step's mirror measured
 *  on the step's own stage, then the runtime loaded alone over the bound artwork and every rung
 *  driven and checked. Returns the observations; the assertions are made in Node. */
const RUNG = async ({ markup, origin, ladder, prefix, ruleNames, declare = null, untick = [], grow = null }) => {
  const code = window.__RUNG_CODE;               // the filled runtime, sent once (below)
  const { NOACG_SVG: R, NOACG_DRAFT: D, NOACG_STAGE: S, NOACG_IMPORTED: B, NOACG_FONTS: FONTS } = window;
  let svg;
  try {
    svg = R.importSvgMarkup(markup);
  } catch (e) {
    return { refused: String(e && e.message ? e.message : e) };
  }
  const draft = D.svgDraftFromImport(svg, { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
  const dsvg = draft.designSvg;
  const inter = FONTS.fontById('inter').file;
  const face = (family, file) =>
    `@font-face{font-family:"${family}";src:url("${origin}/fonts/${file}") format("woff2");font-weight:100 900;}`;
  // A family nothing resolves is drawn in Inter on both sides, so the two renders agree on it.
  const unresolvedFaces = draft.svgFonts.filter((f) => !f.fontId).map((f) => face(f.family, inter)).join('\n');
  // The step's stage declares the faces the template ships (`stageFontCss`), pinned weights included.
  const stageFaces = `${S.stageFontCss(draft.svgFonts, `${origin}/fonts/`)}\n${unresolvedFaces}`;

  // ── THE STEP'S STAGE, as `MapSvgFieldsStep.tsx` renders and reads it (and as the pass harness
  // does): text outside the frame taken off, the growth default its effect proposes.
  const style = document.createElement('style');
  style.textContent = `${stageFaces}
.map-svg-stage svg{display:block;width:100%;height:auto;}
.map-svg-stage[data-reveal] svg *{display:inline !important;visibility:visible !important;}`;
  document.head.appendChild(style);
  const stage = document.createElement('div');
  stage.className = 'map-svg-stage';
  stage.style.cssText = `position:absolute;left:-20000px;top:0;width:${dsvg.width}px;`;
  stage.innerHTML = dsvg.markup;
  document.body.appendChild(stage);
  stage.getBoundingClientRect();
  await document.fonts.ready;
  const ids = [...new Set([...dsvg.groups, ...dsvg.shapes, ...dsvg.candidates, ...dsvg.images, ...dsvg.outlines].map((c) => c.id))];
  const boxes = S.measureBoxes(stage, ids);
  const frameRect = stage.querySelector('svg')?.getBoundingClientRect();
  const outside = new Set(frameRect ? dsvg.candidates.filter((c) => {
    const b = boxes.get(c.id);
    return b && (b.right <= 0 || b.bottom <= 0 || b.left >= frameRect.width || b.top >= frameRect.height);
  }).map((c) => c.id) : []);
  if (draft.svgFields.some((f) => f.on && outside.has(f.candidateId))) {
    draft.svgFields = draft.svgFields.map((f) => (outside.has(f.candidateId) ? { ...f, on: false, whenOff: 'keep' } : f));
  }
  // A DECLARED RUN: every line sent where the grid would send it, so the runtime aligns it by the
  // author's answer (`svgSaidAlign`) and the step is asked with the same answer.
  // AN UNTICKED RUN: rows switched off and kept as artwork, so they bound the bound lines as
  // drawn things and are never lines of their own (the runtime walks only `svgFitNodes`).
  if (untick.length) {
    draft.svgFields = draft.svgFields.map((f, i) => (untick.includes(i) ? { ...f, on: false, whenOff: 'keep' } : f));
  }
  if (declare) {
    draft.svgFields = draft.svgFields.map((f) => (f.on ? { ...f, align: { h: declare.h, v: declare.v }, ...(declare.nudge ? { keepNudge: true } : {}) } : f));
  }
  const said = declare
    ? Object.fromEntries(draft.svgFields.filter((f) => f.on).map((f) => [f.candidateId, { h: declare.h, v: declare.v, ...(declare.nudge ? { nudge: true } : {}) }]))
    : {};
  const onIds = draft.svgFields.filter((f) => f.on).map((f) => f.candidateId);
  draft.svgStretch = S.proposeStretch(stage, dsvg, onIds, S.panelsHoldingText(stage, dsvg, onIds, []), !!draft.svgBehaviour);
  if (grow) {
    const chosen = dsvg.shapes.find((c) => c.label === grow);
    if (!chosen) throw new Error(`no shape is called "${grow}"`);
    draft.svgStretch = { on: true, shapeId: chosen.id, axis: 'xy' };
  }

  // THE STEP'S HALF OF THE MIRROR: the box each row is grouped under and what `boxFitsOf` reads in
  // it, exactly as the step's layout effect asks (every text row, ticked or not, for the grouping).
  const allMarkerIds = [
    ...draft.svgFields.map((f) => f.candidateId),
    ...draft.svgOutlines.filter((f) => f.box).map((f) => f.candidateId),
  ];
  // The box the step measures a line's room in is its HOLDER, a full-frame backplate included,
  // because that is the box the runtime measures in. The checklist GROUPS by the holder less
  // the backplate (`withoutBackplates`): a deliberate difference of headings, not of room - a
  // backplate is a heading over every row rather than a grouping of any - so it is not compared.
  const grouped = S.panelOfEachLine(stage, dsvg, allMarkerIds);
  const boundIds = [
    ...draft.svgFields.filter((f) => f.on).map((f) => f.candidateId),
    ...draft.svgOutlines.filter((f) => f.on && f.box).map((f) => f.candidateId),
  ];
  const SHAPES = 'rect, path, polygon, ellipse, circle';
  const stageShapes = [...stage.querySelector('svg').querySelectorAll(SHAPES)];
  const shapeIndex = (el) => (el ? stageShapes.indexOf(el) : -1);
  const markerEl = (id) => stage.querySelector(`[data-noacg-candidate="${id}"]`);
  const fitWords = (fit) => fit && {
    box: { x: fit.box.x, y: fit.box.y, w: fit.box.width, h: fit.box.height },
    h: fit.drawn.h, v: fit.drawn.v, nudgeX: fit.nudge.x, nudgeY: fit.nudge.y, insetX: fit.insetX, insetY: fit.insetY, type: fit.type,
  };
  // The runtime's own box is offered to `boxFitsOf` under its marker, or a marker of its own,
  // which is how the step names a box: the law is then compared on one box, whichever box each
  // side would choose. Every line at once, as the step measures them, so two lines facing each
  // other share their gap here as they do there.
  const stepOn = (lineToShape) => {
    const temp = [];
    const pairs = [];
    for (const [lineId, shapeIdx] of lineToShape) {
      const el = stageShapes[shapeIdx];
      if (!el) continue;
      let id = el.getAttribute('data-noacg-candidate');
      if (id == null) {
        id = `__mirror_${shapeIdx}__`;
        el.setAttribute('data-noacg-candidate', id);
        temp.push(el);
      }
      pairs.push([lineId, id]);
    }
    // The step measures every row with a holder, ticked or not (MapSvgFieldsStep), so an
    // unticked row is handed over too, in its own holder.
    for (const f of draft.svgFields) if (!f.on && grouped[f.candidateId]) pairs.push([f.candidateId, grouped[f.candidateId]]);
    try {
      const fits = S.boxFitsOf(stage, pairs, boundIds, { said });
      return Object.fromEntries(Object.entries(fits).map(([k, v]) => [k, fitWords(v)]));
    } finally {
      for (const el of temp) el.removeAttribute('data-noacg-candidate');
    }
  };
  const options = D.svgDesignOptions(draft);
  const lineOf = options.fields.map((f, i) => ({ id: `f${i}`, candidateId: f.candidateId }));
  const stepSide = {};
  for (const l of lineOf) {
    const boxId = grouped[l.candidateId] ?? null;
    // -1: no box; -2: a box that is not a shape (a group), which the runtime never measures in;
    // -3: a box the step names and its stage does not hold.
    const boxEl = boxId ? markerEl(boxId) : null;
    stepSide[l.id] = {
      boxIndex: !boxId ? -1 : !boxEl ? -3 : shapeIndex(boxEl) < 0 ? -2 : shapeIndex(boxEl),
      candidateId: l.candidateId,
    };
  }

  // ── BUILD, as the harness and the wizard build it.
  let template = B.IMPORTED_SVG.create({ designSvg: options });
  template = D.withSvgImportPasses(template, draft);
  // The table rides for a growth rule OR a line an author aligned; the growth runtime and its
  // shifters only for a rule (svg.ts), so the page loads what the template carries.
  const table = (template.js.match(/var NOACG_LAYOUT = \{[\s\S]*?\n\};/) || [null])[0];
  const shipped = { fit: template.js.includes(`\n${code.fit}`) };

  // ── THE RUNG PAGE: the template's css, the bound artwork and its placed lines, no script.
  const parsed = new DOMParser().parseFromString(template.html, 'text/html');
  for (const s of [...parsed.querySelectorAll('script')]) s.remove();
  document.getElementById('rung')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'rung';
  frame.style.cssText = `position:fixed;left:0;top:0;width:${template.resolution.width}px;height:${template.resolution.height}px;border:0;`;
  await new Promise((resolve) => {
    frame.onload = resolve;
    frame.srcdoc = `<!doctype html><html><head><base href="${origin}/"><style>${unresolvedFaces}</style><style>${template.css}</style></head><body>${parsed.body.innerHTML}</body></html>`;
    document.body.appendChild(frame);
  });
  const w = frame.contentWindow;
  const doc = w.document;
  doc.body.getBoundingClientRect();
  await Promise.all([...doc.fonts].map((f) => f.load().catch(() => null)));
  await doc.fonts.ready;

  const art = doc.querySelector(`.${prefix}-art`);
  const box = doc.querySelector(`.${prefix}-box`);
  const artShapes = [...art.querySelectorAll(SHAPES)];
  // The two renders are one parse of one markup, so a shape is the same shape at the same index.
  const sameShapes = artShapes.length === stageShapes.length
    && artShapes.every((el, i) => el.tagName === stageShapes[i].tagName);

  // LOAD THE RUNTIME, in the order the template carries it: the fit (its parse-time pass records
  // the drawn values), the table, and the growth and its shifters only where a rule exists.
  w.eval(code.fit);
  // The rungs skip a line reported too long. The 24 px warning reports small type on top of that, so
  // it is off here, where it would only hide lines; scripts/svg-panel-hug.test.mjs asks it.
  w.SVG_FIT_SMALLEST = 0;
  if (table) w.eval(table);
  const rules = !!table && w.NOACG_LAYOUT.rules.length > 0;
  shipped.growth = template.js.includes(`\n${code.growth.replace(/\n$/, '')}`) === rules;
  shipped.shapes = !rules || template.js.includes(`\n${code.shapes}`);
  if (rules) {
    w.eval(code.shapes);
    w.eval(code.growth);
  }
  const nodes = w.svgFitNodes();
  /** Every attribute of everything drawn that is not a bound line - what may never move at rest. */
  const lineSet = new Set(nodes);
  const inLine = (el) => {
    for (let n = el; n && n !== art; n = n.parentNode) if (lineSet.has(n)) return true;
    return false;
  };
  const furniture = () => [...art.querySelectorAll('*')]
    .filter((el) => !inLine(el))
    .map((el) => [...el.attributes].map((a) => `${a.name}=${a.value}`).join(' '))
    .join('\n');
  const pristineFurniture = furniture();
  const drawnNodes = nodes.filter((el) => !w.svgFitPlaced(el));
  // A bound field drawn as SVG text that the fit does not walk would drop out of every rung.
  const unfitted = lineOf.filter((l) => {
    const el = art.querySelector(`[id="${l.id}"]`);
    return el && /^(text|tspan)$/i.test(el.tagName) && !nodes.includes(el);
  }).map((l) => l.id);
  const r2 = (n) => Math.round(n * 100) / 100;
  const rect = (el) => {
    const b = el.getBoundingClientRect();
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
  };

  // THE FIRST PASS, taken apart where the mirror reads it: rest and measure, then the box each line
  // was measured in (nothing has moved yet - the anchors are written by the fit, not the measure).
  w.svgRestAndMeasure();
  const runtimeSide = {};
  const containers = {};
  const restLocal = {};
  /** Per line, what pens it on each side: { right, left }. */
  const pens = {};
  for (const el of drawnNodes) {
    const align = w.svgFitAlign[el.id];
    const room = w.svgFitRoom[el.id];
    if (!align || !room) { runtimeSide[el.id] = { measured: false }; continue; }
    const panel = w.svgFitPanel(el);
    const local = panel ? w.svgLocalBox(panel, el) : null;
    containers[el.id] = panel;
    restLocal[el.id] = local;
    const own = el.getBBox();
    const b = local;                              // the box, in the line's own units
    // The inset the runtime's room keeps, on each axis, read back off the room it measured: the
    // margin left between the room's far end and the box, on the side a longer value fills.
    let insetX = null;
    let insetY = null;
    if (b) {
      const W = room.width;
      if (align.h === 'middle') insetX = Math.min(align.anchor - b.left, b.right - align.anchor) - W / 2;
      else if (align.h === 'end') insetX = (align.anchor != null ? align.anchor : own.x + own.width) - b.left - W;
      else insetX = b.right - (align.anchor != null ? align.anchor : own.x) - W;
      const band = align.band || { top: b.top, bottom: b.bottom, cy: b.cy };
      // A block held under another line of its stack grows downward, as a top one does (#3641).
      const v = room.held ? 'top' : align.v;
      if (v === 'middle') {
        const mid = align.boxCy != null ? align.boxCy : band.cy;
        insetY = Math.min(mid - band.top, band.bottom - mid) - room.height / 2;
      } else if (v === 'bottom') insetY = room.top + own.height - room.height - band.top;
      else insetY = band.bottom - (room.top + room.height);
      insetX = Math.max(0, insetX);
      insetY = Math.max(0, insetY);
    }
    const shapeIdx = panel ? artShapes.indexOf(panel) : -1;
    runtimeSide[el.id] = {
      measured: true,
      boxIndex: shapeIdx,
      penned: !!room.penned,
      read: b && {
        box: { x: b.left, y: b.top, w: b.right - b.left, h: b.bottom - b.top },
        h: { start: 'left', middle: 'centred', end: 'right' }[align.h],
        v: align.v,
        // Sideways the runtime keeps a nudge only for a middle line; downwards for a middle block.
        nudgeX: align.h === 'middle' ? align.nudge || 0 : 0,
        nudgeY: align.v === 'middle' ? align.nudgeY || 0 : 0,
        insetX,
        insetY,
      },
      stepLaw: null,
    };
  }
  // The room of each line the step finds no box for, as the step reads it and as it airs.
  const candidateOf = Object.fromEntries(lineOf.map((l) => [l.id, l.candidateId]));
  const bareIds = Object.keys(runtimeSide).filter((id) => runtimeSide[id].measured && stepSide[id]?.boxIndex === -1);
  const stepBare = S.bareFitsOf(stage, bareIds.map((id) => candidateOf[id]), Object.entries(grouped), boundIds, { said });
  const bareRooms = bareIds.map((id) => {
    const { width, height } = w.svgFitRoom[id];
    const fit = stepBare[candidateOf[id]];
    return { id, step: fit && { width: fit.room.width, height: fit.room.height }, run: { width, height } };
  });
  // The step's law on the runtime's own box, for every line the runtime measured in a shape.
  const lawOn = [];
  for (const [id, side] of Object.entries(runtimeSide)) {
    if (side.measured && side.boxIndex >= 0 && sameShapes && stepSide[id]) lawOn.push([stepSide[id].candidateId, side.boxIndex, id]);
  }
  const stepLaws = stepOn(lawOn.map(([c, i]) => [c, i]));
  for (const [c, , id] of lawOn) runtimeSide[id].stepLaw = stepLaws[c] ?? null;
  // THE NEIGHBOUR THAT PENS EACH LINE, read off the artwork at rest by this test alone: the nearest
  // thing drawn inside the line's box, on the line's own rows, to its right - and for a line
  // centred or anchored at its end, which grows leftwards, the nearest to its left too. Not the box
  // itself, and not a plate as big as the box. A part of another bound line stands for that line,
  // since a value written into it replaces its parts. Kept as the element, so its edge is read where it stands
  // after a panel has grown (an end cap travels with the edge it hugs).
  // A line with NO box is penned the same way, searched across the artwork's own frame (review
  // of 2026-11-20: two unboxed lines grew into each other and this rung never looked), and on BOTH
  // sides where it grows both ways or leftwards - read off the anchor the runtime grows it from.
  const lineOfPart = (o) => nodes.find((n) => n === o || n.contains(o)) || o;
  const frameEl = art.tagName.toLowerCase() === 'svg' ? art : art.querySelector('svg');
  const growsFrom = (el) => w.svgFitRoom[el.id]?.anchorWord || w.svgFitAlign[el.id]?.h;
  for (const el of drawnNodes) {
    const panel = containers[el.id];
    if (!w.svgFitLaidOut(el) || (!panel && !frameEl)) continue;
    const p = rect(panel || frameEl);
    const me = rect(el);
    if (!(me.width > 0)) continue;
    let pen = null;
    let penLeft = Infinity;
    let before = null;
    let beforeRight = -Infinity;
    const leftward = panel ? w.svgFitAlign[el.id]?.h !== 'start' : growsFrom(el) !== 'start';
    for (const o of art.querySelectorAll(`text, tspan, image, ${SHAPES}`)) {
      if (o === panel || o === el || o.contains(el) || el.contains(o)) continue;
      const r = rect(o);
      if (!(r.width > 0) || !(r.height > 0)) continue;
      if (r.left < p.left - 1 || r.right > p.right + 1 || r.top < p.top - 1 || r.bottom > p.bottom + 1) continue;
      if (r.width >= p.width - 1 && r.height >= p.height - 1) continue;
      if (Math.min(r.bottom, me.bottom) - Math.max(r.top, me.top) < 1) continue;
      if (leftward && r.right <= me.left + 1 && r.right > beforeRight) { beforeRight = r.right; before = lineOfPart(o); }
      if (r.left < me.right - 1) continue;
      if (r.left < penLeft) { penLeft = r.left; pen = lineOfPart(o); }
    }
    if (pen || before) pens[el.id] = { right: pen, left: before };
  }
  // The bound lines the mirror cannot compare, each with the reason, so none drops out unseen.
  const notCompared = {};
  for (const l of lineOf) {
    if (runtimeSide[l.id]?.measured) continue;
    const el = art.querySelector(`[id="${l.id}"]`) || box.querySelector(`[id="${l.id}"]`);
    notCompared[l.id] = runtimeSide[l.id] ? 'hidden at rest, so the runtime measures no box for it'
      : !el ? 'not in the artwork as a line (a display the runtime paints, such as a clock or credits)'
      : !nodes.includes(el) ? `a <${el.tagName.toLowerCase()}> the fit does not walk`
      : w.svgFitPlaced(el) ? 'placed in a slot, with no drawn box to read'
      : 'the runtime records no room for it';
  }
  stage.remove();
  style.remove();
  w.fitSvgText();
  w.refitSvgText();                               // the load pass and the fonts.ready pass

  // ── THE RUNGS.
  const rulesOut = Object.fromEntries(ruleNames.map((n) => [n, []]));
  const exercised = Object.fromEntries(ruleNames.map((n) => [n, false]));
  // THE DESIGN, not the pose the drawn values settle in: a panel that closes up (`hug`) is narrower
  // than it was drawn as soon as its text leaves room, and every rule below is about the drawing.
  const hugs = rules && w.NOACG_LAYOUT.rules.some((rule) => rule.hug);
  const asDrawn = (read) => { if (!hugs) return read(); w.svgLayoutRest(); const out = read(); w.refitSvgText(); return out; };
  // Where each line is painted at rest, holding the drawn value.
  const restRects = {};
  asDrawn(() => { for (const el of drawnNodes) if (w.svgFitLaidOut(el)) restRects[el.id] = rect(el); });
  const say = (rule, s) => { if (rulesOut[rule].length < 6) rulesOut[rule].push(s); };
  const sizeOf = (el) => parseFloat(el.style.fontSize) || w.svgFitSizes[el.id] || 0;
  const squeezed = (el) => [el, ...el.children].filter((k) => k.hasAttribute && k.hasAttribute('textLength'));
  const painted = () => box.innerHTML + JSON.stringify(w.svgFitOver);
  const layoutEls = rules ? w.NOACG_LAYOUT.rules.map((rule) => w.svgLayoutEl(rule.el)) : [];

  // AT REST the artwork is the design: nothing grown, nothing shrunk, squeezed or reported.
  if (asDrawn(furniture) !== pristineFurniture) say('fits', 'rest: the artwork outside its lines is not as drawn');
  for (const el of nodes) {
    if (!w.svgFitLaidOut(el)) continue;
    if (el.style.fontSize || squeezed(el).length || w.svgFitOver[el.id]) say('fits', `rest: ${el.id} is not at its drawn size`);
  }
  // The geometry each rule reads at rest, before any value. What MOVES with a rule is its element
  // and its followers, as one rectangle (the runtime's svgMovingBox).
  const artRect = rect(art);
  const movingBox = (el, i) => {
    const rest = w.svgGrowRest[i];
    const rs = [el, ...((rest && rest.followers) || []).map((f) => f.el)].map(rect).filter((r) => r.width > 0 && r.height > 0);
    return {
      left: Math.min(...rs.map((r) => r.left)), right: Math.max(...rs.map((r) => r.right)),
      top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)),
    };
  };
  // Which axes the margin rung saw grow, and which grew until the margin stopped them.
  const grew = { x: false, y: false };
  const atCap = { x: false, y: false };
  const restRules = asDrawn(() => layoutEls.map((el, i) => (el ? { panel: rect(el), moving: movingBox(el, i) } : null)));
  // A value painted at the drawn size on one line: its advance in the line's units and its width
  // on screen. Measured on a copy of the line, so the line itself is written only the way update()
  // writes it.
  const atDrawnSize = (el, value) => {
    const copy = el.cloneNode(false);
    copy.removeAttribute('id');
    copy.style.fontSize = '';
    copy.removeAttribute('textLength');
    copy.textContent = value;
    el.parentNode.insertBefore(copy, el);
    const out = { advance: copy.getComputedTextLength(), width: copy.getBoundingClientRect().width };
    copy.remove();
    return out;
  };
  // Would a value that wide, painted from where the line is anchored, reach the neighbour that
  // pens it? Only such a value tests the neighbour rung.
  const reachesPen = (el, width) => {
    const pen = pens[el.id];
    const drawn = restRects[el.id];
    if (!pen || !drawn) return false;
    const h = growsFrom(el);
    const left = h === 'end' ? drawn.right - width : h === 'middle' ? (drawn.left + drawn.right) / 2 - width / 2 : drawn.left;
    const right = left + width;
    return (!!pen.right && right > rect(pen.right).left + 1) || (!!pen.left && left < rect(pen.left).right - 1);
  };
  // ROOM and NEIGHBOUR, on the given lines.
  const sideways = (key, lines, reaching) => {
    // ROOM: a line stays inside its box sideways, unless it is reported too long. A line the
    // designer drew past an edge may stand where it was drawn.
    for (const el of lines) {
      const panel = containers[el.id];
      if (!panel || !restRects[el.id] || w.svgFitOver[el.id] || !w.svgFitLaidOut(el)) continue;
      exercised.room = true;
      const now = rect(el);
      const drawn = restRects[el.id];
      const p = rect(panel);
      const right = Math.max(p.right, drawn.right);
      const left = Math.min(p.left, drawn.left);
      if (now.right > right + 1) say('room', `${key}: ${el.id} paints to ${r2(now.right)}, past its box at ${r2(right)}`);
      if (now.left < left - 1) say('room', `${key}: ${el.id} paints from ${r2(now.left)}, left of its box at ${r2(left)}`);
    }
    // NEIGHBOUR: a line stays short of the neighbour that pens it, where that neighbour stands
    // now, unless it is reported too long. A line drawn past its neighbour may stand where it was
    // drawn. The rung is reached by a value long enough to have crossed the neighbour without it.
    for (const el of lines) {
      const pen = pens[el.id];
      if (!pen || !restRects[el.id] || w.svgFitOver[el.id] || !w.svgFitLaidOut(el)) continue;
      if (reaching[el.id]) exercised.neighbour = true;
      const now = rect(el);
      if (pen.right) {
        const edge = Math.max(rect(pen.right).left, restRects[el.id].right);
        if (now.right > edge + 1) say('neighbour', `${key}: ${el.id} paints to ${r2(now.right)}, past the neighbour that pens it at ${r2(edge)}`);
      }
      if (pen.left) {
        const edge = Math.min(rect(pen.left).right, restRects[el.id].left);
        if (now.left < edge - 1) say('neighbour', `${key}: ${el.id} paints from ${r2(now.left)}, past the neighbour that pens it on its left at ${r2(edge)}`);
      }
    }
  };
  // OVERLAP: no two bound lines paint over each other unless one is reported. Each line's painted
  // block is its own box mapped to the screen, a turned or tilted one as the quadrilateral it is
  // (never its screen rectangle, which covers a triangle either side of a tilted line), so a block
  // that wrapped is read whole; a pair drawn overlapping at rest is the design.
  const quad = (el) => {
    const b = el.getBBox();
    const m = el.getScreenCTM();
    return [[b.x, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]]
      .map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
  };
  /** How deep two convex quadrilaterals overlap on the axis they overlap least on (0: apart). */
  const depth = (p, q) => {
    let least = Infinity;
    for (const poly of [p, q]) for (let i = 0; i < 4; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[(i + 1) % 4];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (!(len > 0)) continue;
      const n = [-(y2 - y1) / len, (x2 - x1) / len];
      const proj = (pts) => pts.map(([x, y]) => x * n[0] + y * n[1]);
      const a = proj(p);
      const c = proj(q);
      least = Math.min(least, Math.min(Math.max(...a), Math.max(...c)) - Math.max(Math.min(...a), Math.min(...c)));
    }
    return Math.max(0, least);
  };
  const laidOut = drawnNodes.filter((el) => restRects[el.id] && restRects[el.id].width > 0);
  const restQuads = Object.fromEntries(laidOut.map((el) => [el.id, quad(el)]));
  const overlaps = (key) => {
    for (let i = 0; i < laidOut.length; i++) for (let j = i + 1; j < laidOut.length; j++) {
      const a = laidOut[i];
      const b = laidOut[j];
      if (depth(restQuads[a.id], restQuads[b.id]) > 1) continue;
      exercised.overlap = true;
      if (w.svgFitOver[a.id] || w.svgFitOver[b.id] || !w.svgFitLaidOut(a) || !w.svgFitLaidOut(b)) continue;
      const d = depth(quad(a), quad(b));
      if (d > 1) say('overlap', `${key}: ${a.id} and ${b.id} paint over each other (${r2(d)} px deep), neither reported`);
    }
  };
  /** Where every line is painted at each length, as [top, bottom]. */
  const paintedAt = {};
  /** Where every line's box stands at each length, as [left, right]. */
  const boxAt = {};
  const boxesNow = () => Object.fromEntries(laidOut.filter((el) => containers[el.id]).map((el) => [el.id, [rect(containers[el.id]).left, rect(containers[el.id]).right]]));
  const values = Object.entries(ladder);
  for (const [key, value] of values) {
    // Does the value fit the room at the drawn size, as one line? And would it cross a neighbour?
    const fitsRoom = {};
    const reaching = {};
    for (const el of drawnNodes) {
      const room = w.svgFitRoom[el.id];
      if (!room || !w.svgFitLaidOut(el)) continue;
      const at = atDrawnSize(el, value);
      fitsRoom[el.id] = at.advance <= room.width - 0.5;
      reaching[el.id] = reachesPen(el, at.width);
    }
    for (const el of nodes) el.textContent = value;
    w.fitSvgText();
    const first = painted();

    // SETTLE: the same value again, and a full re-measure, change nothing.
    w.fitSvgText();
    const second = painted();
    w.refitSvgText();
    const third = painted();
    if (nodes.length) exercised.settle = true;
    // Where two paintings first differ, so a broken settle says what moved.
    const where = (a, b) => { let i = 0; while (a[i] === b[i]) i++; return `at ${JSON.stringify(a.slice(Math.max(0, i - 60), i + 40))} -> ${JSON.stringify(b.slice(Math.max(0, i - 60), i + 40))}`; };
    if (second !== first) say('settle', `${key}: a second fitSvgText moved the artwork ${where(first, second)}`);
    if (third !== first) say('settle', `${key}: refitSvgText moved the artwork ${where(first, third)}`);

    // FITS: a value the room holds stays as drawn, and when every line holds it nothing moves.
    // A placed line asks its panel for growth by its own slot, so only an all-drawn design is asked.
    let allFit = Object.keys(fitsRoom).length > 0 && nodes.length === drawnNodes.length;
    for (const el of drawnNodes) {
      if (!(el.id in fitsRoom)) continue;
      if (!fitsRoom[el.id]) { allFit = false; continue; }
      exercised.fits = true;
      const lines = el.querySelectorAll('tspan[data-noacg-line]').length;
      if (el.style.fontSize || squeezed(el).length || w.svgFitOver[el.id] || lines > 1) {
        say('fits', `${key}: ${el.id} holds the value at its drawn size, yet was ${el.style.fontSize ? `set to ${el.style.fontSize}` : lines > 1 ? `wrapped onto ${lines} lines` : 'squeezed or reported'}`);
      }
    }
    // A panel that closes up moves for such a value, but only ever inwards.
    if (allFit && !hugs && furniture() !== pristineFurniture) say('fits', `${key}: every line holds the value, yet the artwork moved`);
    if (allFit && hugs) layoutEls.forEach((el, i) => {
      if (el && restRules[i] && rect(el).width > restRules[i].panel.width + 1) say('fits', `${key}: every line holds the value, yet rule ${i} grew`);
    });

    // FLOORS: never below 30%, reported below 55%, squeezed no narrower than 70% and reported.
    for (const el of nodes) {
      if (!w.svgFitLaidOut(el) || !w.svgFitRoom[el.id]) continue;
      const drawn = w.svgFitSizes[el.id];
      if (!(drawn > 0)) continue;
      const ratio = sizeOf(el) / drawn;
      const over = !!w.svgFitOver[el.id];
      if (over) exercised.floors = true;
      if (ratio < 0.3 - 0.001) say('floors', `${key}: ${el.id} shrank to ${Math.round(ratio * 100)}%, under the 30% floor`);
      if (ratio < 0.55 - 0.001 && !over) say('floors', `${key}: ${el.id} shrank to ${Math.round(ratio * 100)}% and was not reported`);
      for (const k of squeezed(el)) {
        if (!over) say('floors', `${key}: ${el.id} is squeezed and was not reported`);
        const plain = k.cloneNode(true);
        plain.removeAttribute('id');
        plain.removeAttribute('textLength');
        plain.removeAttribute('lengthAdjust');
        k.parentNode.insertBefore(plain, k.nextSibling);
        const natural = plain.getComputedTextLength();
        plain.remove();
        const given = parseFloat(k.getAttribute('textLength'));
        if (given < natural * 0.7 - 0.05) say('floors', `${key}: ${el.id} squeezed to ${Math.round((100 * given) / natural)}% of its advance, past the 70% floor`);
      }
    }

    sideways(key, drawnNodes, reaching);
    overlaps(key);
    paintedAt[key] = Object.fromEntries(laidOut.map((el) => [el.id, [rect(el).top, rect(el).bottom]]));
    boxAt[key] = boxesNow();

    // SNAP: a centred line stays on its box's middle, sideways and down.
    for (const el of drawnNodes) {
      const align = w.svgFitAlign[el.id];
      const panel = containers[el.id];
      if (!align || !panel || !w.svgFitLaidOut(el)) continue;
      const local = w.svgLocalBox(panel, el);
      const bb = el.getBBox();
      if (!local || !(bb.width > 0)) continue;
      const tol = 1;
      // SNAPPED: the anchor svgAlignOf wrote is the box's own middle - a line drawn and read as
      // centred. A stated middle drawn elsewhere keeps where it was drawn and is not a snap.
      const rest = restLocal[el.id];
      if (align.h === 'middle' && rest && align.anchor != null && Math.abs(align.anchor - rest.cx) < 0.01) {
        exercised.snap = true;
        if (el.getAttribute('text-anchor') !== 'middle') say('snap', `${key}: ${el.id} is centred and anchored "${el.getAttribute('text-anchor')}"`);
        // Where the box's middle is NOW, which a panel widening one way has moved.
        const off = bb.x + bb.width / 2 - local.cx;
        if (Math.abs(off) > tol) say('snap', `${key}: ${el.id} sits ${r2(off)} off its box's middle sideways`);
      }
      // Downwards, on a design that does not grow: a panel that grew taller carries the block by
      // a transform the line's own box does not see.
      if (!rules && align.v === 'middle' && align.boxCy != null && el.querySelector('tspan[data-noacg-line]')) {
        exercised.snap = true;
        const off = bb.y + bb.height / 2 - align.boxCy;
        if (Math.abs(off) > tol) say('snap', `${key}: ${el.id} sits ${r2(off)} off its band's middle vertically`);
      }
    }

    // MARGIN: growth stops at the design's own margin, mirrored, and inside the frame.
    layoutEls.forEach((el, i) => {
      const rest = restRules[i];
      if (!el || !rest) return;
      const rule = w.NOACG_LAYOUT.rules[i];
      const now = rect(el);
      const m = movingBox(el, i);
      const y = rule.axis === 'y';
      const span = y ? artRect.height : artRect.width;
      const lo = y ? 'top' : 'left';
      const hi = y ? 'bottom' : 'right';
      const grewLo = rest.panel[lo] - now[lo] > 0.5;
      const grewHi = now[hi] - rest.panel[hi] > 0.5;
      if (!grewLo && !grewHi) return;
      exercised.margin = true;
      grew[y ? 'y' : 'x'] = true;
      const safe = span * rule.safe;
      // An author's cap replaces the mirrored margin; the safe margin floors either (svgCapMargin).
      const capped = rule.cap != null ? Math.max(span * rule.cap, safe) : null;
      if (m[lo] < artRect[lo] - 1 || m[hi] > artRect[hi] + 1) say('margin', `${key}: rule ${i} grew out of the frame`);
      // How far the moving edge stands from the frame, now and at rest, on one side.
      const inset = (box, side) => (side === lo ? box[lo] - artRect[lo] : artRect[hi] - box[hi]);
      if (grewLo && grewHi) {
        // From the middle: the nearer margin, spent half on each side.
        const room = Math.max(0, Math.min(inset(rest.moving, lo), inset(rest.moving, hi)) - (capped ?? safe));
        if (Math.max(inset(rest.moving, lo) - inset(m, lo), inset(rest.moving, hi) - inset(m, hi)) >= room - 1) atCap[y ? 'y' : 'x'] = true;
        if (inset(rest.moving, lo) - inset(m, lo) > room + 1 || inset(rest.moving, hi) - inset(m, hi) > room + 1) {
          say('margin', `${key}: rule ${i} widened from its middle past its nearer margin`);
        }
      } else {
        // One way: the margin the panel keeps on the side it is anchored to, mirrored.
        const side = grewHi ? hi : lo;
        const keep = capped ?? Math.max(inset(rest.panel, side === hi ? lo : hi), safe);
        // Growth that stops on the margin it keeps is what reaches the rule, not growth alone.
        if (inset(m, side) <= keep + 1) atCap[y ? 'y' : 'x'] = true;
        if (inset(m, side) < Math.min(keep, inset(rest.moving, side)) - 1) {
          say('margin', `${key}: rule ${i} grew to ${r2(inset(m, side))} from the frame, inside the ${r2(keep)} it mirrors`);
        }
      }
    });
  }

  // JUST PAST THE NEIGHBOUR. The ladder steps from a value every slot holds to values no slot
  // beside a neighbour holds unreported, and the case the neighbour rung is about lies between: a
  // value that would cross the neighbour at the drawn size and fits once wrapped or shrunk. Each
  // line a neighbour pens takes its own drawn value repeated until it is a third wider than the
  // gap to the neighbour; every other line keeps its drawn value, as when one name is typed long.
  const sides = [['right', (drawn, pen) => rect(pen).left - drawn.left], ['left', (drawn, pen) => drawn.right - rect(pen).right]];
  for (const el of drawnNodes) for (const [side, gapOf] of sides) {
    const pen = pens[el.id]?.[side];
    const drawn = restRects[el.id];
    if (!pen || !drawn) continue;
    for (const n of nodes) n.textContent = w.svgFitDrawn[n.id];
    w.refitSvgText();
    const word = String(w.svgFitDrawn[el.id] ?? '').trim();
    if (!word) continue;
    const gap = gapOf(drawn, pen);
    let value = word;
    for (let i = 0; i < 40 && atDrawnSize(el, value).width < gap * 1.34; i++) value += ` ${word}`;
    const reaching = { [el.id]: reachesPen(el, atDrawnSize(el, value).width) };
    el.textContent = value;
    w.fitSvgText();
    const justPast = `just past (${JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value)})`;
    sideways(justPast, [el], reaching);
    overlaps(justPast);
  }

  // Back to the drawn values: the artwork comes back to the design (svgLayoutRest).
  for (const el of nodes) el.textContent = w.svgFitDrawn[el.id];
  w.refitSvgText();
  if (asDrawn(furniture) !== pristineFurniture) say('fits', 'the drawn values again: the artwork did not come back to the design');
  frame.remove();

  return {
    paintedAt, boxAt, restAt: Object.fromEntries(laidOut.map((el) => [el.id, [restRects[el.id].top, restRects[el.id].bottom]])),
    shipped, sameShapes, unfitted, penned: Object.keys(pens), grew, atCap, notCompared,
    lines: lineOf.map((l) => l.id), stepSide, runtimeSide, bareRooms, rules: rulesOut, exercised,
  };
};

const started = Date.now();
const fontBytes = new Map();
/** THE DECLARED RUNS. No corpus file declares an alignment, so the grid's road (`svgSaidAlign`:
 *  a landmark anchor, a kept nudge, a line sent to an edge it was not drawn against) is driven
 *  here on files with plates, names over roles, neighbours and a block, each line sent somewhere
 *  it was not drawn. */
const DECLARED_FILES = [
  'effects-gradient-shadow-lower-third',
  'student-illustrator-scoreboard',
  'illustrator-quiz-board-multiline',
  'figma-centred-title-card',
  'illustrator-four-team-scoreboard',
];
const DECLARATIONS = [
  { h: 'middle', v: 'bottom' },
  { h: 'end', v: 'top', nudge: true },
  { h: 'start', v: 'middle' },
];
/** THE UNTICKED RUNS: a ticker's end-anchored source switched off and kept as artwork, beside the
 *  story that grows towards it. The two share their gap only while both are bound lines; kept as
 *  artwork, the source pens the story as any drawn thing does. Indexes are the import's text rows. */
const UNTICKED_RUNS = [
  { file: 'effects-symbol-library-ticker', untick: [1] },
  { file: 'ticker-strip-3840', untick: [2] },
];
/** A BOUND LINE SCALED BY ITS OWN TRANSFORM, beside a panel that grows (#3698 review). The width
 *  the fit measures is in the line's own units, so the drawn extent the growth reads for it
 *  (`svgDrawnRect`) has to scale by the line's own transform as well as its parent's, or a
 *  follower drawn at scale(2) counts as half its width and the cap lets the panel push it past
 *  the margin. Asked on a blank page: the runtime alone, one plate, one line holding the value it
 *  was drawn with, where the drawn reading and the painted one are the same width. */
const SCALED = async ({ prefix }) => {
  const code = window.__RUNG_CODE;
  document.getElementById('scaled')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'scaled';
  frame.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px;border:0;';
  await new Promise((resolve) => {
    frame.onload = resolve;
    frame.srcdoc = `<!doctype html><html><body style="margin:0"><svg class="${prefix}-art" width="1920" height="1080" viewBox="0 0 1920 1080">
<rect x="100" y="800" width="600" height="120" fill="#234" data-noacg-el="g0"/>
<text id="f0" x="400" y="870" font-family="sans-serif" font-size="30" text-anchor="middle" transform="translate(500 0) scale(2) translate(-250 -435)">LIVE</text>
</svg></body></html>`;
    document.body.appendChild(frame);
  });
  const w = frame.contentWindow;
  w.eval(code.fit);
  w.eval('var NOACG_LAYOUT = { version: 1, rules: [{ el: "g0", axis: "x", safe: 0.04 }] };');
  w.eval(code.shapes);
  w.eval(code.growth);
  w.svgRestAndMeasure();
  const el = w.document.getElementById('f0');
  return { painted: el.getBoundingClientRect().width, drawn: w.svgDrawnRect(el, false).width, measured: !!w.svgFitAlign.f0 };
};
let scaled = null;
const declaredRaws = {};
const jevRaws = {};
const sampleRaws = {};
const bareRaws = {};
const cappedRaws = {};
const raws = await withBundledPage(SPECS, async (page) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    const file = url.startsWith(`${ORIGIN}/fonts/`) ? url.slice(`${ORIGIN}/fonts/`.length) : null;
    if (file && /^[a-z0-9-]+\.woff2$/.test(file) && existsSync(`${FONTS_DIR}${file}`)) {
      if (!fontBytes.has(file)) fontBytes.set(file, readFileSync(`${FONTS_DIR}${file}`));
      return route.fulfill({ status: 200, contentType: 'font/woff2', headers: { 'access-control-allow-origin': '*' }, body: fontBytes.get(file) });
    }
    return route.abort();
  });
  await page.evaluate((code) => { window.__RUNG_CODE = code; }, CODE);
  const out = {};
  for (const file of corpus) {
    out[file.name] = await page.evaluate(RUNG, { markup: file.markup, origin: ORIGIN, ladder: LADDER_VALUES, prefix: TOKENS.PREFIX, ruleNames: RULES })
      .catch((e) => { throw new Error(`${file.name}: ${e.message}`); });
  }
  for (const file of jev) {
    jevRaws[file.name] = await page.evaluate(RUNG, { markup: file.markup, origin: ORIGIN, ladder: LADDER_VALUES, prefix: TOKENS.PREFIX, ruleNames: RULES })
      .catch((e) => { throw new Error(`${file.name}: ${e.message}`); });
  }
  for (const file of SAMPLES) {
    sampleRaws[file.name] = await page.evaluate(RUNG, { markup: file.markup, origin: ORIGIN, ladder: LADDER_VALUES, prefix: TOKENS.PREFIX, ruleNames: RULES, grow: file.grow })
      .catch((e) => { throw new Error(`${file.name}: ${e.message}`); });
  }
  for (const file of CAPPED) {
    cappedRaws[file.name] = await page.evaluate(RUNG, { markup: file.markup, origin: ORIGIN, ladder: LADDER_VALUES, prefix: TOKENS.PREFIX, ruleNames: RULES, grow: 'Card' })
      .catch((e) => { throw new Error(`${file.name}: ${e.message}`); });
  }
  for (const file of BARE) {
    bareRaws[file.name] = await page.evaluate(RUNG, { markup: file.markup, origin: ORIGIN, ladder: LADDER_VALUES, prefix: TOKENS.PREFIX, ruleNames: RULES })
      .catch((e) => { throw new Error(`${file.name}: ${e.message}`); });
  }
  for (const file of corpus.filter((f) => DECLARED_FILES.includes(f.name))) {
    for (const declare of DECLARATIONS) {
      declaredRaws[`${file.name} ${declare.h} ${declare.v}${declare.nudge ? ' nudge' : ''}`] = await page
        .evaluate(RUNG, { markup: file.markup, origin: ORIGIN, ladder: LADDER_VALUES, prefix: TOKENS.PREFIX, ruleNames: RULES, declare })
        .catch((e) => { throw new Error(`${file.name} declared: ${e.message}`); });
    }
  }
  scaled = await page.evaluate(SCALED, { prefix: TOKENS.PREFIX });
  for (const { file: name, untick } of UNTICKED_RUNS) {
    const file = corpus.find((f) => f.name === name);
    declaredRaws[`${name} untick ${untick.join(',')}`] = await page
      .evaluate(RUNG, { markup: file.markup, origin: ORIGIN, ladder: LADDER_VALUES, prefix: TOKENS.PREFIX, ruleNames: RULES, untick })
      .catch((e) => { throw new Error(`${name} unticked: ${e.message}`); });
  }
  return out;
});
const seconds = ((Date.now() - started) / 1000).toFixed(1);
const accepted = corpus.filter((f) => !raws[f.name].refused);
console.log(`[svg-fit-rungs] ${corpus.length} files (${accepted.length} built) in ${seconds} s`);

// ── THE MIRROR, compared ──────────────────────────────────────────────────────────────────────
/** One unit of the line's own space: the box agrees to this, as the same arithmetic on one artwork. */
const UNIT = 1;
const near = (a, b, tol = UNIT) => Math.abs(a - b) <= tol;
/** What the step and the runtime disagree about on one line, as words; empty when they agree. */
function mirrorOf(step, run) {
  if (!run || !run.measured) return { measured: false, box: [], law: [], detail: [] };
  const box = [];
  if (step.boxIndex !== run.boxIndex) {
    box.push(step.boxIndex === -1 ? 'box: the step groups it under no box, the runtime measures it in one'
      : run.boxIndex < 0 ? 'box: the step groups it under a box, the runtime finds none'
      : step.boxIndex === -2 ? 'box: the step groups it under a group, the runtime measures it in a shape'
      : step.boxIndex === -3 ? 'box: the step names a box its stage does not hold'
      : 'box: the step and the runtime choose different boxes');
  }
  const law = [];
  const detail = [];
  const a = run.stepLaw;
  const b = run.read;
  if (a && b) {
    if (!(near(a.box.x, b.box.x) && near(a.box.y, b.box.y) && near(a.box.w, b.box.w) && near(a.box.h, b.box.h))) law.push('box in the line\'s units');
    if (a.h !== b.h) law.push(`h: step ${a.h}, runtime ${b.h}`);
    if (a.v !== b.v) law.push(`v: step ${a.v}, runtime ${b.v}`);
    const n = (v) => Math.round(v * 10) / 10;
    // A margin or a nudge agrees within a tenth of the drawn type: less than that is the wobble
    // between two laws that read one composition, invisible on air, and it moves with a
    // platform's glyph hinting; a quarter of the type is where an offset starts to read
    // (`nudgeOffered`).
    const tol = Math.max(UNIT, a.type / 10);
    if (!near(a.nudgeX, b.nudgeX, tol)) law.push('nudge x');
    if (!near(a.nudgeY, b.nudgeY, tol)) law.push('nudge y');
    if (!near(a.insetX, b.insetX, tol)) law.push(run.penned ? 'inset x (penned by a neighbour)' : 'inset x');
    if (!near(a.insetY, b.insetY, tol)) law.push('inset y');
    // The numbers behind them, printed and not pinned: step -> runtime, in the line's units.
    if (law.length) {
      detail.push(`nudge ${n(a.nudgeX)},${n(a.nudgeY)} -> ${n(b.nudgeX)},${n(b.nudgeY)}; inset ${n(a.insetX)},${n(a.insetY)} -> ${n(b.insetX)},${n(b.insetY)}; ${a.h} ${a.v}, type ${n(a.type)}`);
    }
  } else if (!!a !== !!b) {
    law.push(a ? 'the runtime reads no box' : 'the step reads no box');
  }
  return { measured: true, box, law, detail };
}

const mirror = [];
const mirrorDetail = [];
/** Every bound line the mirror does not compare, with the reason, printed and counted. */
const notCompared = [];
let boundLines = 0;
let mirrorLines = 0;
let agreeing = 0;
const sameBox = { yes: 0, no: 0 };
const sameLaw = { yes: 0, no: 0 };
for (const { name } of accepted) {
  const raw = raws[name];
  for (const id of raw.lines) {
    boundLines++;
    if (raw.notCompared[id]) { notCompared.push(`${name} ${id}: ${raw.notCompared[id]}`); continue; }
    mirrorLines++;
    const m = mirrorOf(raw.stepSide[id], raw.runtimeSide[id]);
    (m.box.length ? sameBox.no++ : sameBox.yes++);
    (m.law.length ? sameLaw.no++ : sameLaw.yes++);
    if (!m.box.length && !m.law.length) agreeing++;
    for (const s of [...m.box, ...(m.law.length ? [`law: ${m.law.join(', ')}`] : [])]) mirror.push(`${name} ${id}: ${s}`);
    for (const s of m.detail) mirrorDetail.push(`${name} ${id}: ${s}`);
  }
}
measured(mirrorLines, 'bound lines mirrored');
console.log(`[svg-fit-rungs] mirror: ${boundLines} bound lines, ${mirrorLines} compared, ${agreeing} agree on box and law; box ${sameBox.yes} agree / ${sameBox.no} differ; law ${sameLaw.yes} agree / ${sameLaw.no} differ`);
console.log(`[svg-fit-rungs] ${notCompared.length} bound lines not compared:\n  ${notCompared.join('\n  ')}`);
console.log(`[svg-fit-rungs] ${mirror.length} mirror findings:\n  ${mirror.join('\n  ')}`);
console.log(`[svg-fit-rungs] the numbers behind the law findings, step -> runtime:\n  ${mirrorDetail.join('\n  ')}`);
if (process.env.SVG_FIT_RUNGS_SHOW === '1') console.log(`const MIRROR_FINDINGS = ${JSON.stringify(mirror, null, 2)};`);

test('a bound line scaled by its own transform is read at the width it paints', () => {
  assert.ok(scaled.measured, 'the scaled line was not measured');
  assert.ok(Math.abs(scaled.drawn - scaled.painted) <= 1, `drawn ${scaled.drawn} px, painted ${scaled.painted} px`);
});

test('the corpus is every file with a sidecar, and each built file runs the runtime it ships', () => {
  assert.ok(corpus.length >= 49, `only ${corpus.length} corpus files`);
  const notShipped = accepted.filter((f) => !Object.values(raws[f.name].shipped).every(Boolean)).map((f) => f.name);
  assert.deepEqual(notShipped, [], 'the filled runtime files are not what the build emitted');
  const unpaired = accepted.filter((f) => !raws[f.name].sameShapes).map((f) => f.name);
  assert.deepEqual(unpaired, [], 'the step\'s stage and the bound artwork do not hold the same shapes');
  // Only a file its sidecar says the door refuses is left out of the rungs and the mirror.
  assert.deepEqual(corpus.filter((f) => raws[f.name].refused).map((f) => f.name), corpus.filter((f) => f.refuses).map((f) => f.name));
  const unfitted = accepted.flatMap((f) => raws[f.name].unfitted.map((id) => `${f.name} ${id}`));
  assert.deepEqual(unfitted, [], 'a bound text field the fit does not walk');
});

for (const rule of RULES) {
  test(`rung "${rule}" holds on every file it reaches but its recorded findings, and on at least ${MIN_FILES}`, () => {
    const reached = accepted.filter((f) => raws[f.name].exercised[rule]).map((f) => f.name);
    const brokenOn = accepted.filter((f) => raws[f.name].rules[rule].length).map((f) => f.name);
    const said = accepted.flatMap((f) => raws[f.name].rules[rule].map((s) => `${f.name}: ${s}`));
    const holds = reached.filter((n) => !brokenOn.includes(n)).length;
    const reach = rule === 'neighbour' ? ` (${accepted.filter((f) => raws[f.name].penned.length).length} files have a line a neighbour pens; reached where a value is long enough to cross it)`
      : rule === 'margin' ? ` (${['x', 'y'].map((a) => `${a === 'x' ? 'sideways' : 'vertically'} ${accepted.filter((f) => raws[f.name].grew[a]).length} grow and ${accepted.filter((f) => raws[f.name].atCap[a]).length} reach the margin`).join('; ')})`
      : '';
    console.log(`[svg-fit-rungs] ${rule}: holds on ${holds} of the ${reached.length} files it reaches${reach}${said.length ? `; broken:\n  ${said.join('\n  ')}` : ''}`);
    assert.deepEqual(brokenOn, RUNG_FINDINGS[rule] ?? [], `the files the "${rule}" rung breaks on are not the recorded ones:\n  ${said.join('\n  ')}`);
    assert.ok(holds >= MIN_FILES, `the "${rule}" rung holds on only ${holds} corpus files`);
  });
}

for (const rule of JEV_RULES) {
  test(`rung "${rule}" holds on every jev-svg design but its recorded findings`, () => {
    const built = jev.filter((f) => !jevRaws[f.name].refused);
    const reached = built.filter((f) => jevRaws[f.name].exercised[rule]).map((f) => f.name);
    const brokenOn = built.filter((f) => jevRaws[f.name].rules[rule].length).map((f) => f.name);
    const said = built.flatMap((f) => jevRaws[f.name].rules[rule].map((s) => `${f.name}: ${s}`));
    console.log(`[svg-fit-rungs] jev ${rule}: holds on ${reached.length - brokenOn.length} of the ${reached.length} designs it reaches${said.length ? `; broken:\n  ${said.join('\n  ')}` : ''}`);
    assert.deepEqual(brokenOn, JEV_RUNG_FINDINGS[rule] ?? [], `the jev designs the "${rule}" rung breaks on are not the recorded ones:\n  ${said.join('\n  ')}`);
    assert.ok(reached.length >= MIN_FILES, `the "${rule}" rung reaches only ${reached.length} jev designs`);
  });
}

for (const rule of SAMPLE_RULES) {
  test(`rung "${rule}" holds on every sample design`, () => {
    for (const { name } of SAMPLES) {
      assert.ok(sampleRaws[name].exercised?.[rule], `${name} does not reach the "${rule}" rung`);
      assert.deepEqual(sampleRaws[name].rules[rule], [], name);
    }
  });
}

test('a plate grows down or up as far as its vertical margin, and stops there', () => {
  for (const { name } of CAPPED) {
    const { grew, atCap, rules } = cappedRaws[name];
    assert.deepEqual(grew, { x: false, y: true }, name);
    assert.ok(atCap.y, `${name}: it stops short of the margin`);
    assert.deepEqual(rules.margin, [], name);
  }
});

test("a tile's long word does not push the lines beside it apart", () => {
  const raw = sampleRaws['docs/tutorials/template-library/SVG/match-event.svg'];
  const { f0, f1, f2 } = raw.paintedAt.over2;
  assert.ok(f0[1] - f0[0] > 180, 'the word on the tile no longer makes the card grow, so this proves nothing');
  const drawn = raw.restAt.f2[0] - raw.restAt.f1[1];
  assert.ok(Math.abs(f2[0] - f1[1] - drawn) <= 2, `the player and the detail stand ${f2[0] - f1[1]} px apart, drawn ${drawn}`);
});

test('a box drawn above a card stays where it is when the card widens', () => {
  // f2 is the number on the box, f3 the first line on the card.
  const { short, over2 } = sampleRaws[PLAYER_CARD].boxAt;
  assert.ok(over2.f3[1] - short.f3[1] > 50, 'the card no longer widens, so this proves nothing');
  assert.deepEqual(over2.f2, short.f2);
});

test('a strip does not widen for a label that runs along its height', () => {
  const { short, over1, unbroken } = sampleRaws[STRIP].boxAt;
  assert.deepEqual([over1.f0, unbroken.f0], [short.f0, short.f0]);
});

test('the mirror gate covers every bound line', () => {
  assert.ok(mirrorLines > 0, 'no bound line was mirrored');
  // Every line the runtime fits in the artwork has the step's answer beside it.
  const uncovered = accepted.flatMap((f) => Object.keys(raws[f.name].runtimeSide)
    .filter((id) => !raws[f.name].stepSide[id]).map((id) => `${f.name} ${id}`));
  assert.deepEqual(uncovered, [], 'a bound line the step never measured');
});

test('on a line the step finds no box for, it reads the room the runtime airs', () => {
  const bare = Object.entries({ ...raws, ...jevRaws, ...sampleRaws, ...bareRaws })
    .flatMap(([name, raw]) => (raw.bareRooms ?? []).map((b) => ({ ...b, name })));
  measured(bare.length, 'lines with no box');
  assert.deepEqual(BARE.filter((f) => !bareRaws[f.name].bareRooms.length).map((f) => f.name), [], 'a drawing with no line outside a box');
  const off = bare.filter(({ step, run }) => !step || !near(step.width, run.width) || !near(step.height, run.height));
  assert.deepEqual(off, []);
});

const mirrorMoved = [
  ...mirror.filter((s) => !MIRROR_FINDINGS.includes(s)).map((s) => `+ ${s}`),
  ...MIRROR_FINDINGS.filter((s) => !mirror.includes(s)).map((s) => `- ${s}`),
];
test('the mirror\'s findings are the recorded ones', {
  skip: MIRROR_PINNED ? false : `not compared on ${process.platform}: the record is Linux's (CI), and ${mirrorMoved.length} finding(s) differ from it here${mirrorMoved.length ? `:\n  ${mirrorMoved.join('\n  ')}` : ''}`,
}, () => {
  assert.deepEqual(mirror, MIRROR_FINDINGS, `the mirror moved:\n  ${mirrorMoved.join('\n  ')}`);
});


// THE DECLARED RUNS, compared on the ROOM alone (the two insets). The step's alignment words and
// nudge stay the DRAWING's own on purpose: they are what the grid shows as "read from your
// drawing" and the offset the nudge checkbox hands back, offered only while the alignment is the
// drawn one (`nudgeOffered`). The runtime's are the declared anchor's.
const declaredFindings = [];
let declaredLines = 0;
for (const [run, raw] of Object.entries(declaredRaws)) {
  if (raw.refused) continue;
  for (const id of raw.lines) {
    if (raw.notCompared[id]) continue;
    const m = mirrorOf(raw.stepSide[id], raw.runtimeSide[id]);
    if (!m.measured) continue;
    declaredLines++;
    const law = m.law.filter((w) => w.startsWith('inset') || w.startsWith('box'));
    if (law.length) declaredFindings.push(`${run} ${id}: ${law.join(', ')} (${m.detail.join('; ')})`);
  }
}
console.log(`[svg-fit-rungs] declared: ${declaredLines} lines over ${Object.keys(declaredRaws).length} runs, ${declaredFindings.length} findings${declaredFindings.length ? `:\n  ${declaredFindings.join('\n  ')}` : ''}`);
test('on a line whose alignment the author declared, the step reads the room the runtime airs', {
  skip: MIRROR_PINNED ? false : `not compared on ${process.platform}: the record is Linux's (CI)`,
}, () => {
  assert.ok(declaredLines >= 30, `only ${declaredLines} declared lines compared`);
  assert.deepEqual(declaredFindings, []);
});
