// ── Text fit (SVG) ────────────────────────────────────────────────────────────
// SVG text neither wraps nor clips: a longer value would run past the artwork. So each bound
// layer has a BUDGET - the width of the text the DESIGNER drew - and a value wider than that
// is SHRUNK until it fits: a smaller line of the designer's own type, never a squeezed one.
// (Condensing to the drawn width, which is what this did before, distorts tracking and glyph
// shapes, so one extra letter visibly broke the typeface.) A value that fits is left exactly
// as drawn. Remove this block to let text run free instead.
//
// The budget is measured from the DRAWN text, never from whatever happens to be on screen.
// A playout renderer replays its control log the moment the page exists, so the first value
// measured there is usually the operator's: a graphic that took its budget from that never
// condensed at all, and the same file squished in the editor while running past the artwork
// on air. The drawn text is remembered before update() can be called, and the budget is
// re-measured once the real typeface has loaded (the first pass may have measured a
// fallback face). The shrink is set on the bound node; a run carrying its OWN font-size
// keeps it, which Illustrator only writes when a designer sized one word by hand.
var svgFitDrawn = {};                           // id -> the text the designer drew
var svgFitLines = {};                           // id -> the LINES they drew it on, for a block
var svgFitStep = {};                            // id -> the LEADING they drew those lines at, px
var svgFitWidths = {};                          // id -> that text's width, in the real face
var svgFitSizes = {};                           // id -> the font size it was drawn at, in px
var svgFitRoom = {};                            // id -> { width, lines } the design offers it
var svgFitAlign = {};                           // id -> { h, v } read off where the line was drawn
var svgFitPose = {};                            // id -> a copy of the line as drawn, to read it again
var svgFitExtra = {};                           // id -> WIDTH a growing panel gave this line
var svgFitShift = {};                           // id -> how far that panel's MIDDLE moved doing it
var svgFitExtraH = {};                          // id -> HEIGHT a growing panel may still give it
var svgFitOver = {};                            // id -> true when even the floor could not fit
var svgFitPanelOf = {};                         // id -> the box its room was measured in, at rest
var svgFitUnder = {};                           // id -> the gap drawn to what is under its run
var svgFitOwed = {};                            // id -> 'measure', or only 'fit' (below)
// A TEXT BOX THE AUTHOR DREW is an unpainted rect (assets/svgAreas.ts): a line set in it is
// measured there, and every search for what is DRAWN round a line skips it - nobody can see it.
var SVG_DRAWN_RECT = 'rect:not([data-noacg-area])';
var SVG_FIT_FLOOR = 0.55;                       // REPORTED as too long below 55% of the drawn size
var SVG_FIT_HARD_FLOOR = 0.3;                   // …but it keeps shrinking to 30% rather than condensing
var SVG_SQUEEZE_FLOOR = 0.7;                    // never narrower than 70% of the glyphs' own width
var SVG_FIT_SMALLEST = 24;                      // px; type shrunk below it is reported (set at the end)
var SVG_LINE_HEIGHT = __SVG_LINE_HEIGHT__;                      // a wrapped line's step, in ems

// EVERY line this design fits, of both kinds. The layers the DESIGNER drew are <text>/<tspan>
// inside the artwork; a PLACED line is an HTML span the design got afterwards - a stand-in for
// text that was exported as outlines, or a field added later - and it lives after </svg>, in
// the same box. One list, so one ladder walks them and one report names them. A CRAWL is on it only
// until its behaviour takes it over (noacgCrawlOf): its run is made to pass the panel's edge, and
// fitted to the panel a long list came out small, or squeezed until it stood still.
function svgFitNodes() {
  var out = [];
  var drawn = document.querySelectorAll('.__PREFIX__-art text[id], .__PREFIX__-art tspan[id]');
  for (var i = 0; i < drawn.length; i++) {
    if (/^f\d+$/.test(drawn[i].id) && !drawn[i].noacgCrawl && typeof drawn[i].getComputedTextLength === 'function') out.push(drawn[i]);
  }
  // data-fit="shrink" is the mode a placed line is born in and the only one that ever had a
  // runtime: a line the author set to run free, or to reflow in CSS, is saying the cap does
  // not apply to it, so the ladder leaves it exactly as it was.
  var placed = document.querySelectorAll('.__PREFIX__-box [data-fit="shrink"]');
  for (var j = 0; j < placed.length; j++) {
    if (/^f\d+$/.test(placed[j].id)) out.push(placed[j]);
  }
  return out;
}

// ── A MEASUREMENT NOBODY COULD TAKE IS NOT AN ANSWER ──────────────────────────
// Every number below is read off the LAID-OUT design, and the design is not always laid out
// when this file first runs. A playout renderer preloads its templates before anything is on
// air; a control page keeps its monitors in a display:none column while the operator is on
// another workspace; and a drawn state (drawnState.ts) is display:none from the first frame
// until the moment its state fires, so a bound layer inside one has no box at load BY DESIGN.
//
// A node in that condition measures 0 for everything. Recording that zero is what made the fit
// depend on WHEN it first ran rather than on the artwork and the value: the room was cached as
// nothing, the "have I measured this line?" test then read false forever, and the ladder skipped
// the line for the life of the graphic - it painted at the drawn size, on one line, across the
// artwork. Nothing could recover it, because every re-measure is a re-measure of a design that
// already has its answer.
//
// So an unmeasurable node records NOTHING and is marked OWED, and nothing fits a line it cannot
// measure. The debt is per LINE rather than per document, because the condition is: a quiz board
// always has a state that is off, so one flag for the whole graphic would be raised for the life
// of it and every update() would pay for a full re-measure that could never settle anything.
//
// Two debts, though. A line no pass has measured is owed a MEASUREMENT. One measured at load, whose
// value then came while it was hidden, is owed only a FIT: its room is the design's and still holds,
// and measuring again on air reads what is showing now. A ticker already crawling came back wrapped
// and shrunk to the panel, and a title above a revealed answer lost its lines to it.
function svgFitLaidOut(el) {
  var box = el.getBoundingClientRect();
  if (box.width > 0 || box.height > 0) return true;
  // An EMPTY value has no box of its own and is perfectly measurable all the same, so the
  // parent answers for it: inside a display:none subtree nothing has a box at all. Without this
  // the two passes below would disagree about the same node - one skipping it and the other
  // measuring its room against a width that was never recorded.
  var parent = el.parentNode;
  var pbox = parent && parent.getBoundingClientRect ? parent.getBoundingClientRect() : null;
  return !!pbox && (pbox.width > 0 || pbox.height > 0);
}

/** Is any owed line NOW measurable? The one statement of it, read by the ladder, by the drawn
 *  states and by the load-time recovery, so the three cannot disagree about what is outstanding.
 *  A line that is owed and still hidden is not due: re-measuring would answer nothing and the
 *  next reveal asks again. */
function svgFitDue(within, measuring) {
  var nodes = svgFitNodes();
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    // Owed either because a pass could not measure it, or because no pass has reached it at
    // all - the second is what a fit running before the load-time measurement would meet.
    var owed = svgFitRoom[el.id] == null || svgFitWidths[el.id] == null
      || (measuring ? svgFitOwed[el.id] === 'measure' : svgFitOwed[el.id]);
    if (!owed || !svgFitLaidOut(el)) continue;
    if (within && within !== el && !(within.contains && within.contains(el))) continue;
    return true;
  }
  return false;
}

/** A line PLACED on the artwork rather than drawn in it - an HTML span, which measures and
 *  paints through different calls than an SVG text node does.
 *
 *  ASKED OF THE ELEMENT KIND, because it is asked of things that are not lines at all. It used
 *  to read "this node has no getComputedTextLength", which is a true test of "not an SVG <text>"
 *  and only means "placed" while the caller already knows it is holding a line. svgUserScale
 *  asks it of PANELS and FOLLOWERS - a rect, a path, a group, none of which have that method -
 *  so every growing panel was read as placed and converted its grant at svgPlacedScale's
 *  fallback of 1 instead of the frame's own scale. Invisible on a 1920x1080 artwork, where the
 *  two are the same number; measured on the millimetre scorebug, whose user units are 3.78 px
 *  each, it grew the plate 3.78 times too far and stood it 1040 px below the frame's bottom
 *  edge (2026-09-10). A placed line is an HTML element; everything drawn is an SVG one,
 *  whatever tag it is.
 *
 *  NOT the namespace string, which says the same thing and would put a literal http URL into the
 *  emitted code. The export bench scans emitted JS for URLs and cannot tell an XML namespace
 *  from a network reference (svgPaintLines below takes the namespace off the node for exactly
 *  this reason), so writing one here refuses every imported graphic at the publish door. */
function svgFitPlaced(el) {
  return !(el instanceof SVGElement);
}

/** Painted px per LAYOUT px for a placed line - what an entrance that scales the whole design
 *  puts between the two. A drawn layer never needs this: getComputedTextLength answers in the
 *  SVG's own user units, which no transform above it can move. */
function svgPlacedScale(el) {
  var slot = el.parentNode;
  var layout = slot && slot.offsetWidth;
  return layout > 0 ? slot.getBoundingClientRect().width / layout : 1;
}

/** The width of whatever text the node holds right now, in the space its room is measured in:
 *  user units for a drawn layer, LAYOUT px for a placed one. Each is compared only against its
 *  own room, and both spaces stand still while an entrance is mid-flight - so a value the design
 *  cannot hold is caught during the animation exactly as it is at rest. */
function svgTextWidth(el) {
  return svgFitPlaced(el)
    ? el.getBoundingClientRect().width / svgPlacedScale(el)
    : el.getComputedTextLength();
}

// THE ROOM A PLACED LINE GETS IS ITS OWN SLOT - the max-width its wrapper declares. Nothing was
// drawn behind it (it sits on empty artwork, or over shapes this template hides), so there is no
// shape to take a margin from, and the slot is the only statement anybody made about how much
// room the line has: measured from the outlined group's own box at import, or dragged on the
// canvas. That is the same sentence as the drawn line's fallback - a layer with no shape behind
// it keeps the width it was DRAWN at - and it is a WIDTH, so a placed line never wraps: the room
// below it belongs to artwork drawn for something else.
function svgFitSlot(el) {
  var slot = el.parentNode;
  if (!slot || !slot.offsetWidth) return 0;
  var cap = parseFloat(getComputedStyle(slot).maxWidth);
  // No cap at all: the wrapper hugs its line, so its own box is the only room on offer.
  return cap > 0 ? cap : slot.offsetWidth;
}

/** SET A LINE'S TYPE SIZE, or clear it with '' - and write its style ATTRIBUTE at once.
 *
 *  Chrome writes the attribute lazily, where it is first read, so on a line's first fit the size
 *  landed after whatever the pass wrote next (a squeeze's textLength, a growth's transform) and
 *  on every later fit before it: the same value fitted twice serialized differently (#1143).
 *  Reading it back is what writes it now. */
function svgSetSize(el, size) {
  el.style.fontSize = size;
  el.getAttribute('style');
}

// ── THE LAST RUNG: NOTHING PAINTS OUTSIDE ITS ROOM (owner ruling, 2026-08-26) ──
// The ladder used to stop at the readability floor and simply REPORT a value it could not fit,
// which left the floored line running straight across whatever the designer drew beside it. So a
// floored block is squeezed into its budget as well: the same glyphs, narrower. It is deliberately
// ugly, it is still reported as too long, and it comes off the moment a shorter value arrives.
//
// Never a default. Filling the room, growing the panel, wrapping and shrinking all happen first;
// this only ever runs on a value no size and no line count could hold.
//
// ── …BUT IT STOPS BEING TYPE FIRST (owner ruling, 2026-09-05) ──
// That rung had no bottom. SVG's textLength compresses to whatever number it is given, so a value
// eight times its room came out as an eight-times-condensed smear - the same glyphs in name only,
// a grey texture nobody can read. The owner met one on an imported quiz board:
//
//   "the text should always be readable, and if it becomes too small, then that's the user's own
//    fault, but the text should never grow on top of each other or get so dense that it's
//    impossible to read, like in this screenshot."
//
// So the squeeze now has a floor of its own: 70% of the glyphs' natural advance, the point past
// which condensed type stops reading as words. Below that the compression simply stops, the value
// stays legible, and the graphic accepts that it is wider than the shape it was drawn in.
//
// The two rulings only ever collide on a value no legible rendering could contain, and the newer
// one wins there BECAUSE the older one's promise cannot be kept honestly: type that has stopped
// being readable is not "inside the panel" in any sense an audience would recognise. Every value
// that could be squeezed legibly is squeezed exactly as before, and both are still reported
// through noacgTextOverflow(), which is what puts the warning in front of the operator.
function svgUnsqueeze(el) {
  if (svgFitPlaced(el)) {
    el.style.transform = '';
    el.style.transformOrigin = '';
    return;
  }
  var kids = el.children.length ? el.children : [el];
  for (var i = 0; i < kids.length; i++) {
    kids[i].removeAttribute('textLength');
    kids[i].removeAttribute('lengthAdjust');
  }
}

function svgSqueeze(el, budget) {
  svgUnsqueeze(el);
  if (!(budget > 0)) return;
  // A PLACED line is HTML and has no textLength, so it takes a horizontal scale pinned to
  // whichever edge its own alignment reads from. Same caveat as a growth follower's transform:
  // a line the TIMELINE animates in its own right is transformed by GSAP too, and the tween
  // wins - so a floored value on a separately-animated placed line loses its squeeze. The
  // artwork's own layers are what the design presets move, so this does not bite by default.
  if (svgFitPlaced(el)) {
    var w = svgTextWidth(el);
    if (!(w > budget + 0.5)) return;
    var align = getComputedStyle(el).textAlign;
    el.style.transformOrigin =
      (align === 'right' ? 'right' : align === 'center' ? 'center' : 'left') + ' center';
    // Never past the legibility floor - see the ruling above the function.
    el.style.transform = 'scaleX(' + Math.max(budget / w, SVG_SQUEEZE_FLOOR).toFixed(4) + ')';
    return;
  }
  // A DRAWN layer takes SVG's own fit-to-width. Per painted line, because a wrapped block's
  // tspans each have their own length and only the ones actually over need squeezing.
  var kids = el.children.length ? el.children : [el];
  for (var j = 0; j < kids.length; j++) {
    var k = kids[j];
    if (!k.getComputedTextLength) continue;
    var natural = k.getComputedTextLength();
    if (!(natural > budget + 0.5)) continue;
    // The budget, or the legibility floor - whichever is WIDER. A line that fits inside its room
    // once condensed is condensed exactly as far as it needs to be; one that would have to go
    // past 70% of its own advance stops there and is left sticking out, legibly, and reported.
    k.setAttribute('textLength', Math.max(budget, natural * SVG_SQUEEZE_FLOOR).toFixed(2));
    k.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  }
}

// Runs as the page parses, with the artwork above it and update() not yet callable. Through
// svgFitValue, never textContent: a block the designer drew as three stacked lines is one value
// with two spaces in it, and taken raw those spaces are the ones that go missing. The LINES they
// drew are kept beside it, because the drawn state has to be reproducible after the first fit has
// repainted the node (svgShowDrawn).
(function () {
  var nodes = svgFitNodes();
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    if (svgFitDrawn[el.id] != null) continue;
    svgFitDrawn[el.id] = svgFitValue(el);
    if (!svgWrappedBlock(el)) continue;
    var lines = [];
    var steps = [];
    var prevY = null;
    for (var k = 0; k < el.children.length; k++) {
      var kid = el.children[k];
      lines.push(kid.textContent);
      // A break the file states (assets/svgImport.ts) belongs to the drawn value, as a typed one does.
      if (svgLineBreaks(kid)) { if (!lines.breaks) lines.breaks = {}; lines.breaks[k] = true; }
      // THE LEADING IS THE DESIGNER'S, and it is written two ways: a baked-in y per line
      // (Illustrator, Inkscape) or a dy step off the one before it. Both are read, because a
      // block repainted at some constant instead is a design nobody drew - a 30px standfirst
      // set on 50px steps tightens to 36 the first time the ladder runs.
      var y = parseFloat(kid.getAttribute('y'));
      var dy = parseFloat(kid.getAttribute('dy'));
      if (isFinite(y) && prevY !== null && y > prevY) steps.push(y - prevY);
      else if (k > 0 && isFinite(dy) && dy > 0) steps.push(dy);
      if (isFinite(y)) prevY = y;
    }
    svgFitLines[el.id] = lines;
    // The FIRST step, not an average: a designer who set one leading set it for every line, and
    // a block whose steps differ is doing something this rule has no reading of. Lines that stay
    // lines share the height they were drawn in, so an uneven list ends where it was drawn to.
    var sum = 0;
    for (var s = 0; s < steps.length; s++) sum += steps[s];
    if (steps.length) svgFitStep[el.id] = lines.breaks ? sum / steps.length : steps[0];
  }
})();

/** THE STEP BETWEEN TWO LINES OF THIS BLOCK, in ems - the leading the designer drew where they
 *  drew one, and the house 1.2 where nothing says. Out-of-range values are not leadings: a
 *  block whose lines overlap, or sit a paragraph apart, is not a wrapping block's step and the
 *  constant is the safer answer. Capitals of a condensed face are set tighter than their size
 *  (a real title at 0.79), so the floor is where their capitals would touch. */
function svgLineHeight(el) {
  var step = svgFitStep[el.id];
  var drawn = svgFitSizes[el.id];
  if (!(step > 0) || !(drawn > 0)) return SVG_LINE_HEIGHT;
  var ems = step / drawn;
  return ems >= 0.6 && ems <= 3 ? ems : SVG_LINE_HEIGHT;
}

/** PUT THE DRAWN VALUE BACK ON A NODE, to measure the design rather than the operator's copy.
 *
 *  A BLOCK is repainted line for line. Writing its drawn value as textContent would leave ONE
 *  long line standing, and that width becomes the floor of the room below - a budget the block
 *  could never overflow, so a question that wrapped correctly at load stopped wrapping the moment
 *  anybody typed into it. The lines are the ones the designer drew, kept since parse, so this is
 *  the same measurement whenever it is taken and in whatever face has finished loading. */
function svgShowDrawn(el, drawn) {
  var lines = svgFitLines[el.id];
  if (!lines) { el.textContent = drawn; return; }
  svgPaintLines(el, lines, parseFloat(getComputedStyle(el).fontSize) || 0, svgLineHeight(el));
}

/** Is what this node is SHOWING no longer the drawn design - a different value, or the same one
 *  in a different shape? A block is repainted by every fit, so its form goes stale even while
 *  its value does not, and a measurement taken off the previous pass's answer is the previous
 *  pass's answer. */
function svgFitStale(el, showing) {
  return showing !== svgFitDrawn[el.id] || svgWrappedBlock(el) || !!svgFitLines[el.id];
}

function measureSvgBudgets() {
  var nodes = svgFitNodes();
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    var live = svgFitValue(el);
    // The DRAWN VALUE is textContent, not geometry, so it is remembered whether or not this
    // layer is on screen - and it has to be, because update() may arrive before the layer's
    // state ever fires and there would then be nothing left to measure the design from.
    if (svgFitDrawn[el.id] == null) svgFitDrawn[el.id] = live;
    var drawn = svgFitDrawn[el.id];
    if (!svgFitLaidOut(el)) { svgFitOwed[el.id] = 'measure'; continue; }   // no box to read (above)
    // Any previous fit has to come off first, or the measurement compounds.
    svgSetSize(el, '');
    svgUnsqueeze(el);
    // Measure the design, put the value back. A BLOCK is restored even when the value matches,
    // because the previous pass repainted its lines - see measureSvgRoom for what that cost.
    var stale = svgFitStale(el, live);
    if (stale) svgShowDrawn(el, drawn);
    // A BLOCK'S DRAWN WIDTH IS ITS WIDEST LINE, not the sum of its lines. getComputedTextLength()
    // adds up every tspan under the node, so a question drawn as three stacked lines reported a
    // width three lines long - and that number is the FLOOR of the room below, so the block could
    // never overflow anything and never wrapped.
    svgFitWidths[el.id] = svgBlockWidth(el);
    svgFitSizes[el.id] = parseFloat(getComputedStyle(el).fontSize) || 0;
    // PUT BACK WHAT WAS THERE, in the shape it was in. Writing textContent leaves one flat line,
    // which the ladder normally repaints straight afterwards - but not on the paths that skip a
    // node (no budget, no drawn size), and a block left flat there is a design nobody drew.
    // Where the value IS the drawn one, the drawn lines are the shape to put back.
    if (stale) { if (live === drawn) svgShowDrawn(el, drawn); else el.textContent = live; }
  }
}

