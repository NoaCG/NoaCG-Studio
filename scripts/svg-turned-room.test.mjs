// gate: factory
// needs: browser
// guards: src/templates/importedDesign/runtime/svgFit.js, src/templates/importedDesign/svg.ts
//
// A TURNED LINE'S ROOM IS READ IN ITS OWN FRAME (#1144, #3598), AND A WRAPPED LINE'S ROOM BELOW IS
// SEARCHED UNDER THE RUN ITS BLOCK FILLS (#3652).
//
// A strip label reading bottom to top wraps ACROSS the strip, so its room is the strip's width
// less the margins the designer drew, never the strip's length. And only what is RENDERED bounds
// that room: a shape in <defs> answers getBBox like any other, and must not collapse it. Its
// length runs ALONG the strip, so a start-anchored label fills the strip before it wraps.
//
//   node --test scripts/svg-turned-room.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { LADDER_VALUES } from './ladder-values.mjs';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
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
};
let FIT = readFileSync(root('src/templates/importedDesign/runtime/svgFit.js'), 'utf8').replace(/\r\n/g, '\n');
for (const [name, value] of Object.entries(TOKENS)) FIT = FIT.split(`__${name}__`).join(value);
assert.equal(/__[A-Z][A-Z0-9_]*__/.exec(FIT), null, 'every runtime token is filled');

// The strip is 120 wide and 1000 long; the label is turned a quarter turn, so its own "down" is the
// screen's right. Drawn against the strip's left edge, it keeps that small margin mirrored on its
// right, so the ceiling, not the centring, decides its room.
const page = (defs, extra = '', strip = true, turn = 'matrix(0 -1 1 0 30 800)', tall = 1000, anchor = '') => `<!doctype html><html><head><style>
  body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1000px;height:${tall}px}
</style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 ${tall}" font-family="sans-serif" fill="#fff">
  ${defs ? '<defs><rect id="ghost" x="90" y="600" width="20" height="150"/></defs>' : ''}
  ${strip === true ? '<rect id="strip" x="0" y="0" width="120" height="1000" fill="#123"/>' : strip || ''}
  <text id="f1" transform="${turn}" font-size="30"${anchor ? ` text-anchor="${anchor}"` : ''}>RESULTS LIVE</text>
  ${extra}
</svg></div></div></body></html>`;

const browser = await chromium.launch();
test.after(() => browser.close());

async function roomOf(defs, extra, strip, turn, tall = 1000, anchor = '') {
  const p = await browser.newPage({ viewport: { width: 1000, height: tall } });
  await p.setContent(page(defs, extra, strip, turn, tall, anchor));
  await p.addScriptTag({ content: FIT });
  const out = await p.evaluate(() => {
    const el = document.getElementById('f1');
    window.svgRestAndMeasure();
    const room = window.svgFitRoom.f1;
    return { turned: window.svgTurned(el), height: room.height, width: room.width, penned: room.penned, widens: !!room.widens, other: window.svgFitRoom.f2?.width, own: el.getBBox().height, drawn: el.getBBox().width };
  });
  await p.close();
  return out;
}

test('a quarter-turned line wraps across its strip, never along it', async () => {
  const r = await roomOf(false);
  assert.equal(r.turned, true);
  assert.ok(r.height >= r.own, `room ${r.height} holds the line itself (${r.own})`);
  assert.ok(r.height < 120, `room ${r.height} is across the 120-unit strip, not along its length`);
});

test('a shape in <defs> lying where the wrap would go takes none of the room', async () => {
  assert.equal((await roomOf(true)).height, (await roomOf(false)).height);
});

// Drawn 200 units in from the strip's bottom end, with 800 to run to its top: the margin is kept
// mirrored at the top, so the label's room is the 600 between them, measured along the strip.
test('a start-anchored turned line fills the strip\'s length before it wraps', async () => {
  const r = await roomOf(false);
  assert.ok(r.drawn < 300, `the drawn label (${r.drawn}) is far shorter than the strip`);
  assert.ok(Math.abs(r.width - 600) < 2, `room ${r.width} runs along the strip, less its mirrored margin`);
  assert.equal(r.penned, false);
});

