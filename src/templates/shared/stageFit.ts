// THE HEIGHT HALF OF THE STAGE CONTRACT: a staged panel must not grow TALLER either.
//
// `stageBoxCss` (shared/base.ts) stops a board changing WIDTH with the operator's text. That is
// half the job, and on several categories it is the smaller half: the text that can no longer
// widen a board wraps onto another row and makes it taller instead. Measured 2026-08-20 over the
// registry, quiz, alert, public-info and results-board move ONLY vertically - their widths were
// already pinned by a `min-width` floor, which is not a fix but a change of axis.
// The height follows the words, up to that room: a text with fewer rows makes a lower panel, and
// only a text past the drawn rows gets smaller (docs/FOOTPRINT_STABILITY.md).
//
// THE ROOM IS THE DESIGN'S OWN, AND NOBODY HAS TO TYPE IT. A line's reserve is the number of rows
// it occupies with the design's OWN sample text - the content the design was calibrated against,
// and the content sitting in the emitted HTML before any operator touches it. So this runtime
// measures each line once, at load, and holds every later value to what it found. That is the same
// derivation the stage width uses (the width a design settles at with realistic content), and it
// means a category can be flipped without annotating hundreds of designs with row counts that
// would then have to be re-measured every time a typeface or a size step moved.
//
// SHRINK, NEVER CLIP. Past the reserve the line reduces its font size, down to a floor - the same
// lever and the same 55% floor as `fitPlacedText` (shared/textFit.ts), and for the same reason:
// size is the honest answer, a horizontal condense distorts the typeface the user chose, and an
// ellipsis silently drops the operator's words. Below the floor the line is unreadable on air,
// which is worse than tight, so it stops there and the panel is allowed to be the one thing that
// gives - by then the operator has typed something no board was drawn to hold.
//
// WHY THE SHRINK STEP IS A SQUARE ROOT. Reducing font size shortens the text AND the row it sits
// on, so a wrapped block's height falls roughly with the SQUARE of the size: half the size is a
// quarter of the height. Scaling by the linear ratio (`room / scrollHeight`) therefore overshoots
// hard - a line 20% too tall would come back 20% smaller when 10% was enough - and the first draft
// of this made a two-row headline visibly smaller than its own subtitle. `sqrt` converges in two
// passes and lands on a size a designer would have picked.
//
// It is design-owned JS, emitted OUTSIDE the marked ANIMATION region like `shared/clock.ts` and
// the category motion runtimes, so the timeline never rewrites it and it survives every export.

import { lateFaceRefitJs } from './lateFace';

/** The marker an assembler tests for - present means the runtime is already emitted. */
export const STAGE_FIT_MARKER = 'function fitStagedText';

/**
 * The design-owned JS a staged graphic needs, appended to whatever runtime the design already
 * ships. ONE function, called from every assembler's `runtimeExtraJs` seam, so a category that
 * gains a stage cannot emit the width without the height half - the failure mode there is a
 * panel that holds its width perfectly and grows downward instead, which looks like the fix
 * working right up until someone types a long line.
 *
 * No stage means no runtime at all: a hugging design gets byte-identical output to before.
 *
 * A FULL-FRAME design passes `true` rather than a width. Its panel is the frame, so it has no
 * `stageWidth` to declare and looked stable by construction - and it was, on the outside. The
 * plates INSIDE it were not: a nominee tag grew 636 -> 1498px while the card around it stood
 * still. "Nothing to declare" is not the same as "nothing to hold".
 */
export function stageExtraJs(
  staged: number | boolean | undefined,
  prefix: string,
  designJs: string | undefined,
): string {
  const own = (designJs ?? '').trim();
  if (!staged) return own;
  return own ? `${own}\n\n${stageFitRuntimeJs(prefix)}` : stageFitRuntimeJs(prefix);
}

/**
 * THE ROOM IS THE DESIGN'S OWN, WHENEVER THE TEXT ARRIVES. The calibration runs once the fonts are
 * in, and it used to measure whatever was on the page by then. A value sent with the page (OGraf's
 * load(), a web page file's own values, an output opened again) counted as the design: a long text
 * kept its full size and took more rows, a short one made the panel smaller, and no later update
 * put it right (#5140). A graphic loaded while it is not shown had nothing to measure at all, and in
 * a package whose scripts are files of their own the fonts are "ready" before there is a body, so
 * every line was held to one row, the example text included (#5142).
 *
 * So each panel is copied when the document is ready, after the design's own code has built its
 * rows and before any value. When the panel says something else by the time it can be measured, the
 * copy stands in its place for that one measurement, and its reserves go to the same lines of the
 * real panel. This decides only WHAT is measured: how a line wraps and shrinks is unchanged.
 *
 * The two texts below are also what a graphic saved before this is upgraded with
 * (blocks/stageFitUpgrade.ts), so they lean only on what every stored version of the runtime has.
 */