// ── THE ROOM THE DESIGN GIVES A LINE ──────────────────────────────────────────
// The budget is NOT the width of the text the designer typed. A name drawn 402px wide inside a
// 1040px banner has 588px of empty banner beside it, and taking the drawn text as the budget
// spent none of it: the 403rd pixel shrank the type while more than half the panel stood
// empty. So the budget is the ROOM - the shape drawn behind the line, out to a right margin
// mirroring the left one the designer left. A line with no shape behind it keeps the drawn
// width as its budget, which is the honest answer when nothing says otherwise.
//
// The same measurement answers how many LINES the design can hold: the gap from this line down
// to the nearest thing drawn below it (a second text layer, or the panel's own bottom margin).
// A name in a three-line strap measures no room and stays one line, exactly as drawn; a
// question alone on a board measures several and may wrap. Nothing is asked of the designer
// and nothing about the artwork changes - which is the rule this ladder exists to keep.
// It returns the ELEMENT, not a rectangle. A rectangle is enough to bound a line sideways, and
// it is what this used to answer; it is not enough to say where the line sits INSIDE the shape,
// because a plate drawn on an angle has a screen rectangle bigger than the plate. The alignment
// work (svgLocalBox) needs the shape itself so it can ask the question in the shape's own frame.
function svgFitContainer(el) {
  var art = document.querySelector('.__PREFIX__-art');
  if (!art) return null;
  var box = el.getBoundingClientRect();
  // HELD BY ITS EM BOX, NOT ITS LINE BOX. A text's rectangle runs from the font's ascent to its
  // descent - about one and a half ems in Oswald - and a figure drawn big in a snug plate is
  // the normal case for a score: the downloadable scoreboard's 60px "0" sits in a 90px plate
  // with its ink well inside, and its line box poked 2.7px over the top. The line then had NO
  // panel, its room was its own drawn width, and "10" painted at 59% of its size.
  var trim = svgEmTrim(el);
  var top = box.top + trim;
  var bottom = box.bottom - trim;
  var shapes = art.querySelectorAll('rect, path, polygon, ellipse, circle');
  var best = null;
  var bestArea = 0;
  for (var i = 0; i < shapes.length; i++) {
    var r = shapes[i].getBoundingClientRect();
    // Contains the line, and is genuinely bigger than it - a highlight rule under a word is
    // not the panel the word sits in.
    if (r.left > box.left + 1 || r.right < box.right - 1) continue;
    if (r.top > top + 1 || r.bottom < bottom - 1) continue;
    if (r.width * r.height <= box.width * box.height) continue;
    if (!best || r.width * r.height < bestArea) { best = shapes[i]; bestArea = r.width * r.height; }
  }
  return best;
}

/** How far, in screen px, a line's box overhangs its EM box at each of its top and bottom: half
 *  of what the font's ascent plus descent adds to the type size. Zero where it cannot be read. */
function svgEmTrim(el) {
  // The size of the run holding the first character, which is the one the cell is read off: an
  // exporter often sizes the inner tspan and leaves the text at the default.
  var run = el;
  while (run.firstElementChild) run = run.firstElementChild;
  var size = parseFloat(getComputedStyle(run).fontSize) || 0;
  var cell = el.getNumberOfChars && el.getNumberOfChars() > 0 ? el.getExtentOfChar(0).height : 0;
  var ctm = el.getScreenCTM ? el.getScreenCTM() : null;
  var scale = ctm ? Math.sqrt(ctm.a * ctm.a + ctm.b * ctm.b) : 1;
  return Math.max(0, (cell - size) / 2) * (scale || 1);
}