// A mark drawn on the strip, on the label's rows, ahead of it: it pens the label half its type short.
test('what is drawn ahead of a turned line on its rows bounds its length', async () => {
  const r = await roomOf(false, '<rect x="20" y="300" width="60" height="40" fill="#f60"/>');
  assert.equal(r.penned, true);
  assert.ok(Math.abs(r.width - (800 - 340 - 15)) < 2, `room ${r.width} stops half its type before the mark`);
});

// With nothing under it, a line wraps only into what is drawn round it - here nothing but itself -
// measured across its own rows, never down the screen along its length.
test('a turned line on nothing wraps across what is drawn round it, not along itself', async () => {
  const r = await roomOf(false, '', false);
  assert.equal(r.turned, true);
  assert.ok(Math.abs(r.height - r.own) < 1, `room ${r.height} is the line's own height (${r.own}), not its length (${r.drawn})`);
});

// Sideways, too, a turned line on nothing is measured along its own length (#3640): from y 800 it
// runs 800 units to the frame's top, less the frame's safe margin (4% of 1000) kept off that open
// edge, never the 982 units the screen has to the right of it.
test('a turned line on nothing runs along its own length to the frame', async () => {
  const r = await roomOf(false, '', false);
  assert.ok(Math.abs(r.width - 760) < 2, `room ${r.width} runs along the line to the frame, less its safe margin`);
});

// The safe margin is the frame's extent along the line: 4% of a frame 2000 tall, not of its width.
test('a turned line on nothing keeps the safe margin of the frame along its length', async () => {
  const r = await roomOf(false, '', false, undefined, 2000);
  assert.ok(Math.abs(r.width - 720) < 2, `room ${r.width} keeps 80 off the frame's top, 4% of its height`);
});

// End-anchored at y 300, it grows backwards along itself: 700 units down to the frame's bottom,
// less the safe margin kept off that open edge.
test('an end-anchored turned line on nothing grows back along its length to the frame', async () => {
  const r = await roomOf(false, '', false, 'matrix(0 -1 1 0 30 300)', 1000, 'end');
  assert.ok(Math.abs(r.width - 660) < 2, `room ${r.width} runs back along the line to the frame, less its safe margin`);
});

// What is drawn ahead of it on its rows bounds it there, half its type short.
test('a turned line on nothing stops at what is drawn ahead of it', async () => {
  const r = await roomOf(false, '', '<rect x="20" y="300" width="60" height="40" fill="#f60"/>');
  assert.equal(r.penned, true);
  assert.ok(Math.abs(r.width - (800 - 340 - 15)) < 2, `room ${r.width} stops half its type before the mark`);
});

// A strip running 400 units off the top of the artboard: the label stops at the frame, 800 along.
test('a turned line on a strip that bleeds off the artboard stops at the frame', async () => {
  const r = await roomOf(false, '', '<rect id="strip" x="0" y="-400" width="120" height="1400" fill="#123"/>');
  assert.ok(Math.abs(r.width - 800) < 2, `room ${r.width} ends at the frame, not on the strip past it`);
});

// Centred on a strip that runs 400 units off both ends of the artboard, drawn at the frame's middle:
// it may fill 500 units each way along itself before the frame cuts it, whatever the screen has
// beside it.
test('a centred turned line on a strip is cut by the frame along its length', async () => {
  const r = await roomOf(false, '', '<rect id="strip" x="0" y="-400" width="120" height="1800" fill="#123"/>', 'matrix(0 -1 1 0 30 500)', 1000, 'middle');
  assert.ok(Math.abs(r.width - 1000) < 2, `room ${r.width} is the frame's 1000 along the line`);
});

// Turned 45 degrees on nothing, from (100, 800): only its own glyphs are drawn, and their screen box
// mapped back into the line's frame is wider than the line. It must not read as artwork past it:
// along itself the line runs about 1,100 units before the frame's top cuts it.
test('a line turned off the quarter on nothing is not bounded by its own screen box', async () => {
  const r = await roomOf(false, '', false, 'matrix(0.7071068 -0.7071068 0.7071068 0.7071068 100 800)');
  assert.equal(r.turned, true);
  assert.ok(r.width > 1000 && r.width < 1132, `room ${r.width} runs along the line to the frame`);
  assert.ok(Math.abs(r.height - r.own) < 1, `room ${r.height} below it is its own height (${r.own}), nothing being drawn there`);
});