export const STAGE_DRAWN_JS = `// THE ROOM IS MEASURED FROM THE DESIGN'S OWN WORDS, whenever the operator's arrive. Each panel is
// copied once the document is ready, before any value is sent. A panel that says something else by
// the time its fonts are in, or that was not shown until later, is measured by that copy.
var stageDrawn = [];             // every panel as the design drew it
var stageHeld = null;            // the calibration still owed, while the graphic is not shown
var stageMeasuring = false;      // a calibration is running
var STAGE_STEADY = '[data-stage-strip]';   // the panels that keep their height whatever they say, with the tables below
var STAGE_KEPT = ['room', 'fill', 'selfh', 'selffill'];
var STAGE_PINS = ['fontSize', 'maxWidth', 'height', 'minHeight', 'paddingBottom', 'whiteSpace', 'overflowWrap', 'textAlign', 'display', 'webkitBoxOrient', 'webkitLineClamp'];

function stageOnPage() {
  return document.documentElement.getClientRects().length > 0;
}

// A strip on air all match, and a results table: pressing Final adds a word to its heading, and a
// table whose heading needs one row more for it would jump at that press.
function stageSteady(box) {
  if (!box.matches) return false;
  return box.matches(STAGE_STEADY) || (typeof markFinal === 'function' && box.matches('.results-board-box'));
}

function stageWithin(box) {
  return [box].concat([].slice.call(box.querySelectorAll('*')));
}

// What the fit has remembered and set on an element.
function stagePinsOf(el) {
  var is = { kept: {}, set: {}, rows: el.noacgStageRows || null, any: false };
  STAGE_KEPT.forEach(function (name) {
    is.kept[name] = el.getAttribute('data-stage-' + name);
    if (is.kept[name] !== null) is.any = true;
  });
  STAGE_PINS.forEach(function (name) { is.set[name] = el.style[name]; });
  return is;
}

function stagePin(el, is) {
  STAGE_KEPT.forEach(function (name) {
    if (is && is.kept[name] !== null) el.setAttribute('data-stage-' + name, is.kept[name]);
    else el.removeAttribute('data-stage-' + name);
  });
  var hidden = el.style.display === 'none';
  STAGE_PINS.forEach(function (name) { el.style[name] = is ? is.set[name] : ''; });
  if (hidden) el.style.display = 'none';     // a line the operator's values closed stays closed
  el.noacgStageRows = is ? is.rows : null;
  el.noacgStageLate = false;
}

// The attributes a stylesheet reads, for what stands above a panel.
function stageAttrsOf(el) {
  var attrs = {};
  for (var i = 0; i < el.attributes.length; i++) {
    var name = el.attributes[i].name;
    if (name === 'class' || name === 'hidden' || /^data-(?!stage-)/.test(name)) attrs[name] = el.attributes[i].value;
  }
  return attrs;
}

// Puts them on and says whether any differed.
function stageSetAttrs(el, attrs) {
  var now = stageAttrsOf(el), changed = false, name;
  for (name in now) if (!(name in attrs)) { el.removeAttribute(name); changed = true; }
  for (name in attrs) if (now[name] !== attrs[name]) { el.setAttribute(name, attrs[name]); changed = true; }
  return changed;
}

function stageKeepDrawn() {
  stageDrawn = stageFitBoxes().map(function (box) {
    var drawn = { box: box, copy: box.cloneNode(true), els: stageWithin(box), above: [], letGo: false };
    drawn.twins = stageWithin(drawn.copy);
    drawn.pins = drawn.els.map(stagePinsOf);
    drawn.twins.forEach(function (twin, i) {
      twin.stageFitted = drawn.els[i].stageFitted;
      twin.noacgStageRows = drawn.els[i].noacgStageRows;
      if (/^(VIDEO|AUDIO)$/.test(twin.tagName)) twin.removeAttribute('autoplay');
      if (twin.tagName === 'IFRAME') twin.removeAttribute('src');
    });
    // A class above the panel can change its layout too.
    for (var up = box.parentElement; up; up = up.parentElement) drawn.above.push({ el: up, attrs: stageAttrsOf(up) });
    // A design lets the panel's reserve go when a value changes what the board is (a quiz with fewer
    // answers). Not shown it has none yet, so this stands in for it: gone later means let go.
    if (!box.hasAttribute('data-stage-room')) box.setAttribute('data-stage-room', 'held');
    return drawn;
  });
}

// Rows a design builds from its data are built again by a load that changes nothing. A panel with the
// same words in the same parts is the drawn one, so its new rows stand where the drawn ones did.
function stageSameParts(drawn, now) {
  return now.length === drawn.els.length && drawn.box.textContent === drawn.copy.textContent && now.every(function (el, i) {
    return el.tagName === drawn.els[i].tagName && el.getAttribute('class') === drawn.els[i].getAttribute('class')
      && (el.children.length > 0 || el.textContent === drawn.twins[i].textContent);
  });
}

// Whether a panel holds anything but what the design drew: other words, another picture, or its
// rows built again.
function stageChanged(drawn) {
  var now = stageWithin(drawn.box);
  if (drawn.letGo || now.length !== drawn.els.length || drawn.box.textContent !== drawn.copy.textContent) return true;
  return now.some(function (el, i) {
    return el !== drawn.els[i] || (el.tagName === 'IMG' && (el.getAttribute('src') !== drawn.twins[i].getAttribute('src')
      || (el.style.display === 'none') !== (drawn.twins[i].style.display === 'none')));
  });
}

function stageRunCalibration(calibrate) {
  stageCalibrated = false;
  stageMeasuring = true;
  stageDrawn.forEach(function (drawn) { drawn.box.stageFull = null; });
  try {
    calibrate();
    stageKept().forEach(function (el) { el.stageRest = stagePinsOf(el); });
  } finally { stageMeasuring = false; stageCalibrated = true; }
}

// The passes a design lays its own rows out with, which the fit then measures.
function stageLayRowsOut() {
  if (typeof fitKeptWords === 'function') fitKeptWords();
  if (typeof pollLayout === 'function') pollLayout();
  if (typeof fitBoardRows === 'function') fitBoardRows();
}

// Measures the copies in the panels' place and hands their reserves over. The operator's panel is
// back before this returns, whatever happens, and stays rendered meanwhile, so nothing on it
// starts again. The fit of the operator's own words is the caller's.
function stageMeasureDrawn(calibrate) {
  var boxesOf = stageFitBoxes, live = boxesOf(), moving = [], measured = false;
  stageDrawn = stageDrawn.filter(function (drawn) { return live.indexOf(drawn.box) >= 0; });
  if (!stageDrawn.length) return stageRunCalibration(calibrate);
  stageCalibrated = false;                   // the second time round it was already declared over
  stageMeasuring = true;
  try {
    stageDrawn.forEach(function (drawn) {
      var style = drawn.box.style;
      drawn.was = { position: style.position, visibility: style.visibility, transition: style.transition };
      style.transition = 'none';
      style.position = 'absolute';
      style.visibility = 'hidden';
      drawn.box.parentNode.insertBefore(drawn.copy, drawn.box);
      drawn.above.forEach(function (up) {
        up.now = stageAttrsOf(up.el);
        // A class can carry a CSS animation, and putting it back would start that from the top.
        var running = up.el.getAnimations ? up.el.getAnimations({ subtree: true }) : [];
        if (stageSetAttrs(up.el, up.attrs)) moving = moving.concat(running.map(function (one) { return { was: one, at: one.currentTime }; }));
      });
      // sb22 pairs its columns for long names; it is measured on one row of them.
      drawn.twins.forEach(function (twin) { if (twin.classList) twin.classList.remove('scoreboard-podiums-paired'); });
    });
    stageFitBoxes = function () { return stageDrawn.map(function (drawn) { return drawn.copy; }); };
    stageLayRowsOut();
    stageRunCalibration(calibrate);
    measured = true;
  } catch (e) {
    if (window.console) console.error(e);
  } finally {
    stageFitBoxes = boxesOf;
    stageMeasuring = false;
    stageCalibrated = true;
    // The last panel first: two of them can stand under one ancestor, which the second found changed.
    stageDrawn.slice().reverse().forEach(function (drawn) {
      if (drawn.copy.parentNode) drawn.copy.parentNode.removeChild(drawn.copy);
      drawn.above.forEach(function (up) { if (up.now) stageSetAttrs(up.el, up.now); });
      drawn.box.style.position = drawn.was.position;
      drawn.box.style.visibility = drawn.was.visibility;
    });
    stageGoOn(moving);
    stageDrawn.forEach(function (drawn) { drawn.box.style.transition = drawn.was.transition; });
  }
  var lines = stagedLines();
  stageDrawn.forEach(function (drawn) {
    // A measurement that failed leaves what was measured when the document was ready.
    var pins = measured ? drawn.twins.map(stagePinsOf) : drawn.pins;
    var now = stageWithin(drawn.box), same = stageSameParts(drawn, now);
    now.forEach(function (el, i) {
      if (!i) return;
      var is = pins[same ? i : drawn.els.indexOf(el)] || null;
      // A row built since with other words has no reserve, as one built after the calibration has none.
      if ((is && is.any) || stagePinsOf(el).any || lines.indexOf(el) >= 0) stagePin(el, is);
      el.stageRest = is && is.any ? is : null;
    });
    var room = drawn.letGo ? null : pins[0].kept.room;
    if (room === null) drawn.box.removeAttribute('data-stage-room');
    else drawn.box.setAttribute('data-stage-room', room);
    drawn.box.style.minHeight = room === null ? '' : pins[0].set.minHeight;
  });
  try { stageLayRowsOut(); } catch (e) { if (window.console) console.error(e); }   // the words are fitted all the same
  if (typeof repairPodiumRows === 'function') setTimeout(repairPodiumRows, 0);
}

// CSS animations that a class put back has started again go on from where they were.
function stageGoOn(moving) {
  moving.forEach(function (one) {
    var target = one.was.effect && one.was.effect.target;
    if (!target || !one.was.animationName) return;
    target.getAnimations({ subtree: true }).forEach(function (now) {
      if (now !== one.was && now.animationName === one.was.animationName && now.effect.target === target
        && now.effect.pseudoElement === one.was.effect.pseudoElement) now.currentTime = one.at;
    });
  });
}

// THE PANEL IS AS TALL AS ITS WORDS NEED, up to the room it was drawn with. The lines at their drawn
// size, and the empty ones, let their height go; when that makes the panel lower by more than a
// rebuilt row's few pixels it stays so, and otherwise everything keeps the height it had. A line that
// had to get smaller keeps its room, and the panels stageSteady names keep their height.
function stageGiveRowsBack() {
  if (!stageCalibrated || stageMeasuring || typeof stageLayoutHeight !== 'function') return;
  stageFitBoxes().forEach(function (box) {
    var held = parseFloat(box.style.minHeight);
    if (!held || stageSteady(box)) return;
    var pinned = [].slice.call(box.querySelectorAll('[data-stage-room], [data-stage-selfh]')).filter(function (el) { return el.style.height; });
    var full = { room: held + 'px', els: pinned, heights: pinned.map(function (el) { return el.style.height; }) };
    pinned.forEach(function (el) { if (!el.style.fontSize || !(el.textContent || '').trim()) el.style.height = ''; });
    box.style.minHeight = '';
    box.stageFull = full;
    if (stageLayoutHeight(box, window.getComputedStyle(box)) > held - STAGE_FIT_FLOOR_PX / 2) return stageTakeRowsBack(box);
    // A tile as tall as the panel was goes down with it.
    pinned.forEach(function (el) { if (el.offsetHeight > box.clientHeight) el.style.height = ''; });
    box.stageGave = true;
  });
}

// Puts back what that let go. True when rows had been given back.
function stageTakeRowsBack(box) {
  var full = box.stageFull, gave = box.stageGave;
  if (!full) return false;
  full.els.forEach(function (el, i) { if (el.hasAttribute('data-stage-room') || el.hasAttribute('data-stage-selfh')) el.style.height = full.heights[i]; });
  if (box.hasAttribute('data-stage-room')) box.style.minHeight = full.room;
  box.stageGave = false;
  return gave;
}

// A fit starts from the full room every time, so the same words end the same whatever was there
// before them. The fit itself passes over a line with no words, which would keep what the last ones
// did to it: that line goes back to what it was with the design's own.
function stageStartFull() {
  var gave = stageFitBoxes().filter(stageTakeRowsBack);
  if (stageCalibrated) stageKept().forEach(function (el) {
    if (!(el.textContent || '').trim()) stagePin(el, el.stageRest || null);
  });
  // The rows of a long board were sized beside a panel that had given rows back.
  if (gave.length && typeof fitBoardRows === 'function') fitBoardRows();
}

// The lines with a reserve, in every panel.
function stageKept() {
  return stageFitBoxes().reduce(function (all, box) {
    return all.concat([].slice.call(box.querySelectorAll('[data-stage-room], [data-stage-selfh]')));
  }, []);
}

// Runs the calibration once the document is ready and the fonts its text asked for are in.
function stageWhenReady(calibrate) {
  var holdHeight = holdStageHeight;
  holdStageHeight = function () { holdHeight(); stageGiveRowsBack(); };
  var parsed = document.readyState !== 'loading', early = false;
  function stageMeasure() {
    if (!parsed) { early = true; return; }   // no body yet: there is nothing to measure
    if (!stageOnPage()) return stageOwe(calibrate);
    if (!early && !stageDrawn.some(stageChanged)) return stageRunCalibration(calibrate);
    stageMeasureDrawn(calibrate);
    fitStagedText();
  }
  if (parsed) stageKeepDrawn();
  else {
    document.addEventListener('DOMContentLoaded', function () {
      parsed = true;
      stageKeepDrawn();
      if (early) document.fonts.ready.then(stageMeasure);
    });
  }
  document.fonts.ready.then(stageMeasure);
}

function stageOwe(calibrate) {
  stageHeld = calibrate;
  // Without this a graphic shown again with no update would stay unmeasured until the next one. It
  // watches until nothing is owed: a graphic can be hidden again before its fonts are in.
  if (typeof ResizeObserver !== 'function') return;
  var watch = new ResizeObserver(function () {
    if (stageHeld && stageOnPage()) fitStagedText();
    if (!stageHeld) watch.disconnect();
  });
  watch.observe(document.documentElement);
}

// Called first by every fit: runs the calibration that is owed. True while the page is not there.
function stageStillHeld() {
  if (stageMeasuring) return false;
  // Seen before this fit reserves again, so a quiz that went from four answers to two and back counts.
  stageDrawn.forEach(function (drawn) { if (!drawn.box.hasAttribute('data-stage-room')) drawn.letGo = true; });
  var owed = stageHeld;
  if (!owed) {
    stageStartFull();
    return false;
  }
  if (!stageOnPage()) return true;
  stageHeld = null;
  stageMeasureDrawn(owed);
  // A hidden page fetches no fonts, so they may start only now. This measurement is then the
  // substitute's, and the calibration is owed once more when they are in. The timeout lets the
  // late-face refit below run first: it clears reserves, and the calibration must come after.
  if (document.fonts && document.fonts.status === 'loading') {
    stageHeld = owed;
    document.fonts.ready.then(function () { setTimeout(function () { if (stageHeld) fitStagedText(); }, 0); });
  }
  return false;
}

`;