/** A FIGURE: a value of digits and the marks a score or a clock carries, and no letters. */
function svgIsFigure(value) {
  var s = String(value == null ? '' : value);
  return /[0-9]/.test(s) && !/[^0-9\s:.,'+%\u2212\u2013-]/.test(s);
}

/** IS `o` DRAWN OVER (-1) OR UNDER (1) THE LINE `el`, or beside it (0): `at` and `own` are their
 *  boxes in the line's own units. Two lines of type are told apart by their EM boxes (svgEmTrim),
 *  as svgFitCeiling tells them: a tall face's line boxes overlap, so a label drawn close over a
 *  title was on neither side of it and the wrapped title rose over it. */
function svgStackSide(o, at, el, own) {
  var ctm = el.getScreenCTM ? el.getScreenCTM() : null;
  var scale = (ctm && Math.sqrt(ctm.a * ctm.a + ctm.b * ctm.b)) || 1;
  var trims = /^(text|tspan)$/i.test(o.tagName || '') ? (svgEmTrim(o) + svgEmTrim(el)) / scale : 0;
  if (at.top >= own.y + own.height - trims - 1) return 1;
  return at.bottom <= own.y + trims + 1 ? -1 : 0;
}

/** `svgFitContainer`'s search with drawn boxes left out. That function stays word for word for
 *  assets/svgFitUpgrade.ts, so the artwork that carries a drawn box asks this one instead. */
function svgFitHolder(el) {
  var art = document.querySelector('.__PREFIX__-art');
  var box = el.getBoundingClientRect();
  var trim = svgEmTrim(el);
  var shapes = art.querySelectorAll(SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  var best = null;
  var bestArea = 0;
  for (var i = 0; i < shapes.length; i++) {
    var r = shapes[i].getBoundingClientRect();
    if (r.left > box.left + 1 || r.right < box.right - 1) continue;
    if (r.top > box.top + trim + 1 || r.bottom < box.bottom - trim - 1) continue;
    if (r.width * r.height <= box.width * box.height) continue;
    if (!best || r.width * r.height < bestArea) { best = shapes[i]; bestArea = r.width * r.height; }
  }
  return best;
}

/**
 * THE PANEL A LINE IS MEASURED IN - the search every caller asks.
 *
 * A shape that HOLDS the line outright first, then the shape it SITS ON, and a FRAME-SIZED shape
 * last (review of 2026-11-20): an exporter's unfilled artboard rectangle, or a full-bleed
 * backplate, holds every line there is, so asked first it beat the bar a tall name sits on and
 * the name ran off the frame. A line drawn a touch taller than its bar, or a few units left of
 * it, sits on it (owner, 2026-11-20: "we can't be so pedantic that we couldn't give the basic
 * functionality"); before, it found no panel, its room fell to its own drawn width, and the first
 * extra letter shrank it. `svgFitContainer` above is the outright-hold search, word for word as
 * a graphic saved since #2355 carries it (assets/svgFitUpgrade.ts pins it), and this is asked
 * around it.
 */
function svgFitPanel(el) {
  var art = document.querySelector('.__PREFIX__-art');
  if (!art) return null;
  var frameArea = svgFrameArea(art);
  svgFitLoose[el.id] = false;
  // THE BOX THE AUTHOR SET is the answer, before any search: they pointed at it.
  var set = svgSaidBox(el.id);
  if (set) return set;
  // A drawn box belongs to the lines it was set for; to any other line it is not there, so the
  // search runs without it - dropping it after it won would lose the plate it beat.
  var held = art.querySelector('[data-noacg-area]') ? svgFitHolder(el) : svgFitContainer(el);
  if (held) {
    var hr = held.getBoundingClientRect();
    // The smallest outright holder: frame-sized only where nothing smaller holds the line.
    if (!(frameArea > 0 && hr.width * hr.height >= frameArea * __SVG_BACKPLATE_SHARE__)) return held;
  }
  var loose = svgSitsOnOf(el.getBoundingClientRect(), art.querySelectorAll(SVG_DRAWN_RECT + ', path, polygon'), frameArea);
  if (loose) {
    svgFitLoose[el.id] = true;
    return loose;
  }
  return held;
}

/** Lines whose panel was found by the loose test - drawn hanging over their bar's edge. Their
 *  height is not snapped onto the bar's middle unless the author chose an alignment. */
var svgFitLoose = {};

/** THE SHAPE A LINE SITS ON, where nothing holds it outright: one that covers at least half the
 *  line's height and that the line starts inside, within half its own height of the shape's
 *  left edge - the step's `lineSitsIn`, word for word. A shape that merely grazes the line (a
 *  badge touching its descenders) is not where it sits. The one covering most of the line wins,
 *  then the smallest. Never a frame-sized shape, never one no bigger than the line, and never one
 *  whose drawing ends before the line starts (svgEndsBefore). */
function svgSitsOnOf(box, shapes, frameArea) {
  var best = null;
  var bestCover = 0;
  var bestArea = 0;
  for (var j = 0; j < shapes.length; j++) {
    var q = svgPaintBox(shapes[j]);
    if (!(q.width > 0) || !(q.height > 0)) continue;
    var cover = Math.min(box.bottom, q.bottom) - Math.max(box.top, q.top);
    if (cover < box.height / 2) continue;
    var tol = Math.max(1, box.height / 2);
    if (box.left < q.left - tol || box.left >= q.right) continue;
    var area = q.width * q.height;
    if (area <= box.width * box.height) continue;
    if (frameArea > 0 && area >= frameArea * __SVG_BACKPLATE_SHARE__) continue;
    if (svgEndsBefore(shapes[j], box)) continue;
    var c = Math.min(1, cover / box.height);
    if (!best || c > bestCover + 0.01 || (Math.abs(c - bestCover) <= 0.01 && area < bestArea)) {
      best = shapes[j];
      bestCover = c;
      bestArea = area;
    }
  }
  return best;
}

/** DOES A SHAPE'S DRAWING END BEFORE THE LINE STARTS, on the line's own rows (#778)? A bent path's
 *  rectangle spans far more than its stripe: the last stop of a route, named beside a rail that
 *  bends away under it, read as sitting on the rail, was set against the rectangle's right edge,
 *  and a shorter name came loose from its dot. */
function svgEndsBefore(o, box) {
  if (!/^(path|polygon)$/i.test(o.tagName || '') || !o.getScreenCTM) return false;
  var reach = svgOnRows(o.getScreenCTM(), svgOutline(o), box.top, box.bottom);
  return !!reach && box.left >= reach.right + svgHalfStroke(o);
}

/** How far a shape's stroke reaches past its outline, in screen px. */
function svgHalfStroke(o) {
  var cs = getComputedStyle(o);
  var sw = cs.stroke && cs.stroke !== 'none' ? parseFloat(cs.strokeWidth) || 0 : 0;
  var ctm = o.getScreenCTM ? o.getScreenCTM() : null;
  return (sw * (ctm ? Math.sqrt(ctm.a * ctm.a + ctm.b * ctm.b) : 1)) / 2;
}

/** A drawn thing's PAINTED rectangle in screen px. A stroked line or a hairline path has no
 *  geometry across its stroke, so its stroke is added on that axis: a bar drawn as one thick
 *  `<line>` is a bar, not nothing. */
function svgPaintBox(o) {
  var r = o.getBoundingClientRect();
  var out = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  if (r.width < 1 || r.height < 1) {
    var half = svgHalfStroke(o);
    if (r.height < 1) { out.top -= half; out.bottom += half; }
    if (r.width < 1) { out.left -= half; out.right += half; }
  }
  out.width = out.right - out.left;
  out.height = out.bottom - out.top;
  return out;
}

/** The artwork's root `<svg>`, whichever element carries the art class. */
function svgArtRoot(art) {
  return art && art.tagName && art.tagName.toLowerCase() === 'svg' ? art : (art ? art.querySelector('svg') : null);
}

function svgFrameArea(art) {
  var root = svgArtRoot(art);
  var r = root ? root.getBoundingClientRect() : null;
  return r ? r.width * r.height : 0;
}

/** WHERE ANYTHING DRAWN CAN STILL BE SEEN, around one line, in screen px: the artwork's own
 *  viewport, cut by every nested `<svg>` viewport and every clip between the line and the root.
 *  Text painted past it is cut off with nothing reporting it, so no room ever reaches past it. */
function svgFrameOf(el) {
  var art = document.querySelector('.__PREFIX__-art');
  var root = svgArtRoot(art);
  var f = root ? root.getBoundingClientRect() : el.getBoundingClientRect();
  var out = { left: f.left, right: f.right, top: f.top, bottom: f.bottom };
  // From the line ITSELF up: a clip set on the text is as much a frame as one on its group.
  for (var a = el; a && a !== root && a.nodeType === 1; a = a.parentNode) {
    if (a.tagName.toLowerCase() === 'svg') {
      var vp = svgViewportRect(a);
      if (vp) svgCut(out, vp);
    }
    var clip = svgClipRect(a);
    if (clip) svgCut(out, clip);
  }
  out.width = Math.max(0, out.right - out.left);
  out.height = Math.max(0, out.bottom - out.top);
  return out;
}

/** A nested `<svg>`'s VIEWPORT in screen px, where it clips (its default). Its own bounding box
 *  is the box of what it draws, which is not where it stops showing it. */
function svgViewportRect(a) {
  try {
    var ov = getComputedStyle(a).overflow;
    if (ov === 'visible' || ov === 'auto') return null;
    var m = a.parentNode && a.parentNode.getScreenCTM ? a.parentNode.getScreenCTM() : null;
    if (!m) return null;
    return svgMapRect(m, a.x.baseVal.value, a.y.baseVal.value, a.width.baseVal.value, a.height.baseVal.value, null);
  } catch (err) {
    void err; // an engine that cannot measure a node throws; the answer is then "no bound"
    return null;
  }
}

/** A user-space rectangle mapped through a matrix to screen px, as the extent of its corners,
 *  grown into `into` where one is given. */
function svgMapRect(m, x, y, w, h, into) {
  var out = into;
  var xs = [x, x + w];
  var ys = [y, y + h];
  for (var i = 0; i < 2; i++) {
    for (var j = 0; j < 2; j++) {
      var px = m.a * xs[i] + m.c * ys[j] + m.e;
      var py = m.b * xs[i] + m.d * ys[j] + m.f;
      if (!out) out = { left: px, right: px, top: py, bottom: py };
      else {
        if (px < out.left) out.left = px;
        if (px > out.right) out.right = px;
        if (py < out.top) out.top = py;
        if (py > out.bottom) out.bottom = py;
      }
    }
  }
  return out;
}

function svgCut(out, r) {
  if (r.left > out.left) out.left = r.left;
  if (r.right < out.right) out.right = r.right;
  if (r.top > out.top) out.top = r.top;
  if (r.bottom < out.bottom) out.bottom = r.bottom;
}

/** An element's clip, as a screen rectangle: the extent of the shapes in the `<clipPath>` it
 *  names, mapped through its own matrix. Null where it has none or it cannot be read. */
function svgClipRect(a) {
  try {
    var m = /url\(\s*["']?#([^"')\s]+)["']?\s*\)/.exec(getComputedStyle(a).clipPath || a.getAttribute('clip-path') || '');
    var cp = m ? document.getElementById(m[1]) : null;
    if (!cp || cp.tagName.toLowerCase() !== 'clippath') return null;
    if ((cp.getAttribute('clipPathUnits') || 'userSpaceOnUse') !== 'userSpaceOnUse') return null;
    var ctm = a.getScreenCTM();
    if (!ctm) return null;
    var out = null;
    for (var i = 0; i < cp.children.length; i++) {
      var c = cp.children[i];
      if (!c.getBBox) continue;
      var bb = c.getBBox();
      var own = c.transform && c.transform.baseVal && c.transform.baseVal.consolidate ? c.transform.baseVal.consolidate() : null;
      out = svgMapRect(own ? ctm.multiply(own.matrix) : ctm, bb.x, bb.y, bb.width, bb.height, out);
    }
    return out;
  } catch (err) {
    void err; // an engine that cannot measure a node throws; the answer is then "no bound"
    return null;
  }
}

/** EVERYTHING DRAWN, as one rectangle cut to the frame: the shapes and the visible text. The
 *  room a line with nothing under it may WRAP into - drawn room only, so a lone caption keeps to
 *  one line rather than running down an empty frame. */
function svgDrawnExtent(el, frame) {
  var art = document.querySelector('.__PREFIX__-art');
  var b = el.getBoundingClientRect();
  var ext = { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
  var all = art ? art.querySelectorAll(SVG_DRAWN_RECT + ', path, polygon, ellipse, circle, image, use, line, polyline, text') : [];
  for (var i = 0; i < all.length; i++) {
    var r = svgPaintBox(all[i]);
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (frame && frame.width * frame.height > 0 && r.width * r.height >= frame.width * frame.height * __SVG_BACKPLATE_SHARE__) continue;
    if (r.left < ext.left) ext.left = r.left;
    if (r.right > ext.right) ext.right = r.right;
    if (r.top < ext.top) ext.top = r.top;
    if (r.bottom > ext.bottom) ext.bottom = r.bottom;
  }
  if (frame) svgCut(ext, frame);
  ext.width = Math.max(0, ext.right - ext.left);
  ext.height = Math.max(0, ext.bottom - ext.top);
  return ext;
}

/** The anchor a line grows from, as the text says it: start, middle or end. */
function svgAnchorWord(node) {
  var a = node.getAttribute && node.getAttribute('text-anchor');
  if (a !== 'middle' && a !== 'end' && a !== 'start') a = getComputedStyle(node).textAnchor || 'start';
  return a;
}

/** The bound line a drawn thing belongs to, or null. */
function svgFitNodeOf(o, nodes) {
  for (var i = 0; i < nodes.length; i++) if (nodes[i] === o || nodes[i].contains(o) || o.contains(nodes[i])) return nodes[i];
  return null;
}

/** WHERE A LINE WITH NO PANEL MUST STOP on one side (dir 1 right, -1 left): the nearest thing
 *  drawn on its rows inside `ext`, else the edge of `ext`. A bound LINE that grows towards this
 *  one (an end-anchored or centred one on the right, a start-anchored or centred one on the left)
 *  shares the gap: each may come half way, so two long values never meet. */
function svgUnboxedBound(el, box, ext, dir, nodes) {
  var bound = svgFitNeighbour(el, ext, dir);
  return svgSharedBound(el, bound.edge, bound.near, ext, dir, dir > 0 ? box.right : box.left, nodes, false);
}

/** The bound a line with no panel stops at on one side, from the nearest thing `near` at `edge`
 *  inside `ext`: penned short of `ext`'s own edge, and half way from `from` (the line's own edge
 *  on that side) where `near` is part of a bound line growing towards it. `sameWay` asks that line
 *  to run the same way first, which only a turned line has to (svgTurnedBound). */
function svgSharedBound(el, edge, near, ext, dir, from, nodes, sameWay) {
  var penned = dir > 0 ? edge < ext.right - 0.5 : edge > ext.left + 0.5;
  var other = near ? svgFitNodeOf(near, nodes) : null;
  if (other && other !== el) {
    var mine = sameWay ? svgTurnedDir(el) : null;
    var theirs = sameWay ? svgTurnedDir(other) : null;
    var same = !sameWay || (mine && theirs && mine.x * theirs.x + mine.y * theirs.y > 0.99);
    var w = svgAnchorWord(other);
    var towards = dir > 0 ? (w === 'end' || w === 'middle') : (w === 'start' || w === 'middle');
    if (same && towards) edge = (from + edge) / 2;
  }
  return { edge: edge, penned: penned };
}

/** THE PICTURE OR SHAPE UNDER A LINE NO PANEL HOLDS: a bar drawn as an `<image>`, a `<use>`, a
 *  stroked `<line>`, an ellipse - the same sitting-on test as a panel. */
function svgUnderOf(el, box) {
  var art = document.querySelector('.__PREFIX__-art');
  if (!art) return null;
  var o = svgSitsOnOf(box, art.querySelectorAll('image, use, line, polyline, ellipse, circle, ' + SVG_DRAWN_RECT + ', path, polygon'), svgFrameArea(art));
  return o ? svgPaintBox(o) : null;
}


/** THE PANEL, IN THE LINE'S OWN COORDINATE SYSTEM.
 *
 *  Screen rectangles are the wrong instrument for alignment. A plate turned three degrees has a
 *  screen rectangle wider and taller than the plate, so "the middle of the box" read off that
 *  rectangle is not the middle of the plate - and a board drawn on an angle is the normal case in
 *  hand-made artwork, not an edge one (owner, 2026-09-02: "my design here is wonky on purpose to
 *  see how we manage it when we import it").
 *
 *  So the panel's own corners are mapped THROUGH the line's coordinate system: panel local ->
 *  screen -> line local. Text and plate almost always carry the same rotation, because the
 *  designer turned them together, and then the mapped quad is axis-aligned in the line's frame
 *  and this is exact. Where they differ the axis-aligned extent of the quad is used, which is the
 *  same approximation the rest of the ladder makes and is never worse than the screen rectangle.
 *
 *  Returns null rather than guessing when either matrix is unavailable - an entrance mid-flight,
 *  a detached node - and every caller falls back to what it did before. */
function svgLocalBox(panelEl, textEl) {
  if (!panelEl || !panelEl.getBBox || !panelEl.getScreenCTM || !textEl.getScreenCTM) return null;
  var to = textEl.getScreenCTM();
  var from = panelEl.getScreenCTM();
  if (!to || !from) return null;
  var m = to.inverse().multiply(from);
  var bb = panelEl.getBBox();
  var xs = [];
  var ys = [];
  var corners = [[bb.x, bb.y], [bb.x + bb.width, bb.y], [bb.x + bb.width, bb.y + bb.height], [bb.x, bb.y + bb.height]];
  for (var i = 0; i < corners.length; i++) {
    xs.push(m.a * corners[i][0] + m.c * corners[i][1] + m.e);
    ys.push(m.b * corners[i][0] + m.d * corners[i][1] + m.f);
  }
  var left = Math.min.apply(null, xs);
  var right = Math.max.apply(null, xs);
  var top = Math.min.apply(null, ys);
  var bottom = Math.max.apply(null, ys);
  return { left: left, right: right, top: top, bottom: bottom, cx: (left + right) / 2, cy: (top + bottom) / 2 };
}

/** HOW THE DESIGNER ALIGNED THIS LINE IN ITS BOX, read off where they put it.
 *
 *  Nothing is asked and nothing new is stored: the file already says it. On each axis the two
 *  drawn insets are compared, and the line is CENTRED when the block's centre sits within
 *  SVG_ALIGN_TOL of the box's centre - otherwise it is aligned to whichever side it was drawn
 *  nearer. A designer who centred a question centred it; one who set answers against the left of
 *  their plates meant left.
 *
 *  The tolerance is a fraction of the BOX, not a constant, because "near enough to be centred"
 *  scales with the thing it is centred in - and it has to absorb the hand-placed wobble in a
 *  home-made file, where nothing is ever exactly on the middle.
 *
 *  AN EXPLICIT text-anchor IS THE EXPORTER STATING THE ANCHOR, WHICH IS INFORMATION - never a
 *  request to be left out. It used to skip the whole SIDEWAYS half of this - the anchor, the
 *  room measured from the box, and the growth from the middle that hangs off that room - because
 *  all three were gated on having DERIVED the alignment. The vertical half ran either way. Eight
 *  of the 43 corpus files state one, including every centre-aligned Figma export, which is how a
 *  title card and most scoreboards are built: an end-anchored team name in a 680-unit plate
 *  measured 123 units of room - the width of the word already standing there - and shrank at the
 *  first longer name.
 *
 *  So the anchor is believed, and WHERE THE LINE WAS DRAWN is still measured, because they are
 *  two facts and a file can state one while drawing the other. Where they agree the line is
 *  treated exactly as a derived one. Where they disagree - a centre-anchored line composed away
 *  from its box's middle, which is what negative space looks like in a file - the anchor stays
 *  WHERE IT WAS DRAWN and the room is measured about it, because moving it would invent a
 *  centring the designer did not draw, and this module never moves artwork.
 *
 *  Both answers matter to a different half of the fit. Horizontally the anchor decides which way
 *  a longer value fills and where wrapped lines start. Vertically it decides whether the room
 *  below the line is the whole of the room (a line drawn against the top of its box) or only half
 *  of it (a line drawn in the middle, with as much space above it as below). */
var SVG_ALIGN_TOL = __SVG_ALIGN_TOL__;

/** WHAT THE AUTHOR SAID about how a line sits in its box (NOACG_LAYOUT.lines, written by the
 *  Fields step's nine-dot grid), or null - which is every line of every design from before the
 *  grid existed, and every row nobody touched. Read at fit time rather than at load, because the
 *  table is emitted after this runtime in the file. */
function svgSaidAlign(id) {
  var said = typeof NOACG_LAYOUT === 'object' && NOACG_LAYOUT ? NOACG_LAYOUT.lines : null;
  if (!said) return null;
  for (var i = 0; i < said.length; i++) if (said[i].el === id) return said[i];
  return null;
}

/** The box the author set for this line (NOACG_LAYOUT.lines `box`, the Fields step's "Set text
 *  box"), or null: a drawn shape or a drawn area, found by the token the build stamped on it. */
function svgSaidBox(id) {
  var said = svgSaidAlign(id);
  if (!said || !said.box) return null;
  return document.querySelector('.__PREFIX__-art [data-noacg-el~="' + said.box + '"]');
}

/** HOW TALL THE TYPE STANDS ON THE CANVAS, in px: the size as set, times the scale the artwork is
 *  drawn at. Read against the artwork's own root, so an entrance that scales the whole graphic
 *  changes nothing. A placed line is set in canvas px already. */
function svgPaintedPx(el, size) {
  var root = svgArtRoot(document.querySelector('.__PREFIX__-art'));
  var on = !svgFitPlaced(el) && el.getScreenCTM ? el.getScreenCTM() : null;
  var from = on && root && root.getScreenCTM ? root.getScreenCTM() : null;
  var box = root && root.viewBox && root.viewBox.baseVal;
  if (!from || !box || !(box.width > 0) || !(root.clientWidth > 0)) return size;
  // Down the letters, not along them: type squeezed flat is small however wide it is.
  var scale = Math.sqrt((on.c * on.c + on.d * on.d) / (from.c * from.c + from.d * from.d));
  return size * scale * (root.clientWidth / box.width);
}

/** The run a line gets when a margin of m is kept on both sides of its box: twice the shorter
 *  reach for a line that fills BOTH ways, the reach to the far margin for one that fills one
 *  way. Asked twice below, with two different margins. */
function svgReach(h, anchor, box, m) {
  if (h === 'middle') return 2 * Math.min(anchor - (box.left + m), (box.right - m) - anchor);
  return h === 'end' ? anchor - (box.left + m) : (box.right - m) - anchor;
}

/** The width one digit more takes on a drawn figure, in the line's own units: as wide as the drawn
 *  ones, and no narrower than an ordinary digit, since a drawn "1" may be a thin one. */
function svgDigitWidth(el) {
  return Math.max(svgFitWidths[el.id] / svgFitDrawn[el.id].trim().length, (svgFitSizes[el.id] || 0) * 0.6);
}

/** A FIGURE GROWS AWAY FROM WHAT STANDS BESIDE IT (#778). Which way a line with no stated anchor
 *  grows is read off the half of its box it stands in, and two scores drawn close together in the
 *  middle of a board stand in the halves that face each other: each had its own one digit of room,
 *  and "12" painted at half size with the board empty on its other side. So a figure with less than
 *  half a digit's room on the side it was read to grow to, and more on the other, is TURNED to grow
 *  the other way. `read` is where it was drawn; the answer is null, or the anchor to use and the
 *  margin it keeps off its box there: half its type, and only its own bearings where the two figures
 *  face each other, since their plate was drawn for the pair. */
function svgFigureTurn(el, panelEl, read) {
  if (read === 'middle' || !svgIsFigure(svgFitDrawn[el.id]) || svgTurned(el)) return null;
  var box = el.getBoundingClientRect();
  var panel = panelEl.getBoundingClientRect();
  var px = svgFrameScale(el);
  var gap = (svgFitSizes[el.id] || 0) * 0.5 * px;
  var digit = svgDigitWidth(el) * px;
  var dir = read === 'end' ? -1 : 1;
  var ahead = svgFitNeighbour(el, panel, dir);
  if (dir < 0 ? ahead.edge <= panel.left + 0.5 : ahead.edge >= panel.right - 0.5) return null;
  // Two figures in the two halves grow towards each other, and share what is between them.
  var other = ahead.near && svgIsFigure(ahead.near.textContent) ? ahead.near.getBoundingClientRect() : null;
  var facing = !!other && (other.left + other.right - panel.left - panel.right) * dir > 0;
  var free = (dir < 0 ? box.left - ahead.edge : ahead.edge - box.right) / (facing ? 2 : 1) - gap;
  var margin = facing ? 0 : gap;
  var back = svgFitNeighbour(el, panel, -dir);
  var penned = dir < 0 ? back.edge < panel.right - 0.5 : back.edge > panel.left + 0.5;
  var behind = (dir < 0 ? back.edge - box.right : box.left - back.edge) - (penned ? gap : margin);
  if (free >= digit / 2 || behind < free + digit / 4) return null;
  return { h: read === 'end' ? 'start' : 'end', margin: margin / px };
}

/** THE BAND OF ITS BOX A LINE OWNS, top to bottom, in the line's own frame: the box trimmed to
 *  the nearest PLATE drawn inside it above the line and the nearest one below it.
 *
 *  A quiz draws its question inside the board and its answer rows inside the same board, under
 *  it. Read against the whole board the question is composed against the TOP, and the rows under
 *  it keep their whole drawn gap (svgFitCeiling), so it had no room of its own: a question twice
 *  the drawn length went straight to one line at the 55% floor on both docs example quizzes, with
 *  the band above the rows standing empty around it (row B's walk, 2026-09-21). The question was
 *  composed in the space ABOVE the rows, and that space is its box - so the vertical half of the
 *  alignment is read there, and the D3 room (centred: symmetric with half a line kept from each
 *  edge; bottom: upward) is measured there too.
 *
 *  ONLY A SHAPE TRIMS IT, never a text. Text under text is a STACK and the gap between them is
 *  the composition's leading - a name over its role keeps that gap whole and buys a second line
 *  by growing the panel (owner walk, 2026-08-29), exactly as before. A plate under a line is
 *  furniture, and the line was composed in the room above it. The one case this reads wrong is a
 *  caption drawn as live text under a question ("Question 3 of 10"): the question keeps zero room
 *  there, as it always did, and the Fields step's nine-dot grid is the override.
 *
 *  Trimming from ABOVE as well is what keeps a line that grows upward off whatever is drawn over
 *  it - the board's own accent rule on both docs examples - which the whole-box reading never
 *  looked at. With no plate above or below, the band IS the box and nothing changes. */
function svgOwnBand(el, panelEl, box, own, centred) {
  var band = { top: box.top, bottom: box.bottom, cy: box.cy, trimmed: false };
  var art = document.querySelector('.__PREFIX__-art');
  if (!art || !panelEl) return band;
  var panel = panelEl.getBoundingClientRect();
  var others = art.querySelectorAll('text, tspan, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  var above = null;
  var below = null;
  // The same, under the line's own drawn run only: what svgFitCeiling counts as below a line.
  var aboveOwn = null;
  var belowOwn = null;
  for (var i = 0; i < others.length; i++) {
    var o = others[i];
    if (o === el || o === panelEl || o.contains(el) || el.contains(o)) continue;
    var r = o.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.width * r.height >= panel.width * panel.height) continue;   // that IS the panel
    if (!svgInsidePanel(r, panel)) continue;                          // drawn outside this box
    var at = svgLocalBox(o, el);
    if (!at) continue;
    // OVER OR UNDER THE ROOM IT FILLS SIDEWAYS: a centred line may fill its whole box, so a
    // short question drawn over a gap between two columns of plates still has plates under it.
    var from = centred ? box.left : own.x;
    var to = centred ? box.right : own.x + own.width;
    if (at.right < from + 1 || at.left > to - 1) continue;
    var text = /^(text|tspan)$/i.test(o.tagName || '');
    var mine = !(at.right < own.x + 1 || at.left > own.x + own.width - 1);
    if (at.top >= own.y + own.height - 1) {
      if (!below || at.top < below.edge) below = { edge: at.top, text: text };
    } else if (at.bottom <= own.y + 1) {
      if (!above || at.bottom > above.edge) above = { edge: at.bottom, text: text };
    }
    if (!mine) continue;
    var side = svgStackSide(o, at, el, own);
    if (side > 0 && (!belowOwn || at.top < belowOwn.edge)) belowOwn = { edge: at.top, text: text };
    if (side < 0 && (!aboveOwn || at.bottom > aboveOwn.edge)) aboveOwn = { edge: at.bottom, text: text };
  }
  if (below && !below.text && below.edge < band.bottom) { band.bottom = below.edge; band.trimmed = true; }
  if (above && !above.text && above.edge > band.top) band.top = above.edge;
  // A TEXT nearest over or under the line's own run, inside this band, is another line of its
  // stack: it trims nothing, but the block may not grow into it (measureSvgRoom, #3641). A label
  // off to one side of the drawn line is not; once the room is known, whatever stands over or
  // under the run the block fills trims its room instead (svgRunBand, #3652).
  band.textAbove = !!(aboveOwn && aboveOwn.text && aboveOwn.edge >= band.top - 1);
  band.textBelow = !!(belowOwn && belowOwn.text && belowOwn.edge <= band.bottom + 1);
  band.cy = (band.top + band.bottom) / 2;
  return band;
}

/** DOES ANOTHER LINE IN THE SAME BOX START WHERE THIS ONE DOES. Illustrator states no
 *  text-anchor, so a line that happens to end near its box's middle looks centred. Centring a
 *  column gives every line its own left edge; two lines of different widths that start on one
 *  edge were set from the left. "One edge" is about a fiftieth of the smaller line's type, and the
 *  middles have to differ by ten times that, so two lines of nearly one width say nothing either
 *  way. The edge is where a letter is set, since an "A" can be drawn a unit outside it.
 *  A yes in the real typeface is kept: it is the drawing's answer, and a readout beside the line
 *  is rewritten on air.
 *  Mirrored by the mapping step (startsWithAnother, wizard/import/stageMeasure.ts). */
var svgFitShared = {};
function svgStartsWithAnother(el, panelEl, own) {
  if (svgFitShared[el.id]) return true;
  var art = document.querySelector('.__PREFIX__-art');
  if (!art || !panelEl || !el.getNumberOfChars || !el.getNumberOfChars() || getComputedStyle(el).textAnchor !== 'start') return false;
  var edge = svgTextEdge(el, el);
  var texts = art.querySelectorAll('text, tspan[id]');
  for (var i = 0; i < texts.length; i++) {
    var o = texts[i];
    if (o === el || o.contains(el) || el.contains(o)) continue;
    if (!o.getNumberOfChars() || getComputedStyle(o).textAnchor !== 'start') continue;
    var at = svgLocalBox(o, el);
    if (!at || !(at.right > at.left)) continue;
    var near = Math.min(own.height, at.bottom - at.top) * 0.015;
    if (Math.abs(svgTextEdge(o, el) - edge) <= near && Math.abs(at.cx - own.x - own.width / 2) >= near * 10
      && svgFitPanel(o) === panelEl) {
      svgFitShared[el.id] = !document.fonts || document.fonts.status === 'loaded';
      return true;
    }
  }
  return false;
}

/** The left end of a line's letters as they are set, in another line's units: the first letter's
 *  start, or the last one's end where the letters run right to left. */
function svgTextEdge(o, el) {
  var m = el.getScreenCTM().inverse().multiply(o.getScreenCTM());
  var last = o.getEndPositionOfChar(o.getNumberOfChars() - 1).matrixTransform(m).x;
  return Math.min(o.getStartPositionOfChar(0).matrixTransform(m).x, last);
}

function svgAlignOf(el, panelEl) {
  if (svgFitAlign[el.id]) return svgFitAlign[el.id];
  var align = { h: 'start', v: 'top', derived: false };
  var box = svgLocalBox(panelEl, el);
  var own = el.getBBox ? el.getBBox() : null;
  if (box && own && own.width > 0 && own.height > 0) {
    // WHERE THEY DREW IT, measured whatever the file says - it is the artwork's own answer, and
    // the only one available for the thirty-five corpus files in forty-three that state nothing.
    var cx = own.x + own.width / 2;
    // A figure standing wholly beside the middle of its box was put beside it, one of a pair or of
    // a row of columns: snapped, two scores land on each other (#778).
    var beside = svgIsFigure(svgFitDrawn[el.id]) && (own.x > box.cx || own.x + own.width < box.cx);
    var placed = !beside && Math.abs(cx - box.cx) <= (box.right - box.left) * SVG_ALIGN_TOL
      ? 'middle'
      : (cx < box.cx ? 'start' : 'end');
    // Asked of every line, near the middle or not, while what stands beside it is still as drawn.
    var shared = svgStartsWithAnother(el, panelEl, own) && placed === 'middle';
    // The VERTICAL half is read in the band the line owns (svgOwnBand), and measureSvgRoom
    // measures the room in that same band; sideways the whole box is still the answer.
    var band = svgOwnBand(el, panelEl, box, own, placed === 'middle' && !shared);
    align.band = band;
    var stated = el.getAttribute('text-anchor');
    if (stated !== 'middle' && stated !== 'end' && stated !== 'start') stated = null;
    // What the FILE says: its stated anchor, else where the line was drawn - or, for a figure
    // with no room there, the side that has some (svgFigureTurn), unless the author said where it
    // was drawn.
    var said = svgSaidAlign(el.id);
    var saidH = said ? said.h : null;
    var drawnTo = stated || (shared ? 'start' : placed);
    var turn = stated || saidH === drawnTo ? null : svgFigureTurn(el, panelEl, drawnTo);
    var read = turn ? turn.h : drawnTo;
    align.away = !!turn;
    var cy = own.y + own.height / 2;
    var placedV = Math.abs(cy - band.cy) <= (band.bottom - band.top) * SVG_ALIGN_TOL
      ? 'middle'
      : (cy < band.cy ? 'top' : 'bottom');
    // WHAT THE AUTHOR SAID WINS OVER BOTH, where they said anything (NOACG_LAYOUT.lines). It is
    // an input to the one road below rather than a road of its own: the drawing is still
    // measured, because a declared answer is worked out FROM it - the margin a declared anchor
    // keeps is the gap the designer left, and the nudge the checkbox hands back is the distance
    // from where they drew the line to its anchor.
    var keepNudge = !!(said && said.nudge);
    align.h = saidH || read;
    align.v = (said && said.v) || placedV;
    // True only for an anchor read off the DRAWING - false for one the file states and one the
    // author declared - which is what tells a measurement apart from a statement when somebody
    // is reading the sweep's table (scripts/svg-import-sweep.mjs).
    align.derived = !stated && !saidH;
    // Kept where it was drawn on both axes, and set from the top though it was not drawn there:
    // what is above it is no margin.
    align.kept = keepNudge;
    align.hung = keepNudge && align.v === 'top' && placedV !== 'top';
    // Set from the left but standing near the middle: the gap on its left is where the column
    // starts, not a margin, so a longer value fills the box to half its type (measureSvgRoom).
    align.open = shared && !stated && align.h === 'start';
    // A declared anchor that DIFFERS from what the file says goes to the box's own landmark. One
    // that restates the file changes nothing, to the unit, because it takes the file's own road.
    var landmark = !!(saidH && saidH !== read);
    // Half the drawn type: the typographic margin this module keeps sideways where the
    // composition has no margin to read.
    var halfType = (svgFitSizes[el.id] || own.height || 0) * 0.5;
    // The margin the designer left on the tighter side. Negative for a line drawn past its box.
    var pad = Math.min(own.x - box.left, box.right - (own.x + own.width));
    // WHERE THE ANCHOR GOES, measured HERE because here is the one place the DRAWN value is
    // standing on the node (measureSvgRoom restores it before measuring). Asked later, with an
    // operator's value in place, "the middle of the text" would be the middle of whatever was
    // last typed.
    //
    // Centring SNAPS to the box's real centre (owner, 2026-09-02: "that just usually looks
    // better"), so a short value and a long one both sit where a designer would have put them.
    // What the file recorded is not thrown away: the nudge is the distance from that anchor to
    // where the text was actually drawn - the number a deliberately off-centre composition needs
    // back - and it is measured whether or not anything reads it yet.
    if (landmark) {
      // A DECLARED ANCHOR IS THE BOX'S OWN LANDMARK: its middle, or its inside edge less a
      // margin. The margin is the gap the designer left where the line was set against a side,
      // and half the drawn type where it was centred, because a centred line's gaps are half the
      // centring and not a margin - the same substitution the derived road makes below, and the
      // mapping step's overlay draws.
      var side = placed === 'middle' ? halfType : Math.max(0, pad);
      align.anchor = align.h === 'middle' ? box.cx : (align.h === 'end' ? box.right - side : box.left + side);
    } else if (align.h !== 'start') {
      // THE SNAP IS FOR A LINE THE DESIGNER PUT ON THE LANDMARK, and for no other. A derived
      // 'middle' is within SVG_ALIGN_TOL of the box's centre by construction, so the snap is
      // always a small correction. A STATED 'middle' carries no such promise: the exporter is
      // describing how the line's own words grow, and the designer may have composed that line
      // anywhere in the box. Where the statement and the drawing agree, snap; where they do not,
      // the anchor is where they drew it.
      //
      // AN 'end' LINE NEVER SNAPS, stated or derived. Its landmark would be the box's own right
      // edge, and moving text onto it would spend the margin the designer left rather than keep
      // it - the opposite of what the centring snap does.
      //
      // A line that fills rightwards has no anchor to write unless the author sent it somewhere
      // else (above): its x is the file's own, side bearing and all.
      align.anchor = align.h === 'end'
        ? own.x + own.width
        : (align.h === placed ? box.cx : cx);
    } else if (align.away) {
      // Turned round to fill rightwards, from where it was drawn (svgKeepFrame may move it).
      align.anchor = own.x;
    }
    if (align.anchor != null) {
      align.nudge = own.x + (align.h === 'middle' ? own.width / 2 : (align.h === 'end' ? own.width : 0)) - align.anchor;
      // KEEPING THE NUDGE puts the anchor where the block was drawn. It rides the anchor rather
      // than the value, which is what makes it survive wrapping, shrinking and growth: the room
      // below is spent from the nudged anchor, so a longer value still stops at the nearer
      // margin.
      if (keepNudge) align.anchor += align.nudge;
      // AND THE ROOM, from the box rather than from where the text happens to be standing.
      // Moving the anchor moves the text, so a budget measured off the text's own left edge
      // would answer differently on the second pass than the first - and an iterated answer
      // settles differently in the editor, in an export and under SPX, which is the one thing
      // this module refuses to do. Measured from the box, at rest, once: the margin the designer
      // left on the tighter side, kept on both.
      // SPENT FROM THE ANCHOR, which is what makes it an answer for a line drawn anywhere in its
      // box rather than only for one sitting on the box's own landmark. A middle-anchored line
      // fills both ways, so it may reach the nearer margin twice over; an end-anchored one fills
      // leftwards until it meets the other margin. For a line whose anchor IS the landmark this
      // is arithmetically the old mirror, to the unit - it just no longer needs that to be true.
      if (pad > 0) align.width = svgReach(align.h, align.anchor, box, pad);
      // A CENTRED LINE HAS NO SIDE MARGINS TO READ.
      //
      // Row P measured this on 2026-09-04 and put it to the owner rather than choosing
      // (docs/acceptance/owner-queue/2026-09-04-a-stated-anchor-is-not-an-opt-out.md, call 2):
      // "a centred line never FILLS - the first longer value goes straight to wrapping, and if it
      // cannot wrap, to shrinking", named as the likeliest thing still behind *"when I add a
      // longer text it gets smaller"*. He answered it the day before, walking his vote board:
      // *"it shrank it down, and it doesn't fill the whole shape. It could."*
      //
      // Everything above reads the gap the designer left beside the words as MARGIN. That is a
      // true reading for a line composed against one side of its box. It is empty for a line the
      // designer CENTRED: both gaps are then exactly half the leftover by construction, so the
      // mirror hands the line back its own drawn width and the box around it is invisible to the
      // ladder. His VOTE NOW badge - 260 units of pill, 142 units of word - measured 143 units of
      // room, so one extra word cost it a quarter of its size and anything longer floored at 55%
      // and was squeezed into the same 143 units, which reads on air as the badge having gone.
      //
      // This is the sideways half of the argument settled downwards on 2026-09-02 (the room a
      // centred block has vertically). Same rule, same shape: the margin kept is TYPOGRAPHIC
      // rather than read off the composition - half the drawn type, which is the same side
      // bearing measureSvgRoom already keeps between a line and a neighbour drawn beside it - and
      // it is symmetric about the anchor, because that is the point a longer value grows from.
      //
      // IT MAY ONLY EVER ADD ROOM, exactly as the vertical rule may: a composition the mirror
      // already served keeps precisely what it had, so no graphic gets tighter because of this.
      // A line DRAWN centred and sent to an edge keeps the same typographic margin, because its
      // drawn gaps are still not margins.
      //
      // A FIGURE KEEPS NO MARGIN BUT ITS OWN BEARINGS. A score drawn as "0" in its own plate is
      // one digit centred in room for three: half the type each side of the score-and-clock
      // example's 104px plate left 42px, so "10" painted at 73% and "100" at 55% in a plate that
      // holds "100" at the drawn size. Digits carry their side bearings and a figure plate is
      // drawn for the figures, so the number keeps its size until the plate itself cannot hold
      // it (owner, 2026-11-10: "numbers must keep their drawn size when the digit count changes").
      if (align.h === 'middle' || (landmark && placed === 'middle')) {
        var margin = svgIsFigure(svgFitDrawn[el.id]) ? 0 : halfType;
        var open = svgReach(align.h, align.anchor, box, margin);
        if (open > (align.width || 0)) align.width = open;
      }
      // A FIGURE THAT FILLS LEFTWARDS keeps half its type, not the distance to its box's far side:
      // that is where the rest of the board stands, and it left a score only the digit it was drawn
      // with (#778). It gains one digit there and no more: words on its left fill the same run. One
      // turned round has its own margin (svgFigureTurn).
      if (align.away) align.width = Math.max(align.width || 0, svgReach(align.h, align.anchor, box, turn.margin));
      else if (align.h === 'end' && svgIsFigure(svgFitDrawn[el.id])) {
        align.width = Math.max(align.width || 0, Math.min(svgReach('end', align.anchor, box, halfType), svgFitWidths[el.id] + svgDigitWidth(el)));
      }
    }
    // AND THE SAME SNAP ON THE OTHER AXIS (owner, 2026-09-02: "by default a centered text should
    // snap both vertically and horizontally"). What shipped first centred sideways and kept
    // whatever height the line was drawn at - 9 units above the true middle of his own plate,
    // held constant at every length, which is a composition nobody chose rather than one the
    // designer did. So a block the designer CENTRED in its box is moved onto the box's middle,
    // by the distance between the two, and the drawn offset is kept as the nudge for the same
    // reason the horizontal one is: an off-centre composition may be deliberate.
    //
    // Only for a MIDDLE line, unless the author sent it to an edge it was not drawn against:
    // text drawn against the top or the bottom of its box was composed against that edge, and
    // moving it would be inventing a centring the designer did not draw. Sent to the other edge,
    // it stands the drawn gap inside it - half a line where it was drawn centred, because that
    // gap was half the centring rather than a margin.
    // Where the block's centre goes; null where it stays where it was drawn.
    var target = null;
    if (align.v === 'middle') target = band.cy;
    else if (align.v !== placedV) {
      // Half a line where the line was drawn centred - the margin measureSvgRoom keeps on a
      // centred axis - else the gap the designer left on the tighter side.
      var gap = placedV === 'middle'
        ? (svgFitStep[el.id] || (svgFitSizes[el.id] || own.height || 0) * SVG_LINE_HEIGHT) / 2
        : Math.max(0, Math.min(own.y - band.top, band.bottom - (own.y + own.height)));
      target = align.v === 'top' ? band.top + gap + own.height / 2 : band.bottom - gap - own.height / 2;
    }
    if (target != null) {
      // A line hanging over its bar's edge was not drawn INSIDE it, so it stays at the height it
      // was drawn, exactly as a kept nudge does.
      if (svgFitLoose[el.id] && !(said && said.v)) keepNudge = true;
      align.snapY = keepNudge ? 0 : target - cy;
      align.nudgeY = cy - target;
      // The middle itself is kept as well, because the snap alone only answers for the block as
      // DRAWN: a block the ladder shrank or wrapped is a different height, and svgRecentre needs
      // the line it is putting that block back onto - the drawn centre when the nudge is kept.
      if (align.v === 'middle') align.boxCy = keepNudge ? cy : band.cy;
    }
  }
  svgFitAlign[el.id] = align;
  return align;
}

/** HOW FAR THE PAINTED BLOCK DROPS to sit on its box's middle - zero for anything but a line the
 *  designer centred, and zero while the room could not be measured at all.
 *
 *  Rounded away below half a unit, and that floor is what keeps the promise above it: a snap
 *  nobody can see would still cost every single-line graphic a tspan it did not have before,
 *  because a dy is the only thing that can carry it. A designer who centred a line exactly is
 *  answered by leaving it exactly where they put it. */
function svgSnapY(room) {
  var align = room && room.align;
  var d = align && align.snapY ? align.snapY : 0;
  return Math.abs(d) < 0.5 ? 0 : d;
}

/** SCREEN PX PER USER UNIT in the space this element's own numbers are written in - the LENGTH of
 *  that space's x basis vector, never its x COMPONENT.
 *
 *  The matrix entry "a" is that length times the cosine of the frame's rotation, so the two agree
 *  exactly while nothing above the element is turned and disagree by any amount once something is.
 *  A plate drawn PORTRAIT and laid flat - the owner's own board, and the ordinary way anybody
 *  makes a horizontal band out of a tall box - is a rotation of very nearly 90 degrees, where the
 *  cosine is very nearly nothing. Illustrator writes that rotation on the rect, where "a" never
 *  sees it; Inkscape and Figma write it on the LAYER GROUP, where it lands in the parent's CTM.
 *
 *  Measured on inkscape-layer-rotated-quiz-plate (2026-09-04): 0.0087 against a true 1, so the
 *  fit handed one line 123,760 units of room inside a plate 1,240 units wide. A budget nothing
 *  can overflow means the ladder never wraps and never shrinks, and the words simply run out of
 *  the plate and off the frame - which is what the sweep saw.
 *
 *  Artwork carries a uniform scale plus a rotation, and for that hypot(a, b) is exact rather than
 *  approximate. A degenerate matrix falls back to 1, as it always did. */
function svgFrameScale(el) {
  var ctm = el.parentNode && el.parentNode.getScreenCTM ? el.parentNode.getScreenCTM() : null;
  var s = ctm ? Math.sqrt(ctm.a * ctm.a + ctm.b * ctm.b) : 0;
  return s || 1;
}

/** Is this drawn thing INSIDE the panel? The one question that separates the furniture sharing a
 *  line's box from the rest of the artwork, asked with a pixel of tolerance because a plate and
 *  the rule drawn along its edge are flush by intent. Anything hanging out of the panel is
 *  somebody else's furniture and bounds nothing here. */
function svgInsidePanel(r, panel, o) {
  if (r.left >= panel.left - 1 && r.right <= panel.right + 1
    && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1) return true;
  // For a line that sits on its panel the loose way (svgFitContainer), a TEXT sitting on it the
  // same way is that panel's furniture too: a name and a role both drawn a few units off their
  // bar's left edge still bound each other. Passed only for such a line, so a design whose lines
  // sit inside their boxes reads its neighbours exactly as before.
  var tag = o && o.tagName ? o.tagName.toLowerCase() : '';
  if (tag !== 'text' && tag !== 'tspan') return false;
  return r.top < panel.bottom && r.bottom > panel.top
    && r.left >= panel.left - Math.max(1, r.height / 2) && r.left < panel.right;
}

/** THE PANEL'S OWN TOP PADDING - the gap the designer left between the panel's top edge and the
 *  first line drawn inside it, MIRRORED onto the bottom to bound a wrapped block.
 *
 *  Sideways a line's room already stops one drawn left-inset short of the far edge; downwards
 *  there was no such rule at all, so a wrapped block could paint right onto the panel's bottom
 *  edge - a graphic with no safe space around its own text (owner walk, 2026-08-29). It is the
 *  same mirror, on the other axis, and it is MEASURED off the rest pose the designer drew rather
 *  than invented as a constant. Mirroring the TOP (rather than reading the drawn bottom gap) is
 *  what keeps a lone line drawn high in a tall panel free to wrap into the space below it: that
 *  space is room, while the space above the first line is the margin. A panel with no bound line
 *  drawn in it keeps its own edge, which is the honest fallback. */
function svgPanelTopPad(panel, nodes) {
  var first = null;
  for (var i = 0; i < nodes.length; i++) {
    var r = nodes[i].getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.left < panel.left - 1 || r.left >= panel.right) continue;
    if (r.top < panel.top - 1 || r.top >= panel.bottom) continue;
    if (first === null || r.top < first) first = r.top;
  }
  return first === null ? 0 : Math.max(0, first - panel.top);
}

/** How far down this line's block may run before it starts changing the design.
 *
 *  Two bounds, and the nearer wins. Anything drawn BELOW the line keeps THE WHOLE GAP THE
 *  DESIGNER DREW between them - a name with a role under it therefore has no room of its own at
 *  all, and a second line has to be bought by growing the panel. The leading between two lines
 *  is the composition, not spare room: filling it was how a wrapped name came to sit hard
 *  against the role beneath it (owner walk, 2026-08-29 - "the panel doesn't have a safe space").
 *  With nothing drawn below, the bound is the panel's own bottom edge less its top padding
 *  mirrored. Only things that overlap the line horizontally count; a crest off to one side does
 *  not. Horizontally means across the RUN THE BLOCK MAY FILL (#3652), from its anchor its whole
 *  room wide, never the width the drawn sample took: a long team name wrapped four lines down
 *  across the full room and covered the score drawn below and to its right, unreported. A bound
 *  line below counts across its own run too, because it fills that run sideways. `spans` holds
 *  those runs (svgFillSpans); without it the line as drawn is the run.
 *
 *  AND ONLY WHAT IS DRAWN INSIDE THE PANEL COUNTS AT ALL (owner walk, 2026-09-02, on his own quiz
 *  board). This used to search the whole artwork, so on a board of separate plates the ANSWER
 *  plates - which sit below the question and overlap it horizontally, but are nowhere near its
 *  plate - left the question no room to wrap inside a plate drawn tall enough for three lines,
 *  and the ladder went straight to shrinking: "it immediately shrinks, which doesn't make any
 *  sense because we have room in the box". The inside of the box is the room, and nothing outside
 *  the box bounds it. Nothing can paint below the panel either way, because the panel's own
 *  bottom is where this starts. */
function svgFitCeiling(el, panel, pad, spans, nodes) {
  var art = document.querySelector('.__PREFIX__-art');
  var box = el.getBoundingClientRect();
  var mine = (spans && spans[el.id]) || box;
  var others = art.querySelectorAll('text, tspan, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  var top = panel.bottom - (pad || 0);
  svgFitUnder[el.id] = null;
  for (var i = 0; i < others.length; i++) {
    var o = others[i];
    if (o === el || o.contains(el) || el.contains(o)) continue;
    var r = o.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.width * r.height >= panel.width * panel.height) continue;   // that IS the panel
    if (!svgInsidePanel(r, panel, svgFitLoose[el.id] ? o : null)) continue;                          // drawn outside this box
    // Not below this line. Two lines of type are told apart by their EM boxes (svgEmTrim): a tall
    // face's line boxes overlap, and a role drawn close under a name was read as beside it, so a
    // wrapped name was painted over the role.
    var text = o.closest('text');
    if (r.top + (text ? svgEmTrim(text) : 0) < box.bottom - (text ? svgEmTrim(el) : 0) - 1) continue;
    // Under the run this line's block may fill, which a bound line below fills too (#3652).
    var run = svgRunOf(o, r, spans, nodes);
    if (run.right < mine.left + 1 || run.left > mine.right - 1) continue;   // no horizontal overlap
    // The gap the designer drew between the two is kept WHOLE, so the bound is this line's own
    // drawn bottom rather than the neighbour's top.
    var under = Math.max(0, r.top - box.bottom) / svgFrameScale(el);
    if (svgFitUnder[el.id] === null || under < svgFitUnder[el.id]) svgFitUnder[el.id] = under;
    if (box.bottom < top) top = box.bottom;
  }
  return top;
}

/** How far across the screen a drawn thing reaches, for the room above it: its own box, or for a
 *  part of a bound line the run that line's block may fill (svgFillSpans). */
function svgRunOf(o, r, spans, nodes) {
  for (var i = 0; spans && i < nodes.length; i++) {
    if (nodes[i] !== o && !nodes[i].contains(o)) continue;
    var s = spans[nodes[i].id];
    return s ? { left: Math.min(r.left, s.left), right: Math.max(r.right, s.right) } : r;
  }
  return r;
}

/** IS THIS LINE TURNED OFF THE SCREEN'S AXES? True where the line's own "down" - the way a
 *  wrapped block grows - points more across the screen than down it: a strip label reading
 *  bottom to top, a line drawn upside down. There the screen rectangles svgFitCeiling and
 *  svgPanelTopPad read measure the wrong axis entirely: the room "below" a quarter-turned line is
 *  read along the strip's length instead of across its width, and a long value wrapped across both
 *  edges of a 120-unit strip (#1144). A line merely tilted is svgTilted's. */
function svgTurned(el) {
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  return !!m && m.a * m.d - m.b * m.c !== 0 && m.d <= Math.abs(m.c);
}

/** One drawn thing's box in a TURNED line's own frame (svgLocalBox), with its width and height,
 *  or null. Only what is RENDERED counts, as the screen searches ask it: getBBox answers for a
 *  shape in <defs>, a clip or a hidden layer too, and such a shape has no screen box. */
function svgTurnedLocal(o, el) {
  var r = o.getBoundingClientRect();
  if (!(r.width > 0) || !(r.height > 0)) return null;
  var b = svgLocalBox(o, el);
  if (b) { b.width = b.right - b.left; b.height = b.bottom - b.top; }
  return b && b.width > 0 && b.height > 0 ? b : null;
}

/** A screen rectangle in a TURNED line's own frame, as the extent of its corners. */
function svgTurnedRect(r, el) {
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  if (!m) return null;
  var out = svgMapRect(m.inverse(), r.left, r.top, r.right - r.left, r.bottom - r.top, null);
  out.width = out.right - out.left;
  out.height = out.bottom - out.top;
  return out;
}

/** How far a TURNED line runs along its own length from x, in its own units, before it leaves
 *  the screen rectangle `r` (`m` is the line's screen matrix): the nearer exit of its top row
 *  (`top`) and its bottom row (`bottom`). Off the quarter, the frame's box mapped into the line's
 *  frame reaches further than the line can run, so the cut follows the line's own direction. A
 *  row that already starts outside the frame (a glyph box overhanging it) does not bound it; with
 *  neither row inside, the line's middle row does. */
function svgTurnedExit(r, x, top, bottom, m) {
  var eps = 1e-6 * (Math.abs(m.a) + Math.abs(m.b));
  var exit = function (y) {
    var px = m.a * x + m.c * y + m.e;
    var py = m.b * x + m.d * y + m.f;
    var t = Infinity;
    if (m.a > eps) t = Math.min(t, (r.right - px) / m.a);
    if (m.a < -eps) t = Math.min(t, (r.left - px) / m.a);
    if (m.b > eps) t = Math.min(t, (r.bottom - py) / m.b);
    if (m.b < -eps) t = Math.min(t, (r.top - py) / m.b);
    var inside = px >= r.left - 1 && px <= r.right + 1 && py >= r.top - 1 && py <= r.bottom + 1;
    return { t: Math.max(0, t), inside: inside };
  };
  var a = exit(top);
  var b = exit(bottom);
  if (a.inside && b.inside) return Math.min(a.t, b.t);
  if (a.inside || b.inside) return a.inside ? a.t : b.t;
  return exit((top + bottom) / 2).t;
}

/** How tall a TURNED line's block may run, in the line's own units - svgFitCeiling and
 *  svgPanelTopPad asked in the line's frame rather than on the screen: the panel's top padding
 *  above the first bound line, mirrored onto its bottom, and the whole drawn gap kept to anything
 *  drawn below the line inside the panel. `panel` is the box already in the line's frame - a
 *  panel through svgLocalBox, or what is drawn round a line with none through svgTurnedRect.
 *  Null where a matrix is unavailable, and the caller keeps the screen answer. */
function svgTurnedRoomHeight(el, panel, nodes, span, pending) {
  var own = el.getBBox ? el.getBBox() : null;
  if (!panel || !own) return null;
  var first = null;
  svgFitUnder[el.id] = null;
  for (var i = 0; i < nodes.length; i++) {
    var r = svgTurnedLocal(nodes[i], el);
    if (!r || r.left < panel.left - 1 || r.left >= panel.right || r.top < panel.top - 1 || r.top >= panel.bottom) continue;
    if (first === null || r.top < first) first = r.top;
  }
  var bottom = own.y + own.height;
  var floor = panel.bottom - (first === null ? 0 : Math.max(0, first - panel.top));
  var area = (panel.right - panel.left) * (panel.bottom - panel.top);
  var art = document.querySelector('.__PREFIX__-art');
  var others = art.querySelectorAll('text, tspan, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  for (var k = 0; k < others.length; k++) {
    var o = others[k];
    if (o === el || o.contains(el) || el.contains(o)) continue;
    var b = svgTurnedLocal(o, el);
    if (!b || b.width * b.height >= area) continue;                    // that IS the panel
    if (!svgInsidePanel(b, panel, svgFitLoose[el.id] ? o : null)) continue;
    // Under the run its block may fill (#3652), else under the line as drawn - and a bound line
    // there stands across the run it may fill itself.
    var run = svgRunIn(o, el, pending);
    if (run) { b.left = Math.min(b.left, run.left); b.right = Math.max(b.right, run.right); }
    if (b.right < (span ? span.left : own.x) + 1 || b.left > (span ? span.right : own.x + own.width) - 1) continue;
    if (b.top < bottom - 1) continue;
    var under = Math.max(0, b.top - bottom);
    if (svgFitUnder[el.id] === null || under < svgFitUnder[el.id]) svgFitUnder[el.id] = under;
    if (bottom < floor) floor = bottom;
  }
  return Math.max(own.height, floor - own.y);
}

/** The run a bound line's block may fill (svgFillSpans), in another line's own frame, or null for
 *  anything else. */
function svgRunIn(o, el, pending) {
  for (var i = 0; pending && i < pending.length; i++) {
    var q = pending[i];
    if (!q.run || (q.el !== o && !q.el.contains(o))) continue;
    var b = q.el.getBBox();
    return svgMapRect(el.getScreenCTM().inverse().multiply(q.el.getScreenCTM()), q.run.left, b.y, q.run.right - q.run.left, b.height, null);
  }
  return null;
}

/** ARE THIS LINE AND ITS BOX DRAWN ON ONE SLOPE? Then the box is square to the line and its mapped
 *  corners are exact (svgLocalBox). Type set at an angle on a straight plate is not: the corners
 *  reach well past the edge really under the line, so it keeps the screen measure. */
function svgSameSlope(panelEl, el) {
  var from = panelEl.getScreenCTM ? panelEl.getScreenCTM() : null;
  if (!from) return false;
  var m = el.getScreenCTM().inverse().multiply(from);
  return Math.min(Math.abs(m.a), Math.abs(m.b)) <= Math.max(Math.abs(m.a), Math.abs(m.b)) * 0.001;
}

/** How far a START-anchored TURNED line may run, in its own units (#3598): svgFitNeighbour, the
 *  mirrored margin and the frame cut asked along the line's own length. On the screen a strip
 *  label's length runs down the strip, so the screen search read the room ACROSS the strip and
 *  floored it at the drawn width, and a value the strip plainly held was wrapped and shrunk.
 *  `gap` is half the drawn type in screen px, as the screen search keeps it; the frame is cut from
 *  `anchor`, the line's own x it grows from where the snap moves it. Null where a matrix
 *  is unavailable, and the caller keeps the screen answer. */
function svgTurnedReach(el, panelEl, gap, anchor) {
  var panel = svgLocalBox(panelEl, el);
  var own = el.getBBox ? el.getBBox() : null;
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  if (!panel || !own || !m) return null;
  gap /= Math.sqrt(m.a * m.a + m.b * m.b) || 1;
  panel.width = panel.right - panel.left;
  panel.height = panel.bottom - panel.top;
  var art = document.querySelector('.__PREFIX__-art');
  var others = art.querySelectorAll('text, tspan, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  var edge = panel.right;
  var cap = false;
  for (var i = 0; i < others.length; i++) {
    var o = others[i];
    if (o === el || o.contains(el) || el.contains(o)) continue;
    var r = svgTurnedLocal(o, el);
    if (!r || r.width * r.height >= panel.width * panel.height) continue;   // that IS the panel
    if (!svgInsidePanel(r, panel, svgFitLoose[el.id] ? o : null)) continue;
    if (r.bottom < own.y + 1 || r.top > own.y + own.height - 1) continue;    // not on its rows
    if (r.left < own.x + own.width - 1) continue;                            // not ahead of it
    if (r.left < edge) { edge = r.left; cap = svgIsEndCap(o, r, panel, 'x', 1); }
  }
  var penned = edge < panel.right - 0.5 && !cap;
  var inset = own.x - panel.left;
  var open = svgFitAlign[el.id] && svgFitAlign[el.id].open && gap < inset;
  var reach = edge - (penned || inset < 0 || open ? gap : inset) - own.x;
  var most = svgTurnedExit(svgFrameOf(el), anchor != null ? anchor : own.x, own.y, own.y + own.height, m);
  return { width: Math.min(reach, most), most: most, penned: penned };
}

/** A TURNED line's length on the screen, as a unit vector, or null. */
function svgTurnedDir(el) {
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  if (!m) return null;
  var k = Math.sqrt(m.a * m.a + m.b * m.b) || 1;
  return { x: m.a / k, y: m.b / k };
}

/** How far a TURNED line may run from x, its own anchor, along its own length before it leaves
 *  the frame (svgTurnedExit): forwards for a start line, backwards for an end one, twice the nearer
 *  of the two for a centred one, inside `fr` (svgFrameOf). Null where a matrix is unavailable. */
function svgTurnedMost(el, fr, x, anchorWord) {
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  var own = el.getBBox ? el.getBBox() : null;
  if (!m || !own) return null;
  // Backwards is forwards along the reversed length: the same points, the direction negated.
  var back = { a: -m.a, b: -m.b, c: m.c, d: m.d, e: m.e, f: m.f };
  var ahead = svgTurnedExit(fr, x, own.y, own.y + own.height, m);
  var behind = svgTurnedExit(fr, -x, own.y, own.y + own.height, back);
  return anchorWord === 'middle' ? 2 * Math.min(ahead, behind) : (anchorWord === 'end' ? behind : ahead);
}

/** WHAT A TURNED LINE WITH NO PANEL HAS SIDEWAYS, in its own frame (#3640): its own run, the
 *  extent it may fill and the frame, as measureSvgRoom's no-panel rules read them on the screen
 *  for a line that is not turned. `under` is the shape under it cut to the frame, or null; with
 *  none, a side reaches what is drawn where that runs past the line, else the frame. Off the
 *  quarter the frame mapped into the line's frame reaches further than the line can run, which the
 *  frame cut answers along the line (svgTurnedMost). Null where a matrix is unavailable, and the
 *  caller keeps the screen answer. */
function svgTurnedSpan(el, frame, under, halfGap) {
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  var own = el.getBBox ? el.getBBox() : null;
  var fl = svgTurnedRect(frame, el);
  if (!m || !own || !fl) return null;
  var gap = halfGap / (Math.sqrt(m.a * m.a + m.b * m.b) || 1);
  var ext;
  if (under) ext = svgTurnedRect(under, el);
  else {
    var dl = svgTurnedDrawn(el, frame);
    ext = {
      left: dl.left < own.x - gap ? dl.left : fl.left,
      right: dl.right > own.x + own.width + gap ? dl.right : fl.right,
      top: fl.top,
      bottom: fl.bottom,
    };
  }
  ext.width = Math.max(0, ext.right - ext.left);
  ext.height = Math.max(0, ext.bottom - ext.top);
  return { own: own, box: { left: own.x, right: own.x + own.width }, ext: ext, frame: fl, gap: gap };
}

/** svgDrawnExtent asked in a TURNED line's own frame: the line's own box, grown by each drawn
 *  thing's box mapped into that frame (svgLocalBox), under the same backdrop rule. Never the screen
 *  rectangle mapped back: off the quarter that is wider than what it holds, so the line's own
 *  glyphs read as artwork drawn past it. */
function svgTurnedDrawn(el, frame) {
  var own = el.getBBox();
  var ext = { left: own.x, right: own.x + own.width, top: own.y, bottom: own.y + own.height };
  var art = document.querySelector('.__PREFIX__-art');
  var all = art ? art.querySelectorAll(SVG_DRAWN_RECT + ', path, polygon, ellipse, circle, image, use, line, polyline, text') : [];
  for (var i = 0; i < all.length; i++) {
    var o = all[i];
    if (o === el || o.contains(el) || el.contains(o)) continue;
    var r = svgPaintBox(o);
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (frame.width * frame.height > 0 && r.width * r.height >= frame.width * frame.height * __SVG_BACKPLATE_SHARE__) continue;
    var b = svgLocalBox(o, el);
    if (!b) continue;
    if (b.left < ext.left) ext.left = b.left;
    if (b.right > ext.right) ext.right = b.right;
    if (b.top < ext.top) ext.top = b.top;
    if (b.bottom > ext.bottom) ext.bottom = b.bottom;
  }
  return ext;
}

/** svgUnboxedBound asked in a TURNED line's own frame (#3640): the nearest thing drawn on its rows
 *  ahead of it (dir 1) or behind it (dir -1) inside `ext`, else the edge of `ext`. A bound line
 *  growing towards it shares the gap only where it runs the same way, since only then do its
 *  start and end mean the same two directions. */
function svgTurnedBound(el, own, ext, dir, nodes) {
  var art = document.querySelector('.__PREFIX__-art');
  var others = art.querySelectorAll('text, tspan, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  var edge = dir > 0 ? ext.right : ext.left;
  var near = null;
  for (var i = 0; i < others.length; i++) {
    var o = others[i];
    if (o === el || o.contains(el) || el.contains(o)) continue;
    var r = svgTurnedLocal(o, el);
    if (!r || r.width * r.height >= ext.width * ext.height) continue;     // that IS the backdrop
    if (!svgInsidePanel(r, ext, svgFitLoose[el.id] ? o : null)) continue;
    if (r.bottom < own.y + 1 || r.top > own.y + own.height - 1) continue;    // not on its rows
    if (dir > 0 ? r.left < own.x + own.width - 1 : r.right > own.x + 1) continue;   // not on that side
    if (dir > 0 ? r.left < edge : r.right > edge) { edge = dir > 0 ? r.left : r.right; near = o; }
  }
  return svgSharedBound(el, edge, near, ext, dir, dir > 0 ? own.x + own.width : own.x, nodes, true);
}

/** A CAP: panel FURNITURE rather than a neighbour - a narrow shape drawn hugging the panel's
 *  far edge (a gradient end-cap, an accent bar). Text must stay off it (owner, 2026-08-28:
 *  "text stays between the caps, never on top of them"), so it bounds a line's room exactly
 *  like a neighbour does - but it TRAVELS when the panel grows, so it must not PEN the line:
 *  widening the panel moves the cap and genuinely buys the line room. Only a shape or an image
 *  can be one; a text beside a text is a real neighbour. */
function svgIsEndCap(o, r, panel, axis, dir) {
  var tag = (o.tagName || '').toLowerCase();
  if (tag === 'text' || tag === 'tspan') return false;
  // The cap hugs the edge that MOVES, which is not always the far one: a panel growing upward
  // (a lower third keeping its drawn bottom) carries the furniture on its TOP edge and leaves
  // anything closing its bottom exactly where the designer drew it.
  if (axis === 'y') {
    if (r.height > panel.height * 0.25) return false;
    return dir < 0
      ? r.top <= panel.top + Math.max(2, panel.height * 0.02) && r.bottom < panel.bottom - 1
      : r.bottom >= panel.bottom - Math.max(2, panel.height * 0.02) && r.top > panel.top + 1;
  }
  if (r.width > panel.width * 0.25) return false;
  return dir < 0
    ? r.left <= panel.left + Math.max(2, panel.width * 0.02) && r.right < panel.right - 1
    : r.right >= panel.right - Math.max(2, panel.width * 0.02) && r.left > panel.left + 1;
}

/** The nearest drawn thing BESIDE this line on its own rows - to its right (dir 1), or to its left
 *  (dir -1) for a line anchored at its end, which grows leftwards - what a longer value would run
 *  into (owner, 2026-08-26: "a line's room is bounded by what is drawn next to it"). Two labels
 *  placed apart on ONE baseline is how an exporter writes a strap's place and its time, and the
 *  panel behind them says nothing about where the first one has to stop: HELSINKI is bounded by
 *  19:30, not by the banner, and widening the banner moves neither. The panel's own edge is the
 *  backstop, so a line with nothing beside it is unchanged. The bound is returned WITH what it
 *  is - an end CAP bounds the room without penning the line (see svgIsEndCap).
 *
 *  Only what is drawn INSIDE the panel is a neighbour, for the same reason svgFitCeiling only
 *  looks inside it: a plate standing beside this one is not this line's furniture. The neighbour
 *  itself is returned too, so measureSvgRoom can tell when it is part of another bound line. */
function svgFitNeighbour(el, panel, dir) {
  var art = document.querySelector('.__PREFIX__-art');
  var box = el.getBoundingClientRect();
  var others = art.querySelectorAll('text, tspan, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  var left = dir < 0;
  var edge = left ? panel.left : panel.right;
  var near = null;
  var cap = false;
  for (var i = 0; i < others.length; i++) {
    var o = others[i];
    if (o === el || o.contains(el) || el.contains(o)) continue;
    var r = o.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.width * r.height >= panel.width * panel.height) continue;   // that IS the panel
    if (!svgInsidePanel(r, panel, svgFitLoose[el.id] ? o : null)) continue;                          // drawn outside this box
    if (r.bottom < box.top + 1 || r.top > box.bottom - 1) continue;   // not on this line's rows
    if (left ? r.right > box.left + 1 : r.left < box.right - 1) continue;   // not on that side
    if (left ? r.right > edge : r.left < edge) {
      edge = left ? r.right : r.left;
      near = o;
      cap = svgIsEndCap(o, r, panel, 'x', dir);
    }
  }
  return { edge: edge, cap: cap, near: cap ? null : near };
}

/** THE MARGIN A LINE'S ROW KEEPS ON ITS LEFT, in screen px: the inset of the first text standing before
 *  the line on its own row in the panel, else the line's own `inset`. A row is told by the em boxes
 *  (svgEmTrim), so a label in a tall face on the row above is not one of them. */
function svgRowInset(el, panel, inset) {
  var box = el.getBoundingClientRect();
  var trim = svgEmTrim(el);
  var texts = document.querySelectorAll('.__PREFIX__-art text');
  for (var i = 0; i < texts.length; i++) {
    var o = texts[i];
    if (o === el || o.contains(el)) continue;
    var r = o.getBoundingClientRect();
    if (!(r.width > 0) || !svgInsidePanel(r, panel, null) || r.right > box.left + 1) continue;
    var own = svgEmTrim(o);
    if (r.bottom - own < box.top + trim + 1 || r.top + own > box.bottom - trim - 1) continue;
    inset = Math.min(inset, r.left - panel.left);
  }
  return inset;
}

/** HOW TALL ONE BOXED LINE'S BLOCK MAY RUN (measureSvgRoom), once every line's width is known:
 *  `p` is the line, its box and alignment and the room its width was measured into, and `spans`
 *  the run each line's block may fill (svgFillSpans). */
function svgRoomHeight(p, spans, nodes, pending) {
  var el = p.el;
  var box = p.box;
  var scale = p.scale;
  var panel = p.panel;
  var panelEl = p.panelEl;
  var align = p.align;
  var room = p.room;
  // A LINE ALWAYS HAS ROOM FOR ITSELF, whatever the margins say - the floor is the block as
  // drawn, never zero. Zero would read as "this line overflows its room by its own height"
  // to everything downstream, and the lowest line of a stack (whose ceiling is the panel's
  // mirrored top padding, drawn tighter than that on most artwork) is exactly that case.
  // A TURNED line is measured in its own frame (svgTurned): on the screen its height is its
  // length, and the room below it runs along the panel instead of across it. So is a TILTED one
  // (svgTilted, #3812): its plate's screen rectangle is taller than the plate, and a line on a
  // 34-unit strip turned five degrees read 69 units of room and wrapped over the row above.
  var turnedHeight = svgTurned(el) || (svgTilted(el) && svgSameSlope(panelEl, el))
    ? svgTurnedRoomHeight(el, svgLocalBox(panelEl, el), nodes, p.run, pending) : null;
  var ownHeight = turnedHeight != null ? el.getBBox().height : box.height * scale;
  room.height = turnedHeight != null ? turnedHeight : Math.max(
    ownHeight,
    (svgFitCeiling(el, panel, svgPanelTopPad(panel, nodes), spans, nodes) - box.top) * scale
  );
  // A LINE THE AUTHOR SENT TO THE TOP OR THE BOTTOM OF ITS BOX stands the snap away from
  // where it was drawn (svgAlignOf): what a top line gains above is room below, and what a
  // bottom line gives up above is room it no longer has. A middle line's room is measured
  // about its middle further down, and a derived top or bottom line carries no snap at all.
  // A line under another line of its stack (svgOwnBand) is HELD: it may not rise into that
  // line, so its block is painted downward from where it stands, as a top line's is (svgRise,
  // svgRecentre, svgGrowShare), and a held middle line's snap is where it stands too.
  room.held = !!(align.band && align.band.textAbove && align.v !== 'top' && !svgFitPlaced(el));
  var stand = (align.v !== 'middle' || room.held) && align.snapY ? align.snapY : 0;
  room.height = Math.max(ownHeight, room.height - stand);
  // Where the line STANDS, in the artwork's own units - the datum the painted block's height
  // and its overflow (svgBlockExtras) are checked against. getBBox() answers in user units
  // and ignores transforms, so the check holds while an entrance is mid-flight. The datum
  // moves with the block, so the floor (top plus height) stays where the design drew it.
  room.top = (el.getBBox ? el.getBBox().y : 0) + stand;
  // A LINE DRAWN IN THE MIDDLE OF ITS BOX GROWS BOTH WAYS (owner walk, 2026-09-02).
  //
  // Everything above measures DOWNWARD from the drawn line, and bounds that with the panel's
  // own top padding mirrored. That is right for a line composed against the top of its box:
  // the space above it is margin, and mirroring it keeps the block off the bottom edge.
  //
  // It is wrong, and badly, for a line the designer CENTRED in a tall box. There the space
  // above is not margin at all - it is half the centring - so mirroring it hands back a
  // fraction of the box: his question, one line drawn in the middle of a plate 259 units
  // tall, measured 64 units of room and shrank to 62% of the size it was drawn at rather
  // than taking the second line the plate plainly had space for.
  //
  // So where the line is CENTRED, the room is symmetric about the drawn block's own centre,
  // and the margin kept from each edge is TYPOGRAPHIC rather than read off the composition:
  // half of the leading the designer set. A line may come within half a line of its box, and
  // that is the only quantity in the file that is a real answer when the drawn gaps are
  // centring rather than margin. Bottom-aligned text is the same argument upside down and
  // takes the room above it.
  //
  // Measured in the BAND the line owns (svgOwnBand): the box itself where nothing is drawn
  // over or under the line inside it, and the room between those plates where something is -
  // a quiz question over its answer rows is centred in the band above them, not in the board.
  var band = align.band;
  if (band && align.v !== 'top' && !svgFitPlaced(el)) {
    var half = (svgFitStep[el.id] || (svgFitSizes[el.id] || 0) * SVG_LINE_HEIGHT) / 2;
    // A BOTTOM line keeps the gap the designer drew UNDER it on the far side too, where that
    // gap is tighter than half a line. It is the composition's own margin (the mirror
    // svgPanelTopPad keeps for a top line, turned over), and half a line is only the
    // fallback where the drawing says nothing. Measured on the docs lower-third quiz: its
    // question sits 14 units over the answer plates in a band 90 tall, and half a line (24)
    // kept from the rule above left two lines no size above the floor, so a long question
    // went to one squeezed line instead. A centred line's gaps are centring, never margin.
    var drawnBox = el.getBBox ? el.getBBox() : null;
    var drawnGap = drawnBox ? band.bottom - (drawnBox.y + drawnBox.height) : half;
    // Only in a band a PLATE closes: a bottom line over its box's own edge keeps half a line.
    var farPad = align.v === 'bottom' && band.trimmed ? Math.min(half, Math.max(0, drawnGap)) : half;
    var inside = { top: band.top + farPad, bottom: band.bottom - half };
    // ANOTHER LINE OF THE STACK IN THIS BAND KEEPS THE WHOLE GAP THE DESIGNER DREW (#3641), as
    // svgFitCeiling keeps it below a top line. The band says nothing about a clock drawn over
    // its zone or a title over its subtitle, so both took the whole plate and painted over each
    // other. A line under another one may not rise into it: it keeps the downward answer above
    // (room.held). A line over another one grows about its middle no further down than its own
    // drawn bottom.
    if (drawnBox && band.textBelow) inside.bottom = Math.min(inside.bottom, drawnBox.y + drawnBox.height);
    // AND WHAT IS DRAWN OVER OR UNDER THE RUN THE BLOCK FILLS (#3652), beside its drawn width, is
    // where the room stops, half a line short, as the edge of a plate is: a long value fills the
    // run, so a score centred at the bottom of its plate rose about its bottom into the team name
    // drawn above it and to its left. It trims the room rather than holding the line, so a centred
    // question keeps the room between a corner label and its plate's edge.
    var near = svgRunBand(el, panelEl, band, p.run);
    if (near.top != null) inside.top = Math.max(inside.top, near.top + half);
    if (near.bottom != null) inside.bottom = Math.min(inside.bottom, near.bottom - half);
    // Symmetric about where the block will actually STAND, which for a centred one is the
    // box's middle rather than the height it happened to be drawn at (svgSnapY moves it
    // there). Measured about the drawn centre instead, a block drawn a few units off the
    // middle was granted only twice its SHORTER side - room the design has and the ladder
    // could not see, for no reason once the block no longer sits there.
    // A centred block keeps its middle where svgRecentre keeps it, which is the drawn
    // centre when the nudge is kept; a bottom block stands at room.top, wherever that is.
    var mid = align.v === 'middle'
      ? (align.boxCy != null ? align.boxCy : band.cy)
      : room.top + (el.getBBox ? el.getBBox().height : 0) / 2;
    var symmetric = align.v === 'middle'
      ? 2 * Math.min(mid - inside.top, inside.bottom - mid)
      : mid + (el.getBBox ? el.getBBox().height : 0) / 2 - inside.top;
    // Never LESS than the downward answer: this rule may only ever find room the old one
    // could not see, so a design the mirror already served keeps exactly what it had.
    if (symmetric > room.height && !room.held) room.height = symmetric;
  }
  // A LIST KEPT WHERE IT WAS DRAWN, below the top of its box, has the box down to half a line from
  // its edge, or from what is drawn in its way: mirroring the space above it left no room for one
  // name more.
  if (band && align.hung && !band.textBelow && !svgFitPlaced(el)) {
    var step = (svgFitStep[el.id] || (svgFitSizes[el.id] || 0) * SVG_LINE_HEIGHT) / 2;
    var stop = svgRunBand(el, panelEl, band, p.run).bottom;
    room.height = Math.max(room.height, (stop != null ? Math.min(stop, band.bottom) : band.bottom) - step - room.top);
  }
}

/** THE RUN EACH LINE'S BLOCK MAY FILL, on the screen: from the anchor it grows from, its whole
 *  room wide (#3652). A long value wraps across that run, not across the width the drawn sample
 *  happened to take, so the room below a line is searched under it, and a bound line drawn below
 *  another stands across its own run as well - a name filling sideways under a label that wraps
 *  down meets it there. Never narrower than the drawn line. Every entry also keeps its run in the
 *  line's own units (`run`); a TURNED line has no screen run, so it stands where it was drawn. */
function svgFillSpans(pending) {
  var out = {};
  for (var i = 0; i < pending.length; i++) {
    var p = pending[i];
    var w = p.room.width;
    var ob = p.el.getBBox();
    // Where the block grows from, in the line's own units. A tilted line's screen box is not as
    // wide as the line, so its anchor is never read back off the screen.
    p.at = p.lx != null || p.tilted ? p.own : (p.ax != null ? ob.x + (p.ax - p.box.left) * p.scale : null);
    p.run = p.at != null ? svgSpanFrom(p.aw, p.at, w, ob.x, ob.x + ob.width) : null;
    if (p.lx != null) p.local = p.run;
    else if (p.ax != null) out[p.el.id] = svgSpanFrom(p.aw, p.ax, w / p.scale, p.box.left, p.box.right);
  }
  return out;
}

/** WHAT IS DRAWN NEAREST OVER AND UNDER THE RUN A BLOCK FILLS, inside its band (#3652): the
 *  bottom edge of the nearest thing above the line and the top edge of the nearest thing below it,
 *  in the line's own units, or null. svgOwnBand reads the band under the line's drawn width; this
 *  reads it across `run`, once the room is known. Only what is inside the box counts, and never
 *  the box itself. */
function svgRunBand(el, panelEl, band, run) {
  var out = { top: null, bottom: null };
  var art = document.querySelector('.__PREFIX__-art');
  var own = el.getBBox ? el.getBBox() : null;
  if (!art || !panelEl || !run || !own) return out;
  var panel = panelEl.getBoundingClientRect();
  var others = art.querySelectorAll('text, tspan, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  for (var i = 0; i < others.length; i++) {
    var o = others[i];
    if (o === el || o === panelEl || o.contains(el) || el.contains(o)) continue;
    var r = o.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.width * r.height >= panel.width * panel.height || !svgInsidePanel(r, panel)) continue;
    var at = svgLocalBox(o, el);
    if (!at || at.right < run.left + 1 || at.left > run.right - 1) continue;
    // Strictly inside the band: an edge the band already stops at keeps the margin it keeps there.
    var side = svgStackSide(o, at, el, own);
    if (side > 0 && at.top < band.bottom - 1) {
      if (out.bottom === null || at.top < out.bottom) out.bottom = at.top;
    } else if (side < 0 && at.bottom > band.top + 1) {
      if (out.top === null || at.bottom > out.top) out.top = at.bottom;
    }
  }
  return out;
}

/** The run a block `w` wide fills from anchor `at`, grown to cover the drawn line [left, right]. */
function svgSpanFrom(aw, at, w, left, right) {
  var lo = aw === 'middle' ? at - w / 2 : (aw === 'end' ? at - w : at);
  return { left: Math.min(lo, left), right: Math.max(lo + w, right) };
}

/** IS THIS LINE DRAWN ON A SLOPE, short of turned (svgTurned)? A straight line answers false and
 *  keeps the screen measure it always had. */
function svgTilted(el) {
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  return !!m && Math.abs(m.b) > Math.abs(m.a) * 0.001 && !svgTurned(el);
}

/** A drawn thing's outline in its own units, as closed contours of points: a polygon's own, a path
 *  sampled along its length, a box's corners for the rest. A stripe drawn on a slant has a box that
 *  covers far more than the stripe. A compound path keeps its contours apart: two samples further
 *  from each other than the path runs between them stand on either side of a jump, where nothing is
 *  drawn. */
function svgOutline(o) {
  var pts = [];
  var i;
  if (o.points && o.points.numberOfItems) {
    for (i = 0; i < o.points.numberOfItems; i++) pts.push([o.points.getItem(i).x, o.points.getItem(i).y]);
    return [pts];
  }
  if ((o.tagName || '').toLowerCase() === 'path') {
    var contours = [];
    var count = 64 * Math.min(8, ((o.getAttribute('d') || '').match(/m/gi) || []).length || 1);
    var step = o.getTotalLength() / count;
    for (i = 0; i < count; i++) {
      var at = o.getPointAtLength(step * i);
      var last = pts[pts.length - 1];
      if (!last || Math.sqrt(Math.pow(at.x - last[0], 2) + Math.pow(at.y - last[1], 2)) > step * 1.01) contours.push(pts = []);
      pts.push([at.x, at.y]);
    }
    return contours;
  }
  var bb = o.getBBox();
  return svgCorners(bb.x, bb.x + bb.width, bb.y, bb.y + bb.height);
}

function svgCorners(left, right, top, bottom) {
  return [[[left, top], [right, top], [right, bottom], [left, bottom]]];
}

/** How far an outline reaches onto the rows [top, bottom] of a line's own frame, as { left, right }
 *  along the line, or null where it stays off them. `m` maps the outline's units into the line's. */
function svgOnRows(m, contours, top, bottom) {
  var rows = [top, bottom];
  var xs = [];
  for (var c = 0; c < contours.length; c++) for (var i = 0; i < contours[c].length; i++) {
    var p = contours[c][i];
    var q = contours[c][(i + 1) % contours[c].length];
    var px = m.a * p[0] + m.c * p[1] + m.e;
    var py = m.b * p[0] + m.d * p[1] + m.f;
    var qx = m.a * q[0] + m.c * q[1] + m.e;
    var qy = m.b * q[0] + m.d * q[1] + m.f;
    if (py >= top && py <= bottom) xs.push(px);
    for (var k = 0; k < 2; k++) {
      if ((py < rows[k]) !== (qy < rows[k])) xs.push(px + (qx - px) * (rows[k] - py) / (qy - py));
    }
  }
  return xs.length ? { left: Math.min.apply(null, xs), right: Math.max.apply(null, xs) } : null;
}

/** Where a line whose drawn end is at `to` must stop ahead of it: at the thing met
 *  (`hit`), or sooner at the run a bound line there may fill (`run`). A run that reaches back over
 *  this line grows towards it, so the two share the gap between them. Infinity: nothing ahead.
 *  Behind the line is the same question with every x negated. */
function svgSlopeStop(hit, run, to) {
  var drawn = hit && hit.left >= to - 1 ? hit.left : Infinity;
  if (!run || run.right < to) return drawn;
  if (run.left >= to - 1) return Math.min(drawn, run.left);
  return drawn < Infinity ? (to + drawn) / 2 : drawn;
}

/** WHAT A TILTED LINE'S SLOPE RUNS INTO (#3667). The screen search reads what is beside the line on
 *  the rows it covers at rest, and a long value on a slope climbs or falls off those rows onto a
 *  line drawn above or below. So its run is followed along its own length as well, and stops half
 *  its type short of the first thing met inside the box it was measured in. A bound line is met
 *  across the run it may fill (svgFillSpans), since a long value fills that run too. Only ever
 *  narrows, and never under the drawn width. What pens it follows the screen search: an end cap
 *  bounds the line without penning it, and a line stopped on its left alone still widens. */
function svgSlopeRoom(p, pending) {
  var el = p.el;
  var own = el.getBBox();
  var to = el.getScreenCTM().inverse();
  var gap = (svgFitSizes[el.id] || 0) * 0.5;
  var top = own.y + 1;
  var bottom = own.y + own.height - 1;
  var panel = p.panelEl ? svgTurnedLocal(p.panelEl, el) : null;
  var ahead = Infinity;
  var behind = Infinity;
  var pennedAhead = false;
  var pennedBehind = false;
  var flip = function (r) { return r ? { left: -r.right, right: -r.left } : null; };
  var art = document.querySelector('.__PREFIX__-art');
  var others = art.querySelectorAll('text, tspan, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  for (var i = 0; i < others.length; i++) {
    var o = others[i];
    if (o === el || o.contains(el) || el.contains(o)) continue;
    var r = o.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.width * r.height >= p.within.width * p.within.height) continue;   // that IS the panel
    if (!svgInsidePanel(r, p.within, svgFitLoose[el.id] ? o : null)) continue;
    var local = svgTurnedLocal(o, el);
    if (!local) continue;
    var m = to.multiply(o.getScreenCTM());
    // The outline is only walked where its box reaches the rows at all.
    var hit = local.bottom < top || local.top > bottom ? null : svgOnRows(m, svgOutline(o), top, bottom);
    var run = null;
    for (var k = 0; k < pending.length; k++) {
      if (pending[k].el !== o || !pending[k].run) continue;
      var ob = o.getBBox();
      run = svgOnRows(m, svgCorners(pending[k].run.left, pending[k].run.right, ob.y, ob.y + ob.height), top, bottom);
    }
    var stop = svgSlopeStop(hit, run, own.x + own.width);
    if (stop < ahead) { ahead = stop; pennedAhead = !(panel && svgIsEndCap(o, local, panel, 'x', 1)); }
    stop = svgSlopeStop(flip(hit), flip(run), -own.x);
    if (stop < behind) { behind = stop; pennedBehind = !(panel && svgIsEndCap(o, local, panel, 'x', -1)); }
  }
  var forth = ahead - gap - p.at;
  var back = behind - gap + p.at;
  var most = Math.max(svgFitWidths[el.id], p.aw === 'middle' ? 2 * Math.min(forth, back) : (p.aw === 'end' ? back : forth));
  if (!(most < p.room.width)) return;
  p.room.width = most;
  if (p.aw !== 'end' && pennedAhead) { p.room.penned = true; p.room.widens = false; }
  else if (p.aw !== 'start' && pennedBehind && !p.room.penned) p.room.penned = p.room.widens = true;
}

function measureSvgRoom() {
  var nodes = svgFitNodes();
  // THE WHOLE DESIGN AT REST BEFORE ANY OF IT IS MEASURED, never one line at a time. A
  // neighbour still holding a WRAPPED operator value is taller than the designer drew it, and
  // it is exactly what the line above measures its ceiling against - so a per-line swap reads
  // one line of the design against everybody else's screen. Restoring every value afterwards
  // costs one extra loop and makes the room a pure function of the artwork.
  //
  // A node holding exactly what the designer drew is NOT rewritten, only read: writing
  // textContent flattens whatever markup is underneath, and a kerned headline's own per-glyph
  // tspans are the artwork arriving verbatim.
  //
  // A BLOCK is the exception, and it is restored on every pass even when the VALUE has not
  // changed - because its FORM has. The first fit repaints it at whatever line count that pass
  // settled on, so the second pass (the one document.fonts.ready fires) would measure the room
  // against the previous pass's own answer: a question drawn on three lines and first fitted
  // onto two then reported two lines' worth of height as the room the design offers, and each
  // pass shrank it again. Same failure as an un-rested layout (refitSvgText), same fix - and
  // svgShowDrawn puts the drawn LINES back, so nothing is lost by restoring it.
  var live = [];
  var swapped = [];
  for (var a = 0; a < nodes.length; a++) {
    var was = svgFitValue(nodes[a]);
    var drawn = svgFitDrawn[nodes[a].id];
    live.push(was);
    swapped.push(drawn != null && svgFitStale(nodes[a], was));
    svgSetSize(nodes[a], '');
    if (swapped[a]) svgShowDrawn(nodes[a], drawn);
  }
  // What pens each line on its right, each line's own measures, and every end-anchored line with
  // something drawn on its left: the pairs that may share the gap between them (below).
  var penNear = {};
  var measured = {};
  var facing = [];
  // Each line whose room below is measured once every width is known, with what that needs.
  var pending = [];
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    // No box to read, so nothing is recorded and the line stays owed (svgFitLaidOut). Asked
    // here, with the design's own values back in place, for the same reason measureSvgBudgets
    // asks it there: two passes disagreeing about which lines are measurable is a room measured
    // against a width nobody wrote.
    if (!svgFitLaidOut(el)) { svgFitOwed[el.id] = 'measure'; continue; }
    // A PLACED line's room is its slot, and a slot has no height - one line, filled and then
    // shrunk. Nothing else about it is measured, because nothing else about it was drawn.
    if (svgFitPlaced(el)) {
      svgFitRoom[el.id] = { width: svgFitSlot(el), height: 0, top: 0, penned: false };
      continue;
    }
    var box = el.getBoundingClientRect();
    // Screen px -> the artwork's own units, read off the element's CTM. This used to be derived
    // from the line's own two widths (advance length / ink box), which is CLOSE and not exact:
    // a glyph's side bearings are in one and not the other, so the ratio carried a per-typeface
    // error of a percent or two straight into the ROOM - and a grown banner then missed the
    // margin it was mirroring by a pixel or so (measured 2026-08-26: 51.4px against a drawn 50).
    var scale = 1 / svgFrameScale(el);
    var panelEl = svgFitPanel(el);
    svgFitPanelOf[el.id] = panelEl;
    var panel = panelEl ? panelEl.getBoundingClientRect() : null;
    var align = svgAlignOf(el, panelEl);
    // "height" is the room the BLOCK has, measured from this line's own top - not a line
    // count, because the count depends on the size and the size is what the ladder changes.
    // A 112px board panel holds one 44px line and three 24px ones, and only the height knows
    // that. Zero height (a line drawn hard against whatever is below it) means no wrapping.
    var room = { width: svgFitWidths[el.id], height: 0, top: 0, penned: false, align: align };
    var turnedReach = null;
    if (panel && box.width > 0) {
      var inset = box.left - panel.left;
      // Where this line has to stop: its neighbour if it has one, else the panel's own right
      // edge less the margin the designer left on the left. A PENNED line (one bounded by a
      // neighbour rather than by the panel) is marked, because widening the panel gives it
      // nothing - so it must not drive the growth either. A bound that is an end CAP does not
      // pen: the cap is the panel's own furniture and travels with its growing edge, so
      // widening genuinely buys the line room - the text just stays off the cap meanwhile.
      var bound = svgFitNeighbour(el, panel, 1);
      var edge = bound.edge;
      room.penned = edge < panel.right - 0.5 && !bound.cap;
      // The gap to keep: half the drawn type beside a neighbour (a readable space between two
      // labels), the design's own left margin mirrored when the panel - or its cap - is the
      // bound.
      var gap = ((svgFitSizes[el.id] || 0) * 0.5) / scale;
      // A line drawn hanging off its bar's left edge (svgFitContainer's loose test) has no left
      // margin to mirror, so it keeps half its type off the far edge instead. Nor is the whole distance
      // a margin where another text stands before the line on its row: the row's own is
      // (svgRowInset). Mirroring all of it left the away team of a fixture row only its drawn width.
      var margin = align.h === 'start' && !room.penned ? svgRowInset(el, panel, inset) : inset;
      var pad = room.penned || inset < 0 || (align.open && gap < inset) ? gap : Math.min(inset, Math.max(gap, margin));
      room.width = Math.max(svgFitWidths[el.id], (edge - pad - box.left) * scale);
      // A START-anchored TURNED line runs along its own length, which the screen reads across
      // (svgTurnedReach). A centred or end-anchored one reads its room off the box below.
      turnedReach = align.h === 'start' && svgTurned(el) ? svgTurnedReach(el, panelEl, gap, align.anchor) : null;
      if (turnedReach) {
        room.width = Math.max(svgFitWidths[el.id], turnedReach.width);
        room.penned = turnedReach.penned;
      }
      // A turned line shares no gap with a line facing it: the pairing below is read on the screen.
      if (room.penned && !turnedReach) penNear[el.id] = bound.near;
      // A centred line's anchor, where the gap it shares with a line to its right is spent from.
      var mine = align.h === 'middle' ? el.getBBox() : null;
      var centre = mine ? (box.left + box.right) / 2 + (align.anchor != null ? (align.anchor - (mine.x + mine.width / 2)) / scale : 0) : null;
      measured[el.id] = { box: box, scale: scale, gap: gap, at: centre };
      // A line anchored to the middle or the right of its box fills BOTH ways, so its room is
      // the box's own inside rather than the distance from where it was drawn to the far margin.
      // Not for a PENNED line: something else drawn beside it is the real bound, and the box
      // says nothing about where that is.
      if (align.width > 0 && !room.penned) room.width = Math.max(svgFitWidths[el.id], align.width);
      // A figure takes one digit more beside another line, and the words that share the gap with it
      // keep the rest. One anchored at its END grows away from what is drawn after it (#778), so
      // only what is on its left bounds that digit, below.
      else if (align.h === 'end' && svgIsFigure(svgFitDrawn[el.id])) {
        room.width = Math.max(room.width, Math.min(align.width, svgFitWidths[el.id] + svgDigitWidth(el)));
      } else if (align.away) room.width = Math.min(room.width, svgFitWidths[el.id] + svgDigitWidth(el));
      // A turned start line is cut to the frame along its own length, the box's room included.
      if (turnedReach) room.width = Math.max(svgFitWidths[el.id], Math.min(room.width, turnedReach.most));
      // An END-anchored line grows LEFTWARDS from its anchor, so what is drawn to its left bounds
      // it as well (#1148): a neighbour pens it, half the drawn type short, and a cap bounds it
      // by the margin the design keeps on the anchored side, without penning - exactly as the
      // two bound a line on its right.
      //
      // A CENTRED line grows both ways, so its left is bounded too (#1171): a long title painted
      // leftwards over the crest beside it. Its room is symmetric about the anchor, so a neighbour
      // on the left limits it to twice the distance from the anchor, half the drawn type short.
      // Its margins are centring rather than composition, so a cap keeps half the type as well.
      if (align.h === 'end' || align.h === 'middle') {
        var centred = align.h === 'middle';
        var before = svgFitNeighbour(el, panel, -1);
        if (before.edge > panel.left + 0.5) {
          // Where the line is anchored, which an author's declared anchor moves off where it
          // was drawn (svgAlignOf).
          var own = el.getBBox();
          var shift = align.anchor != null ? (align.anchor - (own.x + (centred ? own.width / 2 : own.width))) / scale : 0;
          var at = (centred ? (box.left + box.right) / 2 : box.right) + shift;
          var keep = before.cap && !centred ? Math.max(0, panel.right - box.right - shift) : gap;
          var reach = Math.max(svgFitWidths[el.id], (at - keep - before.edge) * (centred ? 2 : 1) * scale);
          room.width = Math.min(room.width, reach);
          if (!before.cap) facing.push({ near: before.near, right: el, at: at, centred: centred, reach: at - room.width / scale / (centred ? 2 : 1) });
          // Penned on its left ALONE, it still gains from a panel widening rightwards (svgGrowDir
          // grows a penned line's panel rightwards) while the neighbour stays: an end anchor
          // travels the whole grant, a centred one half of it, which its symmetric room doubles.
          // Either way the room gains the grant, so it may still ask for that growth.
          if (!before.cap) { room.widens = !room.penned; room.penned = true; }
        }
      }
      pending.push({ el: el, box: box, scale: scale, panel: panel, panelEl: panelEl, align: align, room: room, within: panel });
    } else if (!panel && box.width > 0) {
      // NO PANEL OF ITS OWN (owner, 2026-11-20; review of the same day). This used to leave the
      // room at the line's own drawn width, so the first letter past the sample shrank it. The
      // room is now the PICTURE or shape it sits on (a bar drawn as an image, a stroked line),
      // else the frame - and either way it stops at whatever is drawn beside it on its rows, and
      // at the frame and any clip, because text past those is cut off with nothing reporting it.
      // It may WRAP only into drawn room: the shape under it, else the extent of what is drawn.
      var frame = svgFrameOf(el);
      var under = svgUnderOf(el, box);
      var halfGap = ((svgFitSizes[el.id] || 0) * 0.5) / scale;
      // With nothing under it, a side is bounded by what is DRAWN where that reaches past the
      // line - a caption under a logo plate keeps to the plate's width - and by the frame only
      // where the line is already the outermost thing drawn on that side.
      var drawnExt = svgDrawnExtent(el, frame);
      var ext = {
        left: drawnExt.left < box.left - halfGap ? drawnExt.left : frame.left,
        right: drawnExt.right > box.right + halfGap ? drawnExt.right : frame.right,
        top: frame.top,
        bottom: frame.bottom,
      };
      ext.width = ext.right - ext.left;
      ext.height = ext.bottom - ext.top;
      if (under) {
        ext = { left: under.left, right: under.right, top: under.top, bottom: under.bottom };
        svgCut(ext, frame);
        ext.width = Math.max(0, ext.right - ext.left);
        ext.height = Math.max(0, ext.bottom - ext.top);
      }
      var anchorWord = svgAnchorWord(el);
      room.anchorWord = anchorWord;
      // SIDEWAYS IS ALONG THE LINE, which for a TURNED one (svgTurned) runs across the screen
      // (#3640): its length, what is drawn ahead of it and the frame are all read in its own frame
      // there (svgTurnedSpan), and the same rules below answer in its own units.
      var span = svgTurned(el) ? svgTurnedSpan(el, frame, under ? ext : null, halfGap) : null;
      var sb = span ? span.box : box;
      var sext = span ? span.ext : ext;
      var sframe = span ? span.frame : frame;
      var sGap = span ? span.gap : halfGap;
      var unit = span ? 1 : scale;
      var boundOf = function (dir) { return span ? svgTurnedBound(el, span.own, sext, dir, nodes) : svgUnboxedBound(el, box, ext, dir, nodes); };
      // The margin kept off an OPEN edge: on a picture, the inset the designer left, mirrored, as
      // a panel keeps it; otherwise the line's own inset but never more than the frame's safe
      // margin - a caption drawn far from the edge would otherwise get nothing - nor less than
      // half its type. The frame's extent ALONG the line, which is its height for a strip label.
      var safe = __PANEL_SAFE__ * (sframe.right - sframe.left);
      // Mirroring the near inset only means something when the near side is drawn too (the
      // caption under a plate keeps the plate's margin on both sides); a line whose near side is
      // open and whose far side is something drawn keeps half its type off that thing.
      var leftDrawn = sext.left > sframe.left + 0.5;
      var rightDrawn = sext.right < sframe.right - 0.5;
      var openPad = function (inset, nearDrawn, farDrawn) {
        if (under) return inset > 0 ? inset : sGap;
        if (farDrawn && !nearDrawn) return sGap;
        return Math.max(sGap, Math.min(Math.max(0, inset), safe));
      };
      var leftIn = sb.left - sext.left;
      var rightIn = sext.right - sb.right;
      var rb = anchorWord !== 'end' ? boundOf(1) : null;
      var lb = anchorWord !== 'start' ? boundOf(-1) : null;
      var extReach;
      if (anchorWord === 'middle') {
        // A centred line fills BOTH ways, so it is bounded on both sides; its gaps are centring,
        // not margin, so an open edge keeps half its type.
        var cxs = (sb.left + sb.right) / 2;
        var lEdge = lb.edge + (lb.penned ? sGap : (under ? openPad(Math.min(leftIn, rightIn), true, true) : sGap));
        var rEdge = rb.edge - (rb.penned ? sGap : (under ? openPad(Math.min(leftIn, rightIn), true, true) : sGap));
        extReach = 2 * Math.min(cxs - lEdge, rEdge - cxs);
        room.penned = lb.penned || rb.penned;
      } else if (anchorWord === 'end') {
        extReach = sb.right - (lb.penned ? sGap : openPad(rightIn, rightDrawn, leftDrawn)) - lb.edge;
        room.penned = lb.penned;
      } else {
        extReach = rb.edge - (rb.penned ? sGap : openPad(leftIn, leftDrawn, rightDrawn)) - sb.left;
        room.penned = rb.penned;
      }
      room.width = Math.max(svgFitWidths[el.id], extReach * unit);
      pending.push({ el: el, box: box, scale: scale, drawnRoom: under ? ext : drawnExt, room: room, within: ext });
    }
    // Where the line grows FROM: the anchor the snap puts it on, where there is one, else its
    // drawn edge or middle - in its own units for a TURNED line (lx), on the screen otherwise (ax).
    // The frame cut below reads it, and so does the room below the line (svgFillSpans).
    var aw = room.anchorWord || (align && align.h) || 'start';
    var lx = null;
    var ax = null;
    if (box.width > 0 && el.getBBox) {
      var ob = el.getBBox();
      var said = !room.anchorWord && align && align.anchor != null;
      var ownAt = said ? align.anchor : (aw === 'middle' ? ob.x + ob.width / 2 : (aw === 'end' ? ob.x + ob.width : ob.x));
      if (svgTurned(el)) lx = ownAt;
      else ax = said ? box.left + (align.anchor - ob.x) / scale : (aw === 'middle' ? (box.left + box.right) / 2 : (aw === 'end' ? box.right : box.left));
    }
    var entry = pending.length && pending[pending.length - 1].el === el ? pending[pending.length - 1] : null;
    if (entry) { entry.aw = aw; entry.lx = lx; entry.ax = ax; entry.own = ownAt; entry.tilted = svgTilted(el); }
    // NEVER PAST THE FRAME, whatever the box says (review of 2026-11-20): a bar that bleeds off the
    // artboard, or a clip, cuts off text the room would otherwise grant. Only ever narrows.
    // A turned start line was cut to the frame along its own length above (svgTurnedReach); any
    // other TURNED line is cut along its own length here (svgTurnedMost), never across it.
    if (box.width > 0 && !turnedReach) {
      var fr = svgFrameOf(el);
      var most;
      if (lx != null) {
        most = svgTurnedMost(el, fr, lx, aw);
        if (most != null && most < room.width) room.width = Math.max(svgFitWidths[el.id], most);
      } else if (ax != null) {
        most = aw === 'middle' ? 2 * Math.min(ax - fr.left, fr.right - ax) : (aw === 'end' ? ax - fr.left : fr.right - ax);
        if (most * scale < room.width) room.width = Math.max(svgFitWidths[el.id], most * scale);
      }
    }
    svgFitRoom[el.id] = room;
  }
  // TWO LINES THAT GROW TOWARDS EACH OTHER SHARE THE GAP between them. A ticker's story fills
  // rightwards and its end-anchored source leftwards: bounded each by where the other was DRAWN,
  // both may fill the same gap, and with two long values they painted over each other,
  // unreported (#1148). The room is measured once, at rest, so it cannot depend on which value is
  // the long one: they meet at the middle of the gap, unless the right one could never reach that
  // far left anyway (a score figure penned on its other side), and then where it stops is the
  // left one's bound. Each keeps its half type short of where they meet.
  for (var f = 0; f < facing.length; f++) {
    var pair = facing[f];
    var left = null;
    for (var n = 0; n < nodes.length; n++) if (nodes[n].contains(pair.near)) { left = nodes[n]; break; }
    var leftRoom = left && svgFitRoom[left.id];
    var l = left && measured[left.id];
    var r = measured[pair.right.id];
    var penned = left && penNear[left.id];
    if (!l || !leftRoom.align || leftRoom.align.h === 'end' || !penned || !pair.right.contains(penned)) continue;
    // A centred right line grows only half its width leftwards, so it reaches the middle with
    // twice the room an end-anchored one needs.
    var middle = (l.box.right + pair.at - (pair.centred ? r.box.width / 2 : r.box.width)) / 2;
    // A figure that takes one digit more stops there, and the line facing it has the rest.
    var stop = leftRoom.align.away ? l.box.left + leftRoom.width / l.scale : middle;
    var short = stop < middle;
    if (short) middle = stop;
    var meet = Math.max(middle, pair.reach);
    // A centred left line reaches the meeting point with half its width, so it has twice the room
    // from its anchor; one growing rightwards has the run from its drawn left edge.
    var leftReach = l.at != null ? 2 * (meet - l.gap - l.at) : meet - l.gap - l.box.left;
    if (!short) leftRoom.width = Math.max(svgFitWidths[left.id], Math.min(leftRoom.width, leftReach * l.scale));
    if (pair.reach < middle) {
      var rightRoom = svgFitRoom[pair.right.id];
      rightRoom.width = Math.max(svgFitWidths[pair.right.id], Math.min(rightRoom.width, (pair.at - r.gap - middle) * (pair.centred ? 2 : 1) * r.scale));
    }
  }
  // THE ROOM BELOW EACH LINE, once every line's width is settled (#3652): what is drawn below a
  // line bounds it across the whole run its block may fill, and a bound line below fills its own.
  var spans = svgFillSpans(pending);
  // A tilted line's width is settled last, against the runs the others fill (#3667): every run as
  // it stood, so the answer does not hang on the order the lines are read in.
  var sloped = pending.filter(function (one) { return one.run && one.tilted; });
  for (var t = 0; t < sloped.length; t++) svgSlopeRoom(sloped[t], pending);
  if (sloped.length) spans = svgFillSpans(pending);
  for (var q = 0; q < pending.length; q++) {
    var pe = pending[q];
    if (pe.drawnRoom) {
      // A TURNED line wraps across what is drawn round it, in its own frame (svgTurned).
      var turnedDrawn = svgTurned(pe.el) ? svgTurnedRoomHeight(pe.el, svgTurnedRect(pe.drawnRoom, pe.el), nodes, pe.local, pending) : null;
      pe.room.height = turnedDrawn != null ? turnedDrawn : Math.max(pe.box.height * pe.scale, (svgFitCeiling(pe.el, pe.drawnRoom, svgPanelTopPad(pe.drawnRoom, nodes), spans, nodes) - pe.box.top) * pe.scale);
      pe.room.top = pe.el.getBBox ? pe.el.getBBox().y : 0;
    } else svgRoomHeight(pe, spans, nodes, pending);
  }
  // Put each value back in the shape it was in - the drawn LINES where the value is the drawn
  // one, so a block skipped by the ladder is not left flattened (measureSvgBudgets says why).
  for (var b = 0; b < nodes.length; b++) {
    if (!swapped[b]) continue;
    if (live[b] === svgFitDrawn[nodes[b].id]) svgShowDrawn(nodes[b], live[b]);
    else nodes[b].textContent = live[b];
  }
}

/** THE LINES AN OPERATOR BROKE ON PURPOSE (#1977, owner: "preserve intentional line breaks
 *  while retaining the existing wrapping, fitting and shrinking rules"). A Sheet cell or a typed
 *  value holding "Doors open at 19:00" over "Tickets at the door" means two lines, and reading it
 *  as words reflowed them into one paragraph on air with nothing reporting it.
 *
 *  Each break is a HARD line boundary; the ladder then wraps, fits and shrinks within and across
 *  those lines exactly as before. A value with no break answers [value], untouched, so it takes
 *  the very same path it always did. So does the DRAWN value: a hand-written file may carry a
 *  newline inside its own text that SVG shows as a space, and the artwork at rest stays the
 *  artwork - unless the file states its breaks, line by line, as a Photoshop file's do. Blank lines fold into the break around them, since an empty tspan carries no glyph
 *  for its dy to move and would be lost anyway. */
function svgHardLines(el, value) {
  var text = String(value);
  // A PLACED line is one HTML line with a width alone, and never wraps (§6b).
  if (!/[\r\n]/.test(text) || svgFitPlaced(el)) return [value];
  if (value === svgFitDrawn[el.id] && !(svgFitLines[el.id] && svgFitLines[el.id].breaks)) return [value];
  var parts = text.split(/\r\n?|\n/);
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i].replace(/^\s+|\s+$/g, '');
    if (part) out.push(part);
  }
  return out.length > 1 ? out : [value];
}