// Turned 60 degrees rather than a quarter turn, drawn from (800, 800) at the start of a plate turned
// with it that runs far past the frame: read along its own length, the line leaves the frame's right
// edge about 400 units on, which is all the room it has however far the frame's corners reach in its
// frame (793 before this was measured along the line).
test('a line turned off the quarter stops where its own length leaves the frame', async () => {
  const r = await roomOf(false, '', '<rect transform="matrix(0.5 -0.8660254 0.8660254 0.5 800 800)" x="-20" y="-60" width="3000" height="120" fill="#123"/>', 'matrix(0.5 -0.8660254 0.8660254 0.5 800 800)');
  assert.equal(r.turned, true);
  assert.ok(r.width <= 401 && r.width > 300, `room ${r.width} stops at the frame, about 400 along the line`);
});

// A LINE TILTED A FEW DEGREES STOPS AT WHAT ITS SLOPE RUNS INTO (#3667). Drawn from (100, 400) and
// rising 5 degrees across a full plate: the mark sits above every row the line covers at rest, and
// about 420 units along its slope.
const TILT = 'translate(100 400) rotate(-5)';
const PLATE = '<rect x="0" y="0" width="1000" height="1000" fill="#123"/>';
const mark = (y) => `<rect x="520" y="${y}" width="60" height="40" fill="#f60"/>`;
test('a tilted line stops at what its slope runs into, and a straight one is unchanged', async () => {
  const free = await roomOf(false, '', PLATE, TILT);
  const met = await roomOf(false, mark(300), PLATE, TILT);
  assert.equal(met.turned, false);
  assert.equal(met.penned, true);
  assert.ok(met.width < free.width - 100, `room ${met.width} against ${free.width} with nothing drawn`);
  // Its near side is 420 units off, less half the type.
  assert.ok(Math.abs(met.width - 405) < 6, `room ${met.width} stops half its type before the mark`);
  // Off the slope, the same mark takes nothing.
  assert.equal((await roomOf(false, mark(120), PLATE, TILT)).penned, false);
  assert.equal((await roomOf(false, mark(300), PLATE, 'translate(100 400)')).penned, false);
});

// What pens a tilted line follows what pens a straight one: a slanted stripe beside it takes nothing
// though its upright box crosses the slope, nor do the parts of one path on either side of it, an end cap bounds the line without penning it, and a mark
// on the left of an end-anchored line leaves it the growth to its right.
test('a tilted line reads a stripe, an end cap and a mark on its left as a straight line does', async () => {
  const free = await roomOf(false, '', PLATE, TILT);
  for (const stripe of ['<polygon points="100,352 900,282 900,290 100,360"/>', '<path d="M100 352L900 282V290L100 360Z"/>',
    // Two boxes of one path, one above the slope and one below it, with nothing drawn between them.
    '<path d="M500 250h20v20h-20zM900 342h20v6h-20z"/>']) {
    assert.equal((await roomOf(false, stripe, PLATE, TILT)).width, free.width, stripe);
  }
  const banner = (x, width) => `<g transform="rotate(-5 100 400)"><rect x="100" y="350" width="800" height="100" fill="#123"/><rect x="${x}" y="350" width="${width}" height="100"/></g>`;
  const cap = await roomOf(false, '', banner(885, 15), 'rotate(-5 100 400) translate(112 410)');
  assert.equal(cap.penned, false);
  const left = await roomOf(false, '', banner(130, 50).replace('width="50" height="100"', 'width="50" height="50"').replace(/y="350" width="50"/, 'y="375" width="50"'), 'rotate(-5 100 400) translate(870 410)', 1000, 'end');
  assert.deepEqual([left.penned, left.widens], [true, true]);
  assert.ok(Math.abs(left.width - (870 - 180 - 15)) < 2, `room ${left.width} stops half its type short of the mark`);
});

test('two tilted lines growing towards each other share the gap', async () => {
  const source = '<text id="f2" transform="translate(100 400) rotate(-10) translate(800 0)" font-size="30" text-anchor="end">SOURCE</text>';
  const r = await roomOf(false, source, PLATE, 'translate(100 400) rotate(-10)');
  assert.ok(Math.abs(r.width + r.other - 770) < 2, `rooms ${r.width} and ${r.other} fill the 800 between their anchors, less half a type each`);
});