/** The fit's opening, as it was first and as it is. */
export const STAGE_FIT_HEAD_V1 = `function fitStagedText() {
  var lines = stagedLines();
`;
export const STAGE_FIT_HEAD = `${STAGE_DRAWN_JS}function fitStagedText() {
  if (stageStillHeld()) return;
  var lines = stagedLines();
`;

/** The calibration's opening, as it was first and as it is. */
export const STAGE_READY_V1 = `  document.fonts.ready.then(function () {
    // Re-measure from scratch: the reserve taken against the fallback face is not this design's.
`;
export const STAGE_READY = `  stageWhenReady(function stageCalibrate() {
    // Re-measure from scratch: the reserve taken against the fallback face is not this design's.
`;

/**
 * The emitted runtime, for a category whose masked lines are `.<prefix>-mask > span`.
 *
 * Deliberately ES5 and comment-rich: it ships inside the user's own template.js, where it has to
 * read as ordinary code a professional can edit.
 */
export function stageFitRuntimeJs(prefix: string): string {
  return `// Hold every line to the room this design gives it, so the panel never grows taller than
// it was drawn. Called after each update() (see update() above) and once the fonts are in.
//
// The room is measured ONCE, from the design's own sample text, and remembered on the element:
// that is "the rows this line was drawn for". Everything the operator types afterwards is fitted
// into it by reducing the font size, never past STAGE_FIT_MIN of the design size.
var STAGE_FIT_MIN = 0.55;        // never shrink below 55% of the size the design asks for
// …and never below the CATALOG'S OWN TYPE FLOOR either, whatever the design size was. 55% of a
// 32px letter is 17.6px, which is under the 20px this catalogue holds every graphic to
// (scripts/type-floor.mjs, DESIGN_LANGUAGE §1) - so the relative floor alone let the fit shrink
// text into illegibility and the type-floor gate caught four variants doing it. Past this point
// a tight line is the better failure: the words stay readable and the panel still holds.
var STAGE_FIT_FLOOR_PX = 20;
var stageCalibrated = false;     // true once the design's own sample has been measured

// A RESERVE IS A LAYOUT NUMBER, AND A RECT IS THE VISUAL BOX - the two stop agreeing the moment
// anything above the line is TRANSFORMED. \`getBoundingClientRect\` reports the box after every
// ancestor transform has been applied, so a line inside a CSS-animated badge is measured through
// whatever that animation was doing on the frame the fit happened to run. Both halves of that were
// shipping (measured 2026-08-23/24, on the run that made e2e/catalog-baseline.spec.ts flake with a
// DRIFTING element set - nothing about the graphics had moved, the measurement had):
//
//   - gt03's badge SCALES as it pops, so its clock reserved 412px, 417px and 418px across three
//     runs for an element that is 400px in layout - the reserve was the pop, frozen at whatever
//     moment the fit landed on.
//   - gt04's badge only TRANSLATES, which should cost nothing - but the rect still comes back
//     through the composited matrix, so its height alternates between 399.9999694824219 and
//     400.0000305175781 from frame to frame, and \`Math.ceil\` turns that into 400 or 401.
//
// So the reserve is read off the LAYOUT box instead. \`getComputedStyle().height\` is the used
// height in px - sub-pixel, and blind to transforms, which is exactly the difference that matters
// (\`offsetHeight\` is blind to them too but rounds to a whole pixel, and a reserve rounded DOWN is
// a clipped design). It is the content box unless the element says otherwise, so the padding and
// border are added back to keep this the border box the rest of this file measures in.
//
// Snapped to 1/64 px, Blink's own layout unit, so a used value that comes back with a float tail
// still lands on one number every time. A genuine sub-pixel reserve (188.5) is untouched and still
// rounds up to a whole 189 where the caller asks for that.
function stageLayoutHeight(el, cs) {
  var h = parseFloat(cs.height);
  if (!(h >= 0)) return Math.round(el.getBoundingClientRect().height * 64) / 64;  // not laid out
  if (cs.boxSizing !== 'border-box') {
    h += (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) +
      (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
  }
  return Math.round(h * 64) / 64;
}

// THE PANELS THIS RUNTIME LOOKS AFTER, kept in a shared list rather than baked into each
// function as one selector.
//
// It matters when a graphic is INSERTED into another (blocks/templateInsert.ts). Both templates
// carry this same runtime, so the merged file declares these functions twice and the later
// declaration wins - and if each copy had its own hardcoded selector, the losing graphic would
// silently stop being fitted. Registering the selector instead means whichever copy survives
// still fits BOTH panels, which is what makes the duplicate harmless rather than quietly
// destructive. It is also why these names can sit in that file's scaffold allowlist honestly:
// they are assembler scaffolding, like setFieldValue, not design-owned logic.
var STAGE_FIT_BOXES = (window.__noacgStageFitBoxes = window.__noacgStageFitBoxes || []);
if (STAGE_FIT_BOXES.indexOf('.${prefix}-box') < 0) STAGE_FIT_BOXES.push('.${prefix}-box');

function stageFitBoxes() {
  var found = [];
  for (var i = 0; i < STAGE_FIT_BOXES.length; i++) {
    var els = document.querySelectorAll(STAGE_FIT_BOXES[i]);
    for (var j = 0; j < els.length; j++) found.push(els[j]);
  }
  return found;
}

// One row of this line, at the size the design asks for. \`line-height: normal\` computes to a
// keyword rather than a number on some faces, so fall back to the CSS default ratio.
function stageLineHeight(el, cs, design) {
  var line = parseFloat(cs.lineHeight);
  return (line && !isNaN(line)) ? line : design * 1.2;
}

// ONE ROW OF THIS LINE AS THE BROWSER DRAWS IT: the height it takes, and the height its letters
// report (\`scrollHeight\` reads the glyph box, which on most faces is taller than a tight
// line-height). Read off the line itself with its wrapping held, because neither can be worked out:
// \`line-height: normal\` is the face's own, and so is the glyph box.
function stageOneRow(el, cs) {
  el.style.height = '';
  el.style.whiteSpace = 'nowrap';
  var row = { room: stageLayoutHeight(el, cs), fill: el.scrollHeight };
  el.style.whiteSpace = '';
  return row;
}

// EVERY LEAF TEXT ELEMENT inside the staged panel, not just the masked lines the presets
// choreograph. A poll's option rows, a standings board's names and a queue's entries are built by
// the design's own runtime from a textarea, so they carry no mask - and they are exactly where
// the remaining height came from once the masked lines were held. A leaf that already fits is
// left alone, so widening the net costs nothing on the designs that did not need it.
function stagedLines() {
  var boxes = stageFitBoxes();
  var all = [];
  for (var b = 0; b < boxes.length; b++) {
    var kids = boxes[b].querySelectorAll('*');
    for (var k = 0; k < kids.length; k++) all.push(kids[k]);
  }
  var out = [];
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    if (el.children.length) continue;                       // not a leaf: its children carry the text
    var text = (el.textContent || '').trim();
    if (!text) continue;                                    // nothing to fit
    // A one- or two-character leaf is a glyph, a letter chip or a single digit: it cannot
    // wrap, so it has no room to be held to - and reserving one clipped sn03's avatar, whose
    // icon sits inside a fixed circular frame that was never ours to resize.
    // A line fitted before goes through the fit all the same: "NY" after a long name kept its smaller
    // size, its second row and its centring.
    if (text.length < 3 && !el.stageFitted) continue;
    if (el.className && String(el.className).indexOf('noacg-data-source') >= 0) continue;
    if (el.noacgStageRows) stageUnpin(el);                  // the clamp a strip set is not the design's
    // A DESIGN THAT ALREADY BOUNDS ITS OWN LINE IS LEFT ALONE. \`-webkit-line-clamp\` is the
    // author saying how many rows this line may have; imposing a reserve on top of that fights
    // a decision already made, and the audience pack's own gate caught it - a clamped question
    // ended up taller than the clamp allows. The rule is the one the stage follows everywhere:
    // where the design has stated the room, the runtime does not restate it.
    var clamp = window.getComputedStyle(el).webkitLineClamp;
    if (clamp && clamp !== 'none') continue;
    out.push(el);
  }
  return out;
}

${STAGE_FIT_HEAD}  // Every line back to its design size first: a line fitted beside a neighbour that still had its last
  // size found another width than it would find next time, and the same names took one row on one
  // update and two on the next.
  for (var k = 0; k < lines.length; k++) stageDesignSize(lines[k]);
  for (var i = 0; i < lines.length; i++) fitOneStagedLine(lines[i]);
  // A line fitted early can lose width to one fitted after it (the columns of a bracket share the
  // panel), wrap again inside its pin and lie on the line below. Such a line is fitted once more.
  for (var j = 0; j < lines.length; j++) {
    if (lines[j].style.height && stageOutgrown(lines[j])) fitOneStagedLine(lines[j]);
  }
  holdStageStrips(lines);
  holdStageHeight();
}

// A STRIP THAT IS ON AIR FOR A WHOLE MATCH NEVER CHANGES HEIGHT (\`data-stage-strip\` on its panel).
// A line there may take extra rows only from the air the strip already has: while the strip stands
// taller than it was drawn, the tallest such line gives a WHOLE row back, never half of one, and an
// ellipsis marks what went.
function holdStageStrips(lines) {
  var strips = document.querySelectorAll('[data-stage-strip][data-stage-room]');
  for (var s = 0; s < strips.length; s++) {
    var drawn = parseFloat(strips[s].getAttribute('data-stage-room'));
    while (stageLayoutHeight(strips[s], window.getComputedStyle(strips[s])) > drawn + 0.5) {
      var tallest = null;
      for (var i = 0; i < lines.length; i++) {
        var took = lines[i].noacgStageRows;
        if (!took || !strips[s].contains(lines[i]) || took.rows * took.rowH <= took.room) continue;
        if (!tallest || took.rows * took.rowH > tallest.noacgStageRows.rows * tallest.noacgStageRows.rowH) tallest = lines[i];
      }
      if (!tallest) break;
      var left = tallest.noacgStageRows;
      left.rows--;
      tallest.style.paddingBottom = '';
      tallest.style.display = '-webkit-box';
      tallest.style.webkitBoxOrient = 'vertical';
      tallest.style.webkitLineClamp = String(left.rows);
    }
  }
}

// THE OUTER GUARANTEE. Fitting the lines is what SHOULD keep the panel its own size, and on a
// design whose text is all in lines it does. It is not enough on a board whose runtime rebuilds
// its own rows: the row elements are replaced wholesale on every update, so anything remembered
// on them is gone, and one reflow the fit did not see would move the panel again. Reserving the
// panel's own height closes that for good - measured once, from the design's own content, on the
// same terms as everything else here.
function holdStageHeight() {
  var boxes = stageFitBoxes();
  for (var i = 0; i < boxes.length; i++) holdOneStageBox(boxes[i]);
}

function holdOneStageBox(box) {
  var room = parseFloat(box.getAttribute('data-stage-room') || '');
  if (!room) {
    box.style.height = '';
    // The panel's own reserve reads the layout box for the same reason its lines do: a panel
    // whose content animates would otherwise reserve whatever that animation was mid-way through.
    room = stageLayoutHeight(box, window.getComputedStyle(box));
    if (!room) return;
    box.setAttribute('data-stage-room', room);
  }
  box.style.boxSizing = 'border-box';   // the reserve is the border box it was measured from
  // HEIGHT, and deliberately NOT overflow:hidden - the same lesson as the lines above, one
  // level up. The height is what holds the panel; hiding the overflow as well cut content on
  // 17 designs at their OWN default text. If a value ever beats the shrink floor it bleeds a
  // little rather than losing words, and the panel still has not moved.
  // A FLOOR, not a fixed height, and only while the words are fitted: a panel whose words need
  // fewer rows gives them back afterwards (stageGiveRowsBack). It has to be allowed to grow when a
  // value is so long that the shrink hits the
  // 20px type floor and still does not fit. Pinning it there instead makes the runtime bench
  // fail with siblings overlapping by 71%: with the words held at a legible size and the panel
  // refusing to give, the only thing left to collide is the content.
  box.style.minHeight = room + 'px';
}

// THE WIDTH OF THE TEXT ITSELF, and deliberately NOT \`scrollWidth\`. A design's backdrop is often
// a pseudo-element that OVERHANGS its box on purpose - ss02's slab and chip both lean -8deg, and
// a skewed absolutely-positioned layer counts towards the element's scrollable overflow. So
// scrollWidth reported 936 against a 920px row and the runtime read a painted lean as the
// headline running out of its box: 92px shipped at 66px, at the design's own default words.
// A Range over the element's own text nodes measures letters and nothing else, and on a wrapped
// block its rects are the line boxes - so the widest ROW is what gets compared, which is the
// number that decides whether anything is actually outside the box.
// A FIGURE: a value of digits and the marks a score or a clock carries, and no letters.
function stageIsFigure(value) {
  var s = String(value == null ? '' : value);
  return /[0-9]/.test(s) && !/[^0-9\\s:.,'+%\\u2212\\u2013-]/.test(s);
}

// How many rows the line's text occupies now (distinct line tops of its text).
function stageRowCount(el) {
  if (!document.createRange) return 1;
  var range = document.createRange();
  range.selectNodeContents(el);
  var rects = range.getClientRects();
  var tops = [];
  for (var i = 0; i < rects.length; i++) {
    var t = Math.round(rects[i].top);
    if (rects[i].width > 0 && tops.indexOf(t) < 0) tops.push(t);
  }
  return tops.length || 1;
}

// Whether the wrapped rows need more height than the line's box has. Counted in ROWS: two tight rows
// can stand well past the box and still report less than half a row of \`scrollHeight\`, because the
// box's own padding, or the room its one row had to spare, swallows the difference.
function stageOutgrown(el) {
  var rows = stageRowCount(el);
  if (rows < 2) return false;
  var cs = window.getComputedStyle(el);
  var need = rows * stageLineHeight(el, cs, parseFloat(cs.fontSize)) +
    (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) +
    (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
  return need > stageLayoutHeight(el, cs) + 1;
}

// HOW FAR A WORD OUTGREW ITS LINE: the width of the widest word that broke over two rows, against
// the line's own, and 1 when none broke. A broken word fits the width by definition, so nothing else
// here sees it: "PARLIAMENTAR / Y ELECTION" stood in ss02's two rows at full size. A word ends at a
// space, a hyphen or a slash, and scripts written without spaces are left alone.
function stageBrokenWord(el, limit, turn) {
  var text = el.firstChild;
  if (!(limit > 0) || !text || text.nodeType !== 3 || stageRowCount(el) < 2) return 1;
  var range = document.createRange();
  var words = /[^\\s\\-\\u2010-\\u2015\\/\\u00ad\\u200b\\u0e00-\\u0e7f\\u3000-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff\\uff00-\\uffef]{2,}/g;
  var worst = 1;
  for (var m = words.exec(text.data); m; m = words.exec(text.data)) {
    range.setStart(text, m.index);
    range.setEnd(text, m.index + m[0].length);
    var rects = range.getClientRects();
    var width = 0;
    for (var i = 0; i < rects.length; i++) width += stageRectWidth(rects[i], turn);
    if (rects.length > 1 && Math.abs(rects[rects.length - 1].top - rects[0].top) > rects[0].height / 2) worst = Math.max(worst, 1.01 * width / limit);
  }
  return worst;
}

// THE TURN A LINE STANDS UNDER: every transform from it to the top, as the four numbers of one
// matrix, or null when they leave it as laid out (a move does). A rect is the box after them, so an
// update during an entrance, or a line on a leaning panel, read its widths through the motion and
// shrank a text that fits (#4198).
function stageTurn(el) {
  var a = 1, b = 0, c = 0, d = 1;
  // An applied place and size (control/appearanceRuntime.ts) answers rects as if it were not there.
  var placed = Element.prototype.__noacgAppearanceHosts || [];
  for (var p = el; p && p.nodeType === 1; p = p.parentNode) {
    for (var h = 0; h < placed.length && placed[h].el !== p;) h++;
    if (h < placed.length) continue;
    var m = /^matrix(3d)?\\(([^)]+)\\)$/.exec(window.getComputedStyle(p).transform || '');
    if (!m) continue;
    var n = m[2].split(',').map(parseFloat);
    if (m[1]) {
      if (n[3] || n[7] || n[11]) return [0, 0, 0, 0];   // perspective: a rect has no way back
      n = [n[0], n[1], n[4], n[5]];
    }
    var a2 = n[0] * a + n[2] * b;
    var c2 = n[0] * c + n[2] * d;
    b = n[1] * a + n[3] * b;
    d = n[1] * c + n[3] * d;
    a = a2;
    c = c2;
  }
  if (Math.abs(a - 1) + Math.abs(b) + Math.abs(c) + Math.abs(d - 1) < 0.001) return null;
  return [Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d)];
}

// The width a rect had before that turn; 0 when the turn leaves nothing to read it from, and the
// callers then read the layout box, which knows no turn but rounds to whole pixels.
function stageRectWidth(rect, turn) {
  if (!turn) return rect.width;
  var det = turn[0] * turn[3] - turn[1] * turn[2];
  return Math.abs(det) > 0.01 ? (rect.width * turn[3] - rect.height * turn[2]) / det : 0;
}

function stageTextWidth(el, turn) {
  if (!document.createRange) return el.scrollWidth;
  var range = document.createRange();
  range.selectNodeContents(el);
  var rects = range.getClientRects();
  var widest = 0;
  for (var i = 0; i < rects.length; i++) widest = Math.max(widest, stageRectWidth(rects[i], turn));
  if (widest || !turn) return widest || el.scrollWidth;
  var cs = window.getComputedStyle(el);
  return el.scrollWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
}

// The room across, on the same terms: the CONTENT box, since that is the box the text sits in.
// Taken from the RECT and not from \`clientWidth\`, because clientWidth is rounded to whole pixels
// and the text width beside it is not - and half a pixel on a chip 50px across is a 1% overflow
// that is not there. Seventeen designs sat just past the fit's 0.5% tolerance on nothing else.
// \`clientWidth\` still answers one question the rect cannot: an inline box reports 0 there, and an
// inline box has no content width to hold anything to.
function stageContentWidth(el, cs, turn) {
  if (!el.clientWidth) return 0;
  var w = (stageRectWidth(el.getBoundingClientRect(), turn) || el.offsetWidth)
    - (parseFloat(cs.borderLeftWidth) || 0) - (parseFloat(cs.borderRightWidth) || 0)
    - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  return w > 0 ? w : 0;
}

// THE BOX A LINE IS DRAWN IN, if it has one: the nearest ancestor that actually paints - a tile,
// a chip, a coloured severity square. That box is FURNITURE, and furniture does not stretch to fit
// a longer word; the words fit the furniture. Found by walking up rather than by class name, so it
// works on any design without being told which of its elements are boxes.
function drawnBoxOf(el) {
  for (var p = el.parentNode; p && p.nodeType === 1 && p !== document.body; p = p.parentNode) {
    if (stagePaints(window.getComputedStyle(p))) return p;
  }
  return null;
}

// Whether the line draws its own tile, or is the only thing drawn in one. Read off the elements and
// never off the texts: a name whose neighbours are empty today is still a name among others. The
// panel itself is no tile.
function stageAlone(el, cs) {
  if (stagePaints(cs)) return true;
  var tile = drawnBoxOf(el);
  if (!tile || stageFitBoxes().indexOf(tile) >= 0) return false;
  for (var p = el.parentNode; p.children.length === 1; p = p.parentNode) if (p === tile) return true;
  return false;
}

// Whether an element draws a box of its own: a ground, a picture or a border.
function stagePaints(cs) {
  var bg = cs.backgroundColor;
  if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
  if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return true;
  return parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0;
}

// Everything this runtime pins on a line, taken back off. Used by the recalibration below, which
// has to put every line back to the design's own CSS BEFORE it measures any of them - the fit runs
// in document order, so anything still pinned is a sibling whose height is about to decide the
// reserve of the line being measured.
function stageUnpin(el) {
  el.style.fontSize = '';
  el.style.maxWidth = '';
  el.style.height = '';
  el.style.minHeight = '';
  el.style.paddingBottom = '';
  el.style.whiteSpace = '';
  el.style.overflowWrap = '';
  el.style.textAlign = '';
  el.style.display = '';
  el.style.webkitBoxOrient = '';
  el.style.webkitLineClamp = '';
  el.noacgStageRows = null;
}

// A line back at its design's size and wrapping. Its pinned height stays: that is the room it has.
function stageDesignSize(el) {
  el.style.fontSize = '';
  el.style.maxWidth = '';
  // …and at the design's own wrapping. A line the fit let wrap stays wrapping, so the next update (a
  // goal, with the same names) would not see it run out of its width and would fit it by another
  // rule: a long period name left sb05 97px tall after one update and 145px after two.
  el.style.whiteSpace = '';
  el.style.overflowWrap = '';
}

// A NAME IN A LIST GIVES UP ONLY WHAT IT MUST. A name a little too long wraps, reads as twice too
// tall and drops to 71% at once, where 95% would have kept it on its row: "Nico Hulkenberg" stood
// smaller than "Max Verstappen" on tt01. So the size is looked for once more, between the one that
// fits and the last that did not. Only for the rows a list builds (a field's own line has an id):
// they stand under each other, where the difference shows.
function stageGrowBack(el, tooBig, over, limitW, turn) {
  // Scaled to nothing it has no rows to count, so it keeps the size it has.
  if (turn && Math.abs(turn[0] * turn[3] - turn[1] * turn[2]) < 0.01) return;
  var fits = parseFloat(window.getComputedStyle(el).fontSize);
  if (!stageFitsAt(el, fits, over, limitW, turn)) return;
  for (var step = 0; step < 5 && tooBig - fits > 0.5; step++) {
    var size = (tooBig + fits) / 2;
    if (stageFitsAt(el, size, over, limitW, turn)) fits = size;
    else tooBig = size;
  }
  el.style.fontSize = fits + 'px';
}

// Whether the line fits its room at this size, by the measures fitOneStagedLine shrinks by.
function stageFitsAt(el, size, over, limitW, turn) {
  el.style.fontSize = size + 'px';
  // One row, smaller than drawn, is never taller than the design's own row.
  if (over > 0 && stageRowCount(el) > 1 && el.scrollHeight / over > 1.005) return false;
  var limit = limitW > 0 ? limitW : stageContentWidth(el, window.getComputedStyle(el), turn);
  return !(limit > 0) || Math.max(stageTextWidth(el, turn) / limit, stageBrokenWord(el, limit, turn)) <= 1.005;
}

function fitOneStagedLine(el) {
  // Not a \`noacg\` name: control/machineFollow.ts reads those as the runtime's own words.
  el.stageFitted = true;                   // a one-letter text is fitted from here on too
  stageDesignSize(el);                          // back to the design size before measuring
  el.style.minHeight = '';
  el.style.paddingBottom = '';
  el.style.textAlign = '';
  el.noacgStageRows = null;
  var cs = window.getComputedStyle(el);
  var design = parseFloat(cs.fontSize);
  if (!design) return;

  // A LINE INSIDE A DRAWN BOX IS GOVERNED BY THAT BOX, not by its own calibrated reserve. The
  // reserve says "this line had one row when the design was drawn", which is the right rule for a
  // line standing on its own and the wrong one inside a tile: the tile has its own width and
  // height, and a label that outgrows them runs straight out of the colour. The owner caught
  // exactly this on the alert strip, where "ADVISORY" became "ADVISORY WISNIEWSKA" and left the
  // blue square on both sides - a defect every gate here missed, because they all measured
  // whether the PANEL moved and none asked whether the text stayed inside its own box.
  var box = drawnBoxOf(el);
  var limitW = 0;
  var room = 0;
  // WHAT THE DESIGN'S OWN SAMPLE ACTUALLY FILLED, remembered beside the reserve and used for
  // nothing else. \`room\` is a LINE BOX and the overflow test below reads a CONTENT box; measuring
  // the reserve in one and the excess in the other made every line whose line-height sits under
  // its face's content ratio report an overflow at the design's OWN default text and shrink
  // permanently, with no operator input at all. Measured 2026-08-23 across the 290 staged
  // designs: 200 of them shipped a smaller font than their CSS declares, worst -23%, on 457 of
  // 459 shrunk lines - a designer typing 103px and getting 79px. So the excess is measured
  // against what this line settled at when the design was drawn: its own sample fits itself by
  // definition, and only what the operator types PAST it shrinks.
  var fill = 0;

  // THE LINE MAY BE ITS OWN BOX. On the alert strip the severity tile IS the label element - the
  // blue square is that element's own background - so looking at ANCESTORS finds only the panel,
  // which the label sits happily inside while spilling out of the colour it is painted on. The
  // element's own TEXT against its own content box is the honest test, and it is also the
  // discriminator that leaves an auto-width chip alone: a box that grows with its text never
  // reports an overflow, so only a box with a width of its own is ever touched here.
  var turn = stageTurn(el);
  var contentW = stageContentWidth(el, cs, turn);
  // A WORD AT THE TYPE FLOOR THAT STILL SITS INSIDE ITS CHIP, over the padding, stays one word. It
  // cannot shrink and has no space to wrap at, so fitting it could only break it: "OU/T" on tt02.
  var wholeWord = design <= STAGE_FIT_FLOOR_PX && !/\\s/.test((el.textContent || '').trim()) &&
    stageTextWidth(el, turn) <= el.offsetWidth;
  if (contentW > 0 && !wholeWord && stageTextWidth(el, turn) > contentW + 2) {
    limitW = contentW;
    // BOTH AXES COME FROM THE BOX AS DRAWN, and the height has to be the one measured at
    // calibration rather than the one it happens to have now: an auto-height element grows as it
    // wraps, so reading it live gives a ceiling that keeps rising and the line just keeps
    // wrapping. al03 then wrapped its way straight through the bottom of the alert panel and the
    // runtime bench caught it clipped mid-line. A tall tile still affords two rows; a one-row
    // slot still has to shrink. The box as drawn decides which.
    room = parseFloat(el.getAttribute('data-stage-selfh') || '');
    if (!room) {
      room = el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
      if (room > 0) el.setAttribute('data-stage-selfh', room);
      if (room > 0 && stageCalibrated) el.noacgStageLate = true;
    }
    if (!(room > 0)) room = 0;
    if (limitW > 0) {
      el.style.whiteSpace = 'normal';
      el.style.overflowWrap = 'break-word';
      el.style.height = '';
      box = el;                                 // it governs itself; centring below still applies
      // The same sample-fill the calibrated branch below records, on the same terms: the box as
      // drawn decides the ROOM, and what the design's own words filled decides what "past it"
      // means. Read after the height is cleared, so it is the content and not the pin.
      fill = parseFloat(el.getAttribute('data-stage-selffill') || '');
      if (!fill && !stageCalibrated) {
        fill = el.scrollHeight;
        if (fill) el.setAttribute('data-stage-selffill', fill);
      }
    }
  }

  // ONLY THE SELF-BOX CASE INTERVENES. A line overflowing an ANCESTOR that paints is real and the
  // sweep reports it, but the runtime does not touch it: the box is somebody else's layout, and
  // wrapping a line inside it moved panels the catalogue has its own contracts about - the sports
  // gate caught .scoreboard-event wrapping into ten rows and taking sb19 210px past what a card
  // may grow. The defect the owner found was the other kind: the alert tile IS the label element,
  // and that one the line can fix without reaching into a layout it does not own.
  if (box && box !== el) box = null;

  // The reserve, remembered from the first measurement - the design's own sample decides it.
  if (!limitW) {
    room = parseFloat(el.getAttribute('data-stage-room') || '');
    fill = parseFloat(el.getAttribute('data-stage-fill') || '');
  }
  if (!limitW && !room) {
    if (stageCalibrated) {
      // A line the design never showed us: it was BUILT by the design's own runtime after load
      // (a poll's options, a standings row, a queue entry), so a rebuild wipes the reserve every
      // time and re-measuring here would take it from the operator's value instead of the
      // design's. One row is the honest answer for a row - that is what a row is - and it is
      // what a board does with a long club name: keep the row, shrink the name. A row that IS one
      // row already fits it, so it is left exactly as the Take drew it (#4190).
      if (stageRowCount(el) <= 1 && (wholeWord || !(contentW > 0 && stageTextWidth(el, turn) > contentW * 1.005))) {
        el.style.height = '';                 // a pin from a face that has since landed
        return;
      }
      if (cs.display === 'inline') el.style.display = 'inline-block';
      var row = stageOneRow(el, cs);
      room = row.room;
      fill = row.fill;
    } else {
      el.style.height = '';                     // measure the natural block, not a reserve
      if (cs.display === 'inline') el.style.display = 'inline-block';
      // The RENDERED height, not scrollHeight: the latter answers "does this overflow", and
      // leaves out the box's own bottom padding, which under-reserves and then clips at the
      // design's OWN content - 37 variants did exactly that.
      // Round up: a reserve a sub-pixel short of the design's own line is a clipped design.
      // Off the LAYOUT height, so the round-up answers the design and not whatever an animated
      // ancestor was doing on this frame - see the note on stageLayoutHeight above.
      room = Math.ceil(stageLayoutHeight(el, cs));
      // …and the overflow the design already had at its own sample, which is the number the
      // shrink test needs and the rect cannot give.
      fill = el.scrollHeight;
    }
    if (!room) return;                          // not laid out yet; a later pass will catch it
    el.setAttribute('data-stage-room', room);
    if (fill) el.setAttribute('data-stage-fill', fill);
    if (stageCalibrated) el.noacgStageLate = true;
  }
  // A real HEIGHT, not a max-height, while the words are fitted: under a cap the text that was
  // there before would decide the room of this one. stageGiveRowsBack lets it go afterwards.
  // INLINE-BLOCK, never block. A height needs a block-level box, but promoting an inline span
  // to full block makes it fill its parent instead of shrink-wrapping, which re-wraps the row
  // around it and clipped 9 designs sideways at their OWN content.
  if (cs.display === 'inline') el.style.display = 'inline-block';
  // …AND NEVER ON A MULTI-COLUMN BLOCK. A definite height is what tells a multicol container to
  // stop balancing: it fills the first column to that height, the second, and then keeps going
  // into OVERFLOW COLUMNS to the RIGHT - outside the box, where the design's reveal mask clips
  // them away. So the words do not bleed a hair past the bottom, they disappear sideways, and
  // both of the probes below report a comfortable fit while it happens: scrollHeight sees no
  // vertical overflow because there is none, and a Range's rects are line boxes INSIDE a column,
  // each one narrower than the box. card80's two-column standfirst sat 0.25px inside its own
  // reserve at its own sample text, so the nightly's renderer spilled a third column where this
  // one does not (issue #36).
  //
  // An indefinite height is what the shrink lever needs anyway: with the height left alone the
  // container balances into the columns the design asked for and grows DOWNWARD, which is the
  // overflow scrollHeight can see - so the loop below shrinks the type to the reserve exactly as
  // it does for every other line, instead of being blind to it.
  var multicol = cs.columnCount !== 'auto' || cs.columnWidth !== 'auto';
  // HEIGHT ONLY, never overflow:hidden. The height is what holds the layout - that is the whole
  // contract. Hiding the excess as well only CUTS the words when the reserve is a sub-pixel
  // short, which the overflow gate caught on eleven designs at their OWN content; a hair of
  // bleed is a better failure than a clipped letter.
  el.style.height = multicol ? '' : room + 'px';

  // The bigger of the two floors wins: a design already at the floor never shrinks at all.
  var floor = Math.max(design * STAGE_FIT_MIN, Math.min(design, STAGE_FIT_FLOOR_PX));
  // The excess is measured against the LARGER of the two: the room the design gave the line, and
  // what the design's own words filled it with. The reserve stays the room - that is what holds
  // the panel - but "too tall" has to mean taller than the design ever was, never taller than a
  // box the browser was never going to keep the glyphs inside.
  var over = Math.max(room, fill || 0);
  // A FIGURE ON ONE ROW IS NEVER TOO TALL. A score's glyph box is taller than the line-height-1
  // row it sits on, so "10" and "100" read as overflowing a reserve measured off one "0" and shrank
  // to 80% of the drawn size on the scoreboards, while the row and the panel never grew at all.
  // Digits and score marks cannot wrap without a space, and a figure that is still one row has not
  // grown the panel, so only its width is judged - a held chip still shrinks a number it cannot
  // hold (owner, 2026-11-12: numbers keep their drawn size when the digit count changes).
  var oneRowFigure = stageIsFigure(el.textContent) && stageRowCount(el) <= 1;
  var tooBig = 0;                             // the smallest size that still did not fit
  for (var pass = 0; pass < 4; pass++) {
    var tallBy = oneRowFigure ? 1 : over > 0 ? (el.scrollHeight / over) : 1;
    // Sideways too: a line inside a fixed row or a HELD chip cannot reflow, so it runs out of the
    // box's side rather than off its bottom. Same lever, same floor - only the axis differs.
    // Against the BOX when there is one - a line whose own width is free grows with its text, so
    // its own box and its text agree forever and it never reports the overflow that is plainly
    // there on screen. What it has to fit inside is the furniture around it.
    var wideBy = 1;
    var limit = limitW > 0 ? limitW : stageContentWidth(el, window.getComputedStyle(el), turn);
    if (limit > 0) wideBy = Math.max(stageTextWidth(el, turn) / limit, stageBrokenWord(el, limit, turn));
    if (tallBy <= 1.005 && wideBy <= 1.005) break;    // it fits - leave the size alone
    var current = parseFloat(window.getComputedStyle(el).fontSize);
    // A wrapped block's height falls with the SQUARE of the size (shorter text, shorter rows),
    // so the linear ratio overshoots; the square root converges in about two passes. Width is
    // linear in the size, so that axis takes the ratio as it stands.
    var byHeight = tallBy > 1 ? Math.sqrt(1 / tallBy) : 1;
    var byWidth = wideBy > 1 ? (1 / wideBy) : 1;
    var next = Math.max(floor, current * Math.min(byHeight, byWidth));
    if (next >= current) break;                 // no progress left to make
    tooBig = current;
    el.style.fontSize = next + 'px';
    if (next === floor) break;                  // at the floor: as small as it may go
  }
  if (tooBig && !el.id && !multicol) stageGrowBack(el, tooBig, oneRowFigure ? 0 : over, limitW, turn);

  // PAST THE FLOOR THE LINE TAKES THE ROWS IT NEEDS. The reserve only holds the panel while the
  // words can still be shrunk into it; a value still too tall at the type floor kept its one-row
  // pin, and the rows it needed spilled out of that box, where the reveal mask or the panel's edge
  // sliced them mid-letter or hid them outright (#2216: a 60-letter name on sb26, a long kicker
  // on al09). The panel already lets go at this point (holdOneStageBox writes a floor, not a
  // height), so the line lets go too: the mask grows to the words, and the panel grows only when
  // the mask has no room of its own to give. Only ever past the floor, so every value that fits
  // keeps exactly the reserve it had. A row has to be spilling, not a pixel of rounding or a box's
  // own padding, and a line that governs itself (a drawn tile, \`limitW\`) keeps its tile.
  if (!limitW && !multicol && !oneRowFigure && over > 0) {
    var atCs = window.getComputedStyle(el);
    var atSize = parseFloat(atCs.fontSize);
    var spill = el.scrollHeight - over;
    if (atSize <= floor + 0.01 && (spill > stageLineHeight(el, atCs, atSize) / 2 || stageOutgrown(el))) el.style.height = '';
  }
  // A LINE THAT TRIMS ITSELF, AND PAINTS NOTHING, LETS GO THE SAME WAY. A scoreboard name capped at
  // a width hides its own overflow, so once it wraps past the floor the pin above does not bleed a
  // hair: it slices the second row through the letters (#4176, "Borussia Mönchengladbach" on sb24).
  // Counted in ROWS, because two tight rows can stand taller than the room and still report less
  // than half a row of spill. A line that paints its own box is a drawn tile, and that keeps its
  // size as before.
  if (limitW && !multicol && room > 0 && cs.overflowY !== 'visible' && !stagePaints(cs)) {
    var ownCs = window.getComputedStyle(el);
    var ownSize = parseFloat(ownCs.fontSize);
    var rowH = stageLineHeight(el, ownCs, ownSize);
    var rows = stageRowCount(el);
    if (rows > 1 && ownSize <= floor + 0.01 && rows * rowH > room + 0.5) {
      // At least the room it was drawn for: a later line can hand this one enough width to be a
      // single row again, and it must then sit exactly where a name that never wrapped sits.
      el.style.minHeight = room + 'px';
      el.style.height = '';
      // The last row keeps room for the tail of a g, which hangs below a line-height this tight.
      el.style.paddingBottom = Math.max(0, el.scrollHeight - el.clientHeight) + 'px';
      el.noacgStageRows = { rows: rows, rowH: rowH, room: room };
    }
  }

  // ONCE IT HAS WRAPPED, CENTRE IT. A label that took two rows inside a tile was drawn as one,
  // and a ragged left edge in a coloured square reads as a mistake rather than a choice; centred,
  // two short rows read as the label they are. Only for a line that draws its own box or stands
  // alone in one (sb18's event word on its orange), and only once it actually occupies more rows
  // than the design gave it - a single row, and a name among others however it wraps, keep the
  // alignment their designer chose.
  if (box && stageAlone(el, cs)) {
    var lh = stageLineHeight(el, window.getComputedStyle(el), design);
    if (lh > 0 && el.scrollHeight > lh * 1.5) el.style.textAlign = 'center';
  }
}

// Measure the design's own rows before any update() arrives. This file loads in <head>, so the
// lines do not exist yet - wait for the DOM, then again for the webfonts: the design's face loads
// with font-display: swap, and the FALLBACK wraps differently, so a reserve taken before the swap
// would be the wrong number of rows.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', fitStagedText);
} else {
  fitStagedText();
}
if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
${STAGE_READY}    // EVERY remembered number goes, not just the reserve - a sample-fill or a drawn-box height
    // measured against the fallback is the fallback's, by exactly the same argument.
    var lines = stagedLines();
    for (var i = 0; i < lines.length; i++) {
      lines[i].removeAttribute('data-stage-room');
      lines[i].removeAttribute('data-stage-fill');
      lines[i].removeAttribute('data-stage-selfh');
      lines[i].removeAttribute('data-stage-selffill');
      // …AND WHAT THE FIRST PASS PINNED, on EVERY line, before ANY line is re-measured. Each line
      // clears its own before measuring itself, which is not the same thing: the lines are fitted
      // in order, so while line 1 is being measured lines 2..n are still holding the FALLBACK
      // pass's heights, and a row pinned half a pixel off its natural height moves the box the
      // line above it is measured in. Measured on the alert strip: its severity tiles reserved 188
      // with the siblings still pinned and 189 from a clean sheet - a whole pixel of the shipped
      // reserve decided by leftovers.
      stageUnpin(lines[i]);
    }
    var boxes = stageFitBoxes();
    for (var b = 0; b < boxes.length; b++) {
      boxes[b].removeAttribute('data-stage-room');
      boxes[b].style.height = '';
      // …AND THE RESERVE ITSELF, which is the one number the first version of this forgot. The
      // panel's reserve is written as a \`min-height\`, so leaving it in place while re-measuring
      // makes the fallback pass a FLOOR under the real one: the panel can only ever come back the
      // same or taller, and what it keeps is whatever the substitute face happened to fill. Which
      // face the first pass saw is decided by whether the woff2 had arrived by DOMContentLoaded -
      // a property of the machine's load, not of the design - so this is how a timing difference
      // became a shipped reserve. Measured on the alert strip: 189px held against a real 188.5px,
      // and its four severity tiles, sized inside that panel, moved with it.
      boxes[b].style.minHeight = '';
    }
    fitStagedText();
    // Calibration is over: from here the design's own content has been seen, and anything that
    // appears later was built by the design's runtime rather than drawn by its author.
    stageCalibrated = true;
  });
} else {
  stageCalibrated = true;
}

// A face that lands after that, because a value needs it, refits every line in it. The design's
// own reserves stay: they were taken at ready in the design's own faces. What was measured since,
// against the operator's value, goes: the one-row reserve of every line first seen after calibration
// (a built row, a line empty at load), which was measured in the substitute.
function stageForgetLateFaces() {
  var lines = stagedLines();
  for (var i = 0; i < lines.length; i++) {
    if (!lines[i].noacgStageLate) continue;
    lines[i].removeAttribute('data-stage-room');
    lines[i].removeAttribute('data-stage-fill');
    lines[i].removeAttribute('data-stage-selfh');
    lines[i].noacgStageLate = false;
  }
}
${lateFaceRefitJs('stageForgetLateFaces(); fitStagedText();')}

// A RESET TAKES THE FIT WITH IT. It clears every inline style, the size a long value was fitted to
// among them, so the text is fitted again before the pose is composed.
if (typeof noacgResetGraphic === 'function') {
  (function (reset) {
    noacgResetGraphic = function () { reset.apply(this, arguments); fitStagedText(); };
  })(noacgResetGraphic);
}`;
}