/** Break a value into at most "max" lines no wider than "budget", at the current size. A word
 *  longer than the budget stays whole and simply overflows - the shrink answers that. This greedy
 *  fill decides HOW MANY lines; where they break is evened out once the ladder has settled
 *  (svgEvenOut).
 *
 *  An operator's own break always starts a line (svgHardLines), and a soft wrap is taken only
 *  while the lines still to come keep one line each inside "max". Which lines start at a hard
 *  break is said in lines.breaks, by index, for svgPaintLines to stamp. */
function svgWrapLines(el, value, budget, max) {
  var paras = svgHardLines(el, value);
  var lines = [];
  lines.breaks = {};
  for (var p = 0; p < paras.length; p++) {
    var words = paras[p].split(/\s+/);
    var later = paras.length - 1 - p;
    var line = '';
    if (p > 0) lines.breaks[lines.length] = true;
    for (var i = 0; i < words.length; i++) {
      var next = line ? line + ' ' + words[i] : words[i];
      el.textContent = next;
      if (line && el.getComputedTextLength() > budget && lines.length + 1 + later < max) {
        lines.push(line);
        line = words[i];
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** EVEN OUT A SETTLED BLOCK, once, after the ladder: the size, the line count and the overflow
 *  report are decided by then and the breaks cannot move any of them (svgBalanceLines). Run
 *  once rather than inside every trial of the size search, because it measures every word.
 *
 *  Not for the DRAWN value: evening it out would change the artwork at rest, before anybody typed
 *  anything (the corpus's multi-line quiz board, whose question the designer broke after its
 *  first clause). Compared word for word, since a repainted block reads back single-spaced.
 *  And not where a growth rule widened the panel for this line: the panel grew to hold the
 *  first line, and narrower lines would leave the width it was given standing empty. */
function svgEvenOut(el, value, budget, size, lineHeight, room) {
  var painted = el.querySelectorAll('tspan[data-noacg-line]');
  if (painted.length < 2 || svgFitOver[el.id] || (svgFitExtra[el.id] || 0) > 0) return;
  var words = function (s) { return String(s).split(/\s+/).filter(Boolean).join(' '); };
  if (words(value) === words(svgFitDrawn[el.id])) return;
  // An operator's hard break is a wall the balance never moves a word across: each run of lines
  // between two breaks is evened out on its own, keeping its own line count.
  var runs = [[]];
  var measured = false;
  for (var i = 0; i < painted.length; i++) {
    if (i && svgLineBreaks(painted[i])) runs.push([]);
    var run = runs[runs.length - 1];
    run.push(painted[i].textContent);
    if (run.length > 1) measured = true;
  }
  // A block whose every run is one line has nothing to even out, and stands as painted.
  if (!measured) return;
  var even = [];
  even.breaks = {};
  for (var r = 0; r < runs.length; r++) {
    if (r) even.breaks[even.length] = true;
    var balanced = runs[r].length > 1 ? svgBalanceLines(el, runs[r], budget) : runs[r];
    for (var b = 0; b < balanced.length; b++) even.push(balanced[b]);
  }
  // Measuring writes over the block, so it is painted again whatever the answer.
  svgPaintLines(el, even, size, lineHeight, room);
}

/** Does this painted line start at an operator's own break? (svgPaintLines stamps it.) */
function svgLineBreaks(line) {
  return line.getAttribute('data-noacg-line') === 'break';
}

/** EVEN LINES, NOT A FULL ONE OVER A STRANDED WORD (issue #778). A greedy fill puts whatever is
 *  left on the last line, so a question just over one line long aired as a full line over "made
 *  of?", which reads as a layout mistake. This keeps the greedy LINE COUNT and moves the breaks
 *  so the lines come out as close to equal as the words allow - what CSS text-wrap: balance does
 *  for HTML, which SVG text cannot use because SVG lays out no lines of its own.
 *
 *  Nothing the ladder decides can move: only lines that already fit are balanced, the count is
 *  the same, and no line gets wider than the greedy fill's widest - so the size, the height and
 *  the overflow report are what the greedy fill would have given. Word widths are measured once,
 *  and the answer is measured again whole: a line that comes out over the budget (kerning across
 *  a space the sum missed) keeps the greedy lines instead. */
function svgBalanceLines(el, lines, budget) {
  var measure = function (s) { el.textContent = s; return el.getComputedTextLength(); };
  var greedyWidest = 0;
  for (var g = 0; g < lines.length; g++) {
    var gw = measure(lines[g]);
    if (gw > budget + 0.5) return lines;        // already over: the shrink owns this, not the breaks
    if (gw > greedyWidest) greedyWidest = gw;
  }
  var words = lines.join(' ').split(' ');
  var widths = [];
  for (var i = 0; i < words.length; i++) widths.push(measure(words[i]));
  var space = measure(words[0] + ' ' + words[1]) - widths[0] - widths[1];
  var n = words.length;
  var k = lines.length;
  var start = [0];
  for (var s = 0; s < n; s++) start.push(start[s] + widths[s]);
  // Words a..b-1 set as one line.
  var span = function (a, b) { return start[b] - start[a] + space * (b - a - 1); };
  // THE MOST EVEN k LINES: the split with the smallest sum of squared widths, which for a fixed
  // total is the one whose lines are closest to equal. No line may be wider than the greedy
  // fill's widest, so nothing the ladder measured can grow. cost[j][i]: the first i words on j
  // lines; from[j][i]: where that split's last line starts.
  var cost = [[0]];
  var from = [[0]];
  for (var j = 1; j <= k; j++) {
    cost.push([]);
    from.push([]);
    for (i = 0; i <= n; i++) {
      cost[j][i] = Infinity;
      // From a one-word last line backwards, only as far as one line can reach.
      for (var a = i - 1; a >= j - 1; a--) {
        var w = span(a, i);
        if (w > greedyWidest + 0.5) break;
        if (!(cost[j - 1][a] < Infinity)) continue;
        if (cost[j - 1][a] + w * w < cost[j][i]) { cost[j][i] = cost[j - 1][a] + w * w; from[j][i] = a; }
      }
    }
  }
  if (!(cost[k][n] < Infinity)) return lines;
  var even = [];
  for (var line = k, end = n; line > 0; line--) {
    var begin = from[line][end];
    var row = words.slice(begin, end).join(' ');
    if (measure(row) > budget + 0.5) return lines;
    even.unshift(row);
    end = begin;
  }
  return even;
}

/** IS THIS NODE A BLOCK OF LINES - one value spread over several tspans?
 *
 *  True for the lines this runtime paints, and true for the DESIGNER'S own stacked lines, which
 *  the import stamps with the same attribute the moment they read as one wrapping field
 *  (assets/svgImport.ts markWrappedBlock). One stamp, so a block measures and reads back the
 *  same way before its first update() and after it.
 *
 *  False for the tspans a kerned headline is written as: those are RUNS of one line, they carry
 *  no stamp, and every measurement of them is the line's own - the whole advance, read straight
 *  off the text node. */
function svgWrappedBlock(el) {
  var kids = el.children;
  return !!(kids.length && kids[0].hasAttribute && kids[0].hasAttribute('data-noacg-line'));
}

/** THE VALUE A BOUND NODE HOLDS RIGHT NOW.
 *
 *  A BLOCK holds it as one tspan per line, and textContent concatenates those with nothing
 *  between them - so re-reading it that way loses one space per break, and the next pass fits a
 *  different value than the one the operator typed ("Ada Lovelace" comes back as "AdaLovelace").
 *  The lines are stamped, so they are read back as the value they were made from. Anything else -
 *  a plain line, or a kerned line's runs - is its own textContent, untouched. */
function svgFitValue(el) {
  if (!svgWrappedBlock(el)) return el.textContent;
  // A line that starts at an operator's break reads back as that break (#1977), so the next pass
  // fits the value that was typed rather than a paragraph made of it.
  var kids = el.children;
  var value = kids[0].textContent;
  for (var i = 1; i < kids.length; i++) value += (svgLineBreaks(kids[i]) ? '\n' : ' ') + kids[i].textContent;
  return value;
}

/** Paint a wrapped value as tspans on the node's own x, stepping down by the line height - in
 *  ems, the designer's where they drew one (svgLineHeight). One line is written as plain text,
 *  so a graphic that neither wraps nor moves emits nothing new. */
function svgPaintLines(el, lines, size, lineHeight, room) {
  var lh = lineHeight > 0 ? lineHeight : SVG_LINE_HEIGHT;
  // A ONE-LINE VALUE STILL NEEDS A TSPAN WHEN IT HAS TO MOVE. The vertical snap rides the first
  // line's dy exactly as the rise does, and plain text has no dy to ride - so a single line that
  // is being centred in its box is painted as one marked tspan instead. Everything else is
  // written as text, which is what keeps a graphic that neither wraps nor snaps byte-identical
  // to the artwork the designer exported.
  if (lines.length < 2 && !svgSnapY(room)) { el.textContent = lines[0] || ''; return; }
  // EVERY LINE RESTARTS AT THE TEXT'S OWN X, and a layer with no x attribute starts at 0 -
  // which is SVG's own default and exactly where Illustrator puts it, since Illustrator writes
  // the position in the element's TRANSFORM instead. Left off, a tspan continues from wherever
  // the previous one ended and the wrap paints a staircase running out of the panel.
  var breaks = lines.breaks || {};
  el.textContent = '';
  for (var i = 0; i < lines.length; i++) {
    // The namespace comes from the node itself rather than a literal URL: an XML namespace is
    // not a network reference, but the export gate scans emitted code for URLs and cannot tell
    // the two apart - and it is right not to try (pillar 3: emitted code reaches no network).
    var t = document.createElementNS(el.namespaceURI, 'tspan');
    svgStartLine(el, t, i);
    // THE FIRST LINE CARRIES THE BLOCK'S RISE. A wrapped block is painted downward from the
    // drawn baseline, so a block the designer centred in its box slides down as it gains lines
    // and stops being centred. Lifting the first line by the lines it gained puts the block back
    // where it was composed: half a step per gained line for centred text, a whole step for text
    // sitting on the bottom of its box. It rides the first line dy rather than a transform because the
    // editor's entrance reset clears inline styles, and because it is repainted every pass
    // anyway - nothing accumulates.
    // AND THE FIRST LINE ALSO CARRIES THE SNAP - how far the whole block drops to sit on its
    // box's middle (svgSnapY). The rise keeps a growing block where it was composed; the snap
    // says where "composed" is, and the two are one number by the time they reach the dy.
    var rise = i === 0 ? svgSnapY(room) - svgRise(room, lines.length, svgFitLines[el.id]) * size * lh : size * lh;
    t.setAttribute('dy', (rise + (i === 0 ? svgOwnDy(el) : 0)).toFixed(2));
    // MARKED AS OURS, so svgFitValue can read the value back with its spaces intact - and with
    // an operator's breaks, on the lines that start at one.
    t.setAttribute('data-noacg-line', breaks[i] ? 'break' : '');
    t.textContent = lines[i];
    el.appendChild(t);
  }
}

/** Where painted line `i` starts: the text's own x, which SVG reads as 0 where a layer has none. A
 *  part of a text (a bound tspan) with no x of its own follows what stands before it, so its first
 *  line is given none, and the next ones start at the x of the whole text (#778). */
function svgStartLine(el, line, i) {
  var x = el.getAttribute('x');
  if (x === null && el.tagName.toLowerCase() === 'tspan') {
    if (i === 0) return;
    x = el.closest('text').getAttribute('x');
  }
  line.setAttribute('x', x === null ? '0' : x);
}

/** The text's own dy in its units. A line's dy REPLACES it, so the first line carries it too. */
function svgOwnDy(el) {
  var list = el.dy && el.dy.baseVal;
  return list && list.numberOfItems ? list.getItem(0).value : 0;
}

/** HOW FAR A BLOCK OF n LINES HAS TO RISE to stay where it was composed. A block grows downward
 *  from its first baseline, so text drawn in the middle of its box slides down half a step per
 *  gained line and text sitting on the bottom slides a whole step. Top-aligned text was already
 *  composed downward and never moves. A block whose drawn place is kept rises by what it gained over
 *  the lines it was DRAWN on (`drawn`), so a title on two lines at the bottom stands as drawn. */
function svgRise(room, lines, drawn) {
  var v = room && room.align ? room.align.v : 'top';
  // A block held under another line of its stack grows downward, as a top line does (#3641).
  if (lines < 2 || v === 'top' || (room && room.held)) return 0;
  if (v === 'middle') return (lines - 1) / 2;
  return drawn && room.align.kept ? Math.max(0, lines - drawn.length) : lines - 1;
}

/** PUT A CENTRED BLOCK BACK ON ITS BOX'S MIDDLE, once, after the ladder has settled.
 *
 *  The snap svgAlignOf measured says where the DRAWN block had to move to sit on the middle, and
 *  a block the ladder has shrunk is not the drawn block: a smaller face has a shorter ink box
 *  above the same baseline, so the block ends up sitting low. On the owner's quiz board a value
 *  that reached the floor settled 1.5 units below the middle every time - small, and his ruling
 *  is that the text stays centred "so it looks like it's aligned with everything else".
 *
 *  MEASURED AFTER THE SIZE SEARCH, never predicted from it. The correction is a pure
 *  translation, so it cannot change the size or the line count it was measured against, and one
 *  pass is therefore exact rather than the start of an iteration.
 *
 *  The correction rides the first line's dy. A line drawn exactly on its box's middle is painted as
 *  plain text (svgPaintLines, so a graphic that neither wraps nor snaps stays byte-identical to the
 *  artwork the designer exported) and has none, so once a value has shrunk it, its text moves into
 *  one marked line (#778): it stood up to 6 units low before. At its drawn size it stays plain. */
function svgRecentre(el, room) {
  var align = room && room.align;
  if (!align || align.v !== 'middle' || align.boxCy == null || !el.getBBox) return;
  // Nor one held under another line of its stack: its wrapped block grows downward (svgRise).
  var marked = el.querySelectorAll('tspan[data-noacg-line]');
  if (room.held && marked.length > 1) return;
  var first = marked[0];
  if (!first && !(parseFloat(getComputedStyle(el).fontSize) < svgFitSizes[el.id] - 0.01)) return;
  var bb = el.getBBox();
  var off = align.boxCy - (bb.y + bb.height / 2);
  if (Math.abs(off) < 0.5) return;
  if (!first) {
    first = document.createElementNS(el.namespaceURI, 'tspan');
    svgStartLine(el, first, 0);
    first.setAttribute('dy', String(svgOwnDy(el)));
    first.setAttribute('data-noacg-line', '');
    first.textContent = el.textContent;
    // A squeeze is set on the lines of a block (svgSqueeze), so it moves in with the text.
    ['textLength', 'lengthAdjust'].forEach(function (name) {
      if (el.hasAttribute(name)) first.setAttribute(name, el.getAttribute(name));
      el.removeAttribute(name);
    });
    el.textContent = '';
    el.appendChild(first);
  }
  first.setAttribute('dy', ((parseFloat(first.getAttribute('dy')) || 0) + off).toFixed(2));
}

/** KEEP A WRAPPED BLOCK OFF WHAT IS DRAWN UNDER IT (#3812), once, after the ladder has settled.
 *
 *  A block that grows downward hangs from the drawn first BASELINE, and smaller type stands less
 *  high above it. So a block shrunk to exactly the height of its room starts below the room's top
 *  and ends below its floor by the same amount: a 110-unit title set on two smaller lines came
 *  down 22 units into the subtitle under it. The ladder checks the block's height, so the block
 *  fits; it only has to be lifted by what it stands past the floor, and never above the room's
 *  top. Where the panel grows for the block, the floor is where the block ends once it has. A
 *  block that does not reach what is drawn under it keeps its baseline (`svgFitUnder`, the drawn
 *  gap): it is lifted off what it would land on, and no further. With nothing drawn under it the
 *  floor is its box's own margin, and a block that fills its room would hang past it (#778). */
function svgKeepFloor(el, room) {
  // A block that rises (svgRise) keeps its own middle or bottom.
  if (!el.getBBox || svgRise(room, 2)) return;
  var marked = el.querySelectorAll('tspan[data-noacg-line]');
  if (marked.length < 2) return;
  var bb = el.getBBox();
  var past = bb.y - room.top - Math.max(0, room.height - bb.height) - (svgFitUnder[el.id] || 0);
  if (past < 0.5) return;
  marked[0].setAttribute('dy', ((parseFloat(marked[0].getAttribute('dy')) || 0) - past).toFixed(2));
}

/** WORDS IN A SCORE'S PLACE STAY ON THE PICTURE: a score turned to fill rightwards (svgFigureTurn)
 *  may stand near the edge of the frame, and a value too long for it ends there, not past it. */
function svgKeepFrame(el, room) {
  if (!svgFitOver[el.id] || !room.align || !room.align.away || room.align.h !== 'start') return;
  var past = (el.getBoundingClientRect().right - svgFrameOf(el).right) / svgFrameScale(el);
  if (!(past > 0)) return;
  [el].concat([].slice.call(el.children)).forEach(function (node) {
    if (node.hasAttribute('x')) node.setAttribute('x', (parseFloat(node.getAttribute('x')) - past).toFixed(2));
  });
}

/** Write the anchor svgAlignOf worked out, in the artwork's own coordinates so it survives
 *  whatever rotation the layer carries. Idempotent, and silent for a line that is already
 *  anchored where SVG's default puts it. */
function svgApplyAnchor(el, room) {
  var align = room && room.align;
  // A start-anchored line has an anchor only when the author DECLARED it (svgAlignOf), which is
  // the one time a line that fills rightwards has to be moved - onto the box's left inside edge
  // - or told so, over a stated middle the author overrode.
  if (!align || align.anchor == null) return;
  if (el.getAttribute('text-anchor') !== align.h) el.setAttribute('text-anchor', align.h);
  // A class or a style naming the anchor outranks the attribute, and the line would hang off its x.
  if (getComputedStyle(el).textAnchor !== align.h) el.style.textAnchor = align.h;
  // The anchor is measured at rest, and a panel that grew ONE way has moved its box since - so
  // the anchor travels with it (svgFitShift). Still one measurement rather than an iteration:
  // the growth is applied once per pass, before the fit, so this is arithmetic on a settled
  // number rather than a budget read off wherever the text happens to be standing.
  var x = (align.anchor + (svgFitShift[el.id] || 0)).toFixed(2);
  if (el.getAttribute('x') !== x) el.setAttribute('x', x);
}

/** The widest of a block's lines, which is what has to fit the budget. Anything that is not a
 *  block - a placed line, a plain line, a kerned line's runs - measures as one line, because it
 *  IS one: summing a kerned headline's runs is the correct answer for it and taking the widest
 *  would report a fraction of the line as its width. */
function svgBlockWidth(el) {
  if (svgFitPlaced(el) || !svgWrappedBlock(el)) return svgTextWidth(el);
  var widest = 0;
  for (var i = 0; i < el.children.length; i++) {
    var w = el.children[i].getComputedTextLength();
    if (w > widest) widest = w;
  }
  return widest;
}

/** PAINT A VALUE AT ONE SIZE, on as many lines as the room holds there, and say how it came out:
 *  its widest line, whether it stands taller than the ceiling, and the most lines the
 *  room could have held. The size search (fitSvgText) asks this of every size it tries. */
function svgPaintAt(el, value, size, budget, ceiling, lineHeight, room, hard, oneLine) {
  svgSetSize(el, size === svgFitSizes[el.id] ? '' : size.toFixed(2) + 'px');
  // HOW MANY LINES THE ROOM COULD HOLD - an upper bound the measured check below prunes,
  // never the answer on its own. A block of n lines is (n-1) line STEPS plus one line's own
  // box, not n steps: counting it as n steps loses the last line of every block that fills
  // its room, which is exactly the block a designer drew to fill it. The question drawn on
  // three lines was offered two, so it shrank to fit a room it already fitted.
  var most = oneLine ? 1 : Math.max(1, 1 + Math.floor((ceiling - size) / (size * lineHeight)));
  // HEIGHT IS CHECKED, NOT CALCULATED, and a block that does not fit loses a LINE rather
  // than keeping one that prints through the layer below it. A wrapped block starts at the
  // first line's baseline and grows down, so the line count is arithmetic with an ascender
  // and a descender in it; measuring the painted block is exact. Falling back through the
  // counts is what guarantees the last line stays inside the shape it was drawn in - at the
  // floor this settles on one long line, which overruns sideways where somebody can see it
  // rather than over somebody else's artwork.
  var tall = false;
  for (var n = Math.max(most, hard); n >= hard; n--) {
    svgPaintLines(el, n > 1 ? svgWrapLines(el, value, budget, n) : [value], size, lineHeight, room);
    // THE BLOCK'S OWN HEIGHT against the room, rather than where its bottom lands. The two
    // were the same answer while every block grew downward from its drawn line; a block that
    // rises to stay centred (svgRise) has a bottom that no longer moves with its height, and
    // the room it is being checked against is symmetric about the drawn line.
    tall = ceiling > 0 && !!el.getBBox && el.getBBox().height > ceiling + 0.5;
    if (!tall) break;
  }
  return { width: svgBlockWidth(el), tall: tall, most: most };
}

// THE LADDER (owner-ruled 2026-08-23): fill the panel, then wrap inside the height the design
// already has, then shrink to the readability floor, then say so. The artwork is never
// reshaped to make copy fit - a panel grows only where the author opted into it (stretchSvgPanel
// below), and past the floor the value is reported as too long rather than clipped.
function fitSvgText() {
  // A LINE THAT HAS FINALLY GOT A BOX IS MEASURED HERE, AT REST, BEFORE ANY PANEL GROWS. Both
  // passes run together because the room is measured against the budgets, and both run BEFORE
  // growSvgLayout for the reason refitSvgText gives: measured while a panel is still grown from
  // the last pass, the room already contains the grant that svgFitExtra is about to add to it,
  // and the same value would be fitted against its budget twice over. One re-measure for the
  // pass, never one per line, and only while a line that is owed one can actually take it -
  // otherwise a board with a state that is off in its default look (which is every quiz board)
  // would pay for a full re-measure on every single update() and settle nothing.
  if (svgFitDue(null, true)) svgRestAndMeasure();
  if (typeof growSvgLayout === 'function') growSvgLayout();
  var nodes = svgFitNodes();
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    var room = svgFitRoom[el.id];
    // NOTHING IS FITTED AGAINST A MEASUREMENT NOBODY CAN TAKE. Two ways to be in that state and
    // they are the same rule: no room recorded yet, or a room recorded when this line was last
    // on screen and it is not on screen now - a drawn state that has been shown once keeps its
    // room, and running the ladder on it while it is hidden measures every width as zero, so the
    // value would be painted as one whole line at the drawn size and air that way on the next
    // reveal. Owed instead, and the reveal pays it.
    if (!room || !svgFitLaidOut(el)) { svgFitOwed[el.id] = svgFitOwed[el.id] || (room ? 'fit' : 'measure'); continue; }
    svgFitOwed[el.id] = false;
    svgSetSize(el, '');                         // back to the drawn size before measuring
    svgUnsqueeze(el);                           // …and out of any previous pass's squeeze
    svgApplyAnchor(el, room);                   // before any line is painted: a tspan reads it
    var budget = room.width + (svgFitExtra[el.id] || 0);
    var drawnSize = svgFitSizes[el.id];
    var value = svgFitValue(el);
    svgFitOver[el.id] = false;
    if (!(budget > 0) || !(drawnSize > 0)) continue;

    var size = drawnSize;
    var floor = drawnSize * SVG_FIT_FLOOR;
    var hardFloor = drawnSize * SVG_FIT_HARD_FLOOR;
    var lineHeight = svgLineHeight(el);         // the designer's leading, or the house 1.2
    // An operator's breaks are a floor on the count (svgHardLines): a block that cannot hold them
    // at a size is TALL there, and the size comes down as it does for any tall block. Past the 30%
    // floor it keeps its lines and is reported too long, as an unbroken word is.
    var hard = svgHardLines(el, value).length;
    // WHERE A GROWING PANEL PUTS ITS CEILING. Sideways, growth is more BUDGET (above). Downwards
    // it is not a budget at all - it is somewhere to WRAP into, so it raises the ceiling this
    // block may fill and the panel is then grown to whatever the settled block actually needed
    // (growSvgHeights below). The ceiling is the MAXIMUM the rule could ever give, measured at
    // rest, so the wrap never chases a height that is itself still moving.
    var ceiling = room.height + (svgFitExtraH[el.id] || 0);
    // KEPT ON ONE LINE where the author said so (NOACG_LAYOUT.lines `wrap: false`, the mapping
    // step's "stays on one line"): a long value fills sideways and then gets smaller, never
    // wraps - not even into two smaller lines inside its drawn height. An operator's own line
    // breaks are still kept (`hard`).
    var saidWrap = svgSaidAlign(el.id);
    var oneLine = !!(saidWrap && saidWrap.wrap === false);
    // WRAP AND SHRINK TOGETHER. How many lines fit is a function of the SIZE - the quiz board's
    // 112px panel holds one line of 44px type and three of 24px - so every pass re-asks. While
    // more lines are still reachable the size comes down in small steps, because the next step
    // may buy a whole line rather than a few pixels of width; once the block can only ever be
    // one line, the exact ratio settles it in one move.
    // THE LAST THREE RUNGS, IN THE OWNER'S ORDER (2026-09-05, correcting the same day's first
    // attempt). Shrink to the REPORTING floor; condense a little, never past legibility; and only
    // if that still will not fit, shrink further. Two attempts, because the third rung must not
    // be reached by anything the second can hold - condensing to 70% fills the panel the designer
    // drew, where shrinking on past it leaves the growth unspent (measured: 16px of a lower
    // third's grown banner standing empty).
    var paintAt = function (at) { return svgPaintAt(el, value, at, budget, ceiling, lineHeight, room, hard, oneLine); };
    var fits = function (drawn) { return drawn.width <= budget + 0.5 && !drawn.tall; };
    var tooBig = 0;                             // the smallest size tried that did not hold the value
    for (var attempt = 0; attempt < 2; attempt++) {
      var stopAt = attempt === 0 ? floor : hardFloor;
      for (var pass = 0; pass < 8; pass++) {
      var set = paintAt(size);
      if (fits(set)) break;
      // TWO FLOORS, AND THEY ANSWER DIFFERENT QUESTIONS (owner ruling, 2026-09-05).
      //
      // 55% is where the value is REPORTED as too long - the operator's warning, unchanged, and
      // the moment the design stops being able to hold the copy at a size anyone would have
      // chosen. It used to be where shrinking STOPPED as well, and everything past it was spent
      // condensing the glyphs instead. That is the one thing the owner ruled out: "the text
      // should never grow on top of each other or get so dense that it's impossible to read".
      //
      // The same sentence says what IS acceptable - "if it becomes too small, then that's the
      // user's own fault" - so where condensing cannot hold a value legibly, the type SHRINKS on
      // past this floor instead (the second attempt, below the loop). Scaling leaves every
      // letterform the shape the designer chose; condensing is what turns words into a texture.
      //
      // Both of those keep the OLDER ruling (2026-08-26, nothing paints outside its panel) intact.
      // Measured while getting this wrong twice in one day: condensing without a floor smeared the
      // owner's question into grey texture, and flooring the condensing WITHOUT the second attempt
      // stood a corpus endboard's sign-off 354px outside its plate.
      if (size <= floor + 0.01) svgFitOver[el.id] = true;
      if (size <= stopAt + 0.01) break;
      tooBig = size;
      // COULD A SMALLER SIZE STILL BUY A LINE? Counted the SAME WAY as svgPaintAt counts, or the
      // two disagree by one and the ladder takes the width-ratio jump past the very size at
      // which the extra line would have fitted.
      var atFloor = oneLine ? 1 : Math.max(1, 1 + Math.floor((ceiling - stopAt) / (stopAt * lineHeight)));
      var canGrowLines = atFloor > set.most;
      var ratio = set.width > budget ? budget / set.width : 0.94;
      size = Math.max(stopAt, canGrowLines || set.tall ? size * 0.9 : size * ratio);
    }
    // THE LARGEST SIZE THAT HOLDS THE VALUE, to a fiftieth, not the first one the steps landed on (#778). They
    // are coarse: a tenth at a time while a line may still be won, and once none can be, the ratio
    // of the widest line, which overshoots a wrapped block because a smaller face moves words off
    // that line as well. So the gap between the size that fitted and the last one that did not is
    // halved until it is under a fiftieth. Where the room holds one line, a full one is exact.
    if (tooBig && fits(set) && !(set.most < 2 && set.width > budget * 0.98)) {
      var tried = size;
      while (tooBig > size * 1.02) {
        tried = (size + tooBig) / 2;
        if (fits(paintAt(tried))) size = tried; else tooBig = tried;
      }
      if (tried !== size) set = paintAt(size);
    }
    // Fitted without needing the last rungs at all - much the commonest case, and untouched.
    if (!svgFitOver[el.id]) break;
    // CONDENSE, bounded by legibility (svgSqueeze). Where that is enough the block fills the room
    // the design gave it, and the ladder is done. Condensing narrows a block and cannot make it
    // shorter, so a block too tall for its operator's own lines goes straight on to spend size.
    if (attempt === 0 && set.tall && hard > 1) continue;
    svgSqueeze(el, budget);
    if (svgBlockWidth(el) <= budget + 0.5 && !(set.tall && hard > 1)) break;
    // Not enough, and the alternative to shrinking further is words standing outside the panel.
    // Take the condensing off and let the second attempt spend size instead.
    if (attempt === 0) svgUnsqueeze(el);
    }
    // The ladder has settled, so where the block actually STANDS can be measured rather than
    // predicted - and a block that is centred in its box goes back onto the middle.
    svgEvenOut(el, value, budget, size, lineHeight, room);
    svgRecentre(el, room);
    svgKeepFloor(el, room);
    svgKeepFrame(el, room);
    // SMALLER THAN ANYONE CAN READ IS TOO LONG TOO, however large the type was drawn: a value the
    // fit had to shrink below the smallest size (SVG_FIT_SMALLEST, at the end) is reported.
    var type = parseFloat(getComputedStyle(el).fontSize);
    if (type < drawnSize - 0.05 && svgPaintedPx(el, type) < SVG_FIT_SMALLEST - 0.05) svgFitOver[el.id] = true;
    el.classList.toggle('__PREFIX__-overflow', !!svgFitOver[el.id]);
  }
  if (typeof growSvgHeights === 'function') growSvgHeights();
}

/**
 * WHICH VALUES ARE TOO LONG FOR THIS GRAPHIC - the field ids whose copy could not be made to
 * fit even at the floor, after filling the panel and using every line the design has room for.
 * The artwork is never reshaped and the copy is never cut to hide it (owner ruling 2026-08-23),
 * so this is how an operator surface can say so before the graphic goes to air. A value over the
 * character limit the author set for its line (NOACG_LAYOUT.lines `max`) is named here as well.
 */
function noacgTextOverflow() {
  var out = [];
  for (var id in svgFitOver) if (svgFitOver[id]) out.push(id);
  var said = (typeof NOACG_LAYOUT === 'object' && NOACG_LAYOUT && NOACG_LAYOUT.lines) || [];
  for (var i = 0; i < said.length; i++) if (!svgFitOver[said[i].el] && svgPastLimit(said[i])) out.push(said[i].el);
  return out;
}

/** Does this line hold more characters than the author allowed it? Asked of the value, never of the
 *  fit, so it answers for a line nobody can see yet. */
function svgPastLimit(said) {
  var el = said.max > 0 ? document.getElementById(said.el) : null;
  if (!el) return false;
  // A character outside the basic plane (an emoji) is two units and one character.
  return svgFitValue(el).trim().replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '-').length > said.max;
}

// THE ALIGNMENT IS READ IN THE FACE ON SCREEN, AND READ AGAIN WHEN THE FACE CHANGES. The first
// pass runs before a bundled @font-face has loaded, so it measures the drawn line in a fallback
// of another width: the classroom show intro's centred title, start-anchored and 653 units wide
// in Oswald, measured far wider in Linux's default face, read as 'end' - and svgApplyAnchor then
// wrote that 'end' onto the node, so the title sat right of centre on air for good once Oswald
// arrived. So every re-measure reads the alignment again, off COPIES OF THE LINES AS DRAWN
// (kept from before any pass wrote over them) stood in the lines' places for the reading - a
// line's own node carries the last pass's anchor, and a kerned headline's per-glyph runs are
// flattened by the first fit, so neither could be put back by resetting an attribute or two.
// Every copy stands in at once, so each line is read against the whole design at rest, as the
// first pass reads it; a block is repainted on its drawn lines, as that pass has it. A line with
// no box keeps its answer, since nothing could be read in its place.
function svgRereadAlign() {
  var nodes = svgFitNodes();
  var swaps = [];
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    if (svgFitPlaced(el)) continue;
    var drawn = svgFitPose[el.id];
    if (!drawn) { svgFitPose[el.id] = el.cloneNode(true); continue; }   // the first pass reads el itself
    if (!svgFitLaidOut(el) || !el.parentNode) continue;
    var copy = drawn.cloneNode(true);
    el.parentNode.replaceChild(copy, el);
    if (svgFitLines[el.id] && svgFitDrawn[el.id] != null) svgShowDrawn(copy, svgFitDrawn[el.id]);
    swaps.push({ el: el, copy: copy });
  }
  for (var j = 0; j < swaps.length; j++) {
    var s = swaps[j];
    if (!svgFitLaidOut(s.copy)) continue;
    delete svgFitAlign[s.el.id];
    svgAlignOf(s.copy, svgFitPanel(s.copy));
  }
  for (var k = 0; k < swaps.length; k++) {
    var line = swaps[k].el;
    swaps[k].copy.parentNode.replaceChild(line, swaps[k].copy);
    // An answer with NO anchor writes nothing (svgApplyAnchor), so the one the last pass wrote
    // would stand: the line takes its drawn x and text-anchor back instead.
    if (svgFitAlign[line.id] && svgFitAlign[line.id].anchor == null) {
      var names = ['x', 'text-anchor'];
      for (var n = 0; n < names.length; n++) {
        var was = svgFitPose[line.id].getAttribute(names[n]);
        if (was == null) line.removeAttribute(names[n]);
        else line.setAttribute(names[n], was);
      }
      line.style.textAnchor = svgFitPose[line.id].style.textAnchor;
    } else if (svgFitAlign[line.id] && svgFitAlign[line.id].away && line.hasAttribute('x')) {
      line.setAttribute('x', svgFitAlign[line.id].anchor.toFixed(2));   // svgKeepFrame may have moved it
    }
  }
}

// THE ROOM IS THE DESIGN'S, NEVER THE LAST PASS'S. A re-measure has to start from the artwork
// AT REST: measured while a panel is still grown from the previous pass, the room reads as
// bigger than the designer drew, the block looks like it already fits, and the growth is
// quietly dropped - the same fit answering the same value differently on its second run. That
// is the one thing this may not do (docs/SVG_IMPORT_PLAN.md §6c), so every re-measure rests
// first and the pass is a pure function of the value and the design.
//
// A DRAWN LOOK THAT IS SHOWING IS NOT AT REST EITHER. At load every look is off, and the room is
// measured without them; a graphic measured later, because it loaded hidden or a face landed
// late, read a revealed answer or a cloud's words as its neighbours and gave its title less room.
// So the lines outside the looks are measured with the looks off. A line inside one can only be
// measured while it shows, so everything is measured as it stands first.
//
// A ROW'S OWN PLATE IS THE OTHER WAY ROUND: a look, so it is off until its row has text, and yet
// part of the board as drawn (`data-noacg-at-rest`). Measured without it, an answer found no plate
// under it, took one line's height and the room up to whatever was drawn next, and ran over the
// answer beside it (#4183). So every plate shows while the room is read, its row in use or not.
function svgRestAndMeasure() {
  if (typeof svgLayoutRest === 'function') svgLayoutRest();
  var off = [].slice.call(document.querySelectorAll('.__PREFIX__-art [data-noacg-at-rest]:not(.__PREFIX__-on)'));
  off.forEach(function (plate) { plate.classList.add('__PREFIX__-on'); });
  svgMeasure();
  var looks = [].slice.call(document.querySelectorAll('.__PREFIX__-art .__PREFIX__-look.__PREFIX__-on:not([data-noacg-at-rest])'));
  if (looks.length) {
    var owed = svgFitOwed;
    svgFitOwed = {};
    looks.forEach(function (look) { look.classList.remove('__PREFIX__-on'); });
    svgMeasure();
    looks.forEach(function (look) { look.classList.add('__PREFIX__-on'); });
    svgFitOwed = owed;                          // a line inside a look keeps what it was owed
  }
  off.forEach(function (plate) { plate.classList.remove('__PREFIX__-on'); });
}
function svgMeasure() {
  measureSvgBudgets();
  svgRereadAlign();                             // after the budgets: it reads the drawn type size
  measureSvgRoom();
}
function refitSvgText() {
  svgRestAndMeasure();
  fitSvgText();
}