// Upside down with nothing under it: its room below runs up the screen, and with nothing drawn
// round it but itself it is the line's own height, never what the screen has below it.
test('an upside-down line on nothing wraps only into what is drawn round it', async () => {
  const r = await roomOf(false, '', false, 'matrix(-1 0 0 -1 500 500)');
  assert.equal(r.turned, true);
  assert.ok(Math.abs(r.height - r.own) < 1, `room ${r.height} is the line's own height (${r.own})`);
});

// rotate(-90) leaves a rounding residue where the matrix has zeros; it must read as the same turn.
test('a quarter turn written as rotate() measures as the matrix does', async () => {
  const exact = await roomOf(false);
  const rotated = await roomOf(false, '', true, 'translate(30 800) rotate(-90)');
  assert.ok(Math.abs(rotated.width - exact.width) < 0.5, `room ${rotated.width} against ${exact.width}`);
});

// A SCALED BLOCK KEEPS THE GAP ITS DESIGNER DREW BETWEEN TWO LINES (#3641). The clock block of
// e2e/fixtures/svg-corpus/illustrator-rotated-sidebar-strip.svg, drawn at full size and scaled to
// 70%: the clock over its zone in one plate. With a long value in both, neither may wrap into the
// other's room - the clock is centred in the plate and the zone sits at its bottom, and each used
// to take the whole plate as its band - so their painted blocks stay apart.
const CLOCK = `<!doctype html><html><head><style>
  body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1920px;height:1080px}
</style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" font-family="sans-serif">
  <g transform="matrix(0.7 0 0 0.7 1520 96)">
    <rect x="0" y="0" fill="#161B24" width="440" height="200"/>
    <text id="f1" transform="matrix(1 0 0 1 40 118)" fill="#fff" font-family="monospace" font-size="64">21:45</text>
    <text id="f2" transform="matrix(1 0 0 1 40 168)" fill="#bbb" font-size="22" letter-spacing="3">EEST</text>
  </g>
</svg></div></div></body></html>`;

test('two lines stacked in a scaled plate never wrap into each other', async () => {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.setContent(CLOCK);
  await p.addScriptTag({ content: FIT });
  const out = await p.evaluate((value) => {
    window.refitSvgText();
    for (const id of ['f1', 'f2']) document.getElementById(id).textContent = value;
    window.refitSvgText();
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    return { clock: box('f1').bottom, zone: box('f2').top, over: window.noacgTextOverflow() };
  }, LADDER_VALUES.over1);
  await p.close();
  assert.ok(out.clock <= out.zone + 0.5, `the clock (bottom ${out.clock}) paints over the zone (top ${out.zone})`);
  assert.deepEqual(out.over.sort(), ['f1', 'f2'], 'both values too long for their rooms are reported');
});

// WHAT IS DRAWN OVER THE RUN A BLOCK FILLS STOPS ITS ROOM, AND HOLDS NOTHING (#3652). A small label in
// the plate's corner sits beside the centred figure as drawn, but a long value fills the plate, so
// rising about its middle it would paint over the label. The label is not a line of its stack, so
// the figure is not held: its room stops half a line short of the label, as it does at a plate's edge.
test('a label over the run a centred line fills stops its room without holding it', async () => {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.setContent(CLOCK
    .replace(/<text id="f2"[^]*?<\/text>/, '<text id="q3" transform="matrix(1 0 0 1 12 30)" fill="#bbb" font-size="16">Q3</text>')
    .replace('<text id="f1" transform="matrix(1 0 0 1 40 118)"', '<text id="f1" transform="matrix(1 0 0 1 220 118)" text-anchor="middle"'));
  await p.addScriptTag({ content: FIT });
  const out = await p.evaluate((value) => {
    window.refitSvgText();
    const held = !!window.svgFitRoom.f1.held;
    document.getElementById('f1').textContent = value;
    window.refitSvgText();
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    return { held, label: box('q3').bottom, top: box('f1').top, over: window.noacgTextOverflow() };
  }, LADDER_VALUES.over1);
  await p.close();
  assert.equal(out.held, false);
  assert.ok(out.top >= out.label - 0.5 || out.over.includes('f1'), `the figure (top ${out.top}) paints over the label (bottom ${out.label}), unreported`);
});

// A label off to the side of that run is not a line of its stack: drawn above and to the left of a
// line that starts in the plate's right half and fills rightwards, it leaves the line the room above.
test('a label beside the run a line fills does not hold it', async () => {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.setContent(CLOCK
    .replace(/<text id="f2"[^]*?<\/text>/, '<text transform="matrix(1 0 0 1 12 30)" fill="#bbb" font-size="16">Q3</text>')
    .replace('<text id="f1" transform="matrix(1 0 0 1 40 118)" fill="#fff" font-family="monospace" font-size="64">21:45</text>',
      '<text id="f1" transform="matrix(1 0 0 1 240 180)" fill="#fff" font-size="22">Away</text>'));
  await p.addScriptTag({ content: FIT });
  const out = await p.evaluate(() => {
    window.svgRestAndMeasure();
    const room = window.svgFitRoom.f1;
    return { held: !!room.held, height: room.height, own: document.getElementById('f1').getBBox().height };
  });
  await p.close();
  assert.equal(out.held, false);
  assert.ok(out.height > out.own + 20, `room ${out.height} grows above the line, past its own ${out.own}`);
});

// THE ROOM BELOW A LINE IS SEARCHED UNDER THE RUN ITS BLOCK FILLS (#3652). A scoreboard plate as
// jev-svg scoreboard-2 draws it: a team name at the left, its score below it and to its right. A
// long name wrapped down across the whole plate and covered the score, which sat outside the
// short name's drawn width. It may wrap only where nothing is drawn under the run it fills, so it
// keeps clear of the score or is reported too long.
const SCORE = `<!doctype html><html><head><style>
  body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1000px;height:1240px}
</style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 620" font-family="sans-serif" fill="#fff">
  <rect x="40" y="60" width="420" height="500" fill="#26243d"/>
  <text id="f1" x="80" y="190" font-size="32">Lipa</text>
  <text id="f2" x="350" y="265" font-size="66">2</text>
</svg></div></div></body></html>`;

test('a long name never wraps down over the score drawn below and beside it', async () => {
  const p = await browser.newPage({ viewport: { width: 1000, height: 1240 } });
  await p.setContent(SCORE);
  await p.addScriptTag({ content: FIT });
  const out = await p.evaluate((value) => {
    window.refitSvgText();
    document.getElementById('f1').textContent = value;
    window.refitSvgText();
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    return { name: box('f1').bottom, score: box('f2').top, over: window.noacgTextOverflow() };
  }, LADDER_VALUES.over1);
  await p.close();
  assert.ok(out.name <= out.score + 0.5 || out.over.includes('f1'), `the name (bottom ${out.name}) paints over the score (top ${out.score}), unreported`);
});

// The same plate the other way up, as jev-svg score-clock-2 draws it: a score centred at the
// bottom of its plate, the team name above it and to its left. A long score rose about its
// bottom across the whole plate and covered the name.
test('a long score never rises over the name drawn above and beside it', async () => {
  const p = await browser.newPage({ viewport: { width: 1000, height: 1240 } });
  await p.setContent(SCORE
    .replace('<rect x="40" y="60" width="420" height="500" fill="#26243d"/>', '<rect x="35" y="65" width="290" height="280" fill="#335961"/>')
    .replace('<text id="f1" x="80" y="190" font-size="32">Lipa</text>', '<text id="f1" x="65" y="135" font-size="31">Wrzos</text>')
    .replace('<text id="f2" x="350" y="265" font-size="66">2</text>', '<text id="f2" x="180" y="270" font-size="90" text-anchor="middle">0</text>'));
  await p.addScriptTag({ content: FIT });
  const out = await p.evaluate((value) => {
    window.refitSvgText();
    document.getElementById('f2').textContent = value;
    window.refitSvgText();
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    return { name: box('f1').bottom, score: box('f2').top, over: window.noacgTextOverflow() };
  }, LADDER_VALUES.short);
  await p.close();
  assert.ok(out.score >= out.name - 0.5 || out.over.includes('f2'), `the score (top ${out.score}) paints over the name (bottom ${out.name}), unreported`);
});
