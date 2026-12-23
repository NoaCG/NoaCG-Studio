// gate: factory
// needs: browser
// guards: src/templates/importedDesign/runtime/svgFit.js, src/templates/importedDesign/runtime/svgFitBoot.js, src/templates/importedDesign/svg.ts, src/components/wizard/import/stageMeasure.ts
//
// A LONGER NAME KEEPS ITS DRAWN SIZE WHILE THE GRAPHIC HAS ROOM FOR IT (owner, 2026-11-20).
//
// A student's lower third shrank its name on the first extra letter, with most of the bar empty
// beside it. Three ways a hand-made file is drawn, each of which used to leave the line with NO
// panel, so its room was its own drawn width:
//
//   tight    the name is drawn a touch taller than its bar
//   left     the name starts a few units left of its bar's edge
//   nopanel  the bar is a picture, so no shape holds the line: the graphic's own length is the room
//   second   another text stands before the name on its row, so the distance to the row's left edge
//            is that text's place and not a margin to mirror on the right (fixtures.svg)
//
// And a name in a tall face keeps off the role drawn close under it: the two line boxes overlap, and
// the role was read as beside the name, so a wrapped name was painted over it (lower-third-navy.svg).
// The same goes upwards: a title or a club set low in its card keeps off the line drawn close over it
// (key-facts.svg, player-card.svg).
//
// And a value sent while the graphic is hidden is fitted when it comes back.
//
// And `wrap: false` (NOACG_LAYOUT.lines, the mapping step's "stays on one line") keeps a long value
// on one line where the same line otherwise wraps.
//
//   node --test scripts/svg-loose-room.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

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

// What runs the fit on its own: at load, when a face lands, and when a hidden graphic comes back.
const BOOT = readFileSync(root('src/templates/importedDesign/runtime/svgFitBoot.js'), 'utf8').split('__PREFIX__').join(TOKENS.PREFIX).split('__SVG_FIT_SMALLEST__').join('24');

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PAGE = `<!doctype html><html><head><style>
  body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1000px;height:300px}
</style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 300" font-family="sans-serif" fill="#fff">
  <rect id="tight" x="100" y="100" width="600" height="40" fill="#123"/>
  <rect id="left" x="100" y="180" width="600" height="80" fill="#123"/>
  <image id="pic" x="750" y="10" width="240" height="280" href="${PIXEL}"/>
  <text id="f1" x="120" y="136" font-size="44">Anna</text>
  <text id="f2" x="88" y="230" font-size="36">Anna</text>
  <text id="f3" x="760" y="60" font-size="24">Caption</text>
</svg></div></div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 300 } });
await page.setContent(PAGE);
await page.addScriptTag({ content: FIT });
test.after(() => browser.close());

/** Each value written into a line and fitted: its painted size, line count and right edge. */
const STEP = ({ id, drawn, values, oneLine }) => {
  window.NOACG_LAYOUT = oneLine ? { version: 1, rules: [], lines: [{ el: id, wrap: false }] } : undefined;
  const el = document.getElementById(id);
  el.textContent = drawn;
  window.svgRestAndMeasure();
  window.fitSvgText();
  const rows = values.map((value) => {
    el.textContent = value;
    window.fitSvgText();
    return {
      value,
      size: parseFloat(getComputedStyle(el).fontSize),
      lines: el.querySelectorAll('tspan[data-noacg-line]').length || 1,
      right: el.getBoundingClientRect().right,
    };
  });
  el.textContent = drawn;
  window.fitSvgText();
  return { rows, room: window.svgFitRoom[id].width, drawn: window.svgFitWidths[id], panel: window.svgFitPanel(el)?.id ?? null };
};

for (const [id, cause, size] of [['f1', 'tight', 44], ['f2', 'left', 36]]) {
  test(`${cause}: a longer name on its bar keeps ${size}px, and a name the bar cannot hold stops before its end`, async () => {
    const got = await page.evaluate(STEP, { id, drawn: 'Anna', values: ['Anna Virtanen-Korhonen', 'Anna Maria Virtanen-Korhonen-Lindqvist af Ekenstam-Wallenberg'] });
    assert.equal(got.panel, cause, 'the line is measured on the bar it sits on');
    const [longer, huge] = got.rows;
    assert.equal(longer.size, size, `"${longer.value}" paints at the drawn size (room ${got.room.toFixed(1)})`);
    assert.ok(huge.size < size, `a name the bar cannot hold still shrinks (${huge.size})`);
    assert.ok(huge.right <= 700 + 0.5, `and stays on the bar (right edge ${huge.right.toFixed(1)})`);
  });
}

test('nopanel: a line no shape holds gets the graphic\'s length, not its own drawn width', async () => {
  const got = await page.evaluate(STEP, { id: 'f3', drawn: 'Caption', values: ['Caption and more'] });
  assert.equal(got.panel, null, 'no shape holds the caption');
  assert.ok(got.room > got.drawn * 2, `room ${got.room.toFixed(1)} is well past the drawn ${got.drawn.toFixed(1)}`);
  assert.equal(got.rows[0].size, 24, 'a longer caption keeps its drawn size');
  assert.ok(got.rows[0].right <= 990 + 0.5, 'and stays inside the graphic');
});

test('wrap: false keeps a long value on one line where the same line otherwise wraps', async () => {
  const long = 'A caption far too long for the picture it sits on, in several words';
  const wraps = await page.evaluate(STEP, { id: 'f3', drawn: 'Caption', values: [long] });
  const one = await page.evaluate(STEP, { id: 'f3', drawn: 'Caption', values: [long], oneLine: true });
  assert.ok(wraps.rows[0].lines > 1, `without it the caption wraps (${wraps.rows[0].lines} lines)`);
  assert.equal(one.rows[0].lines, 1, 'with it the caption stays on one line');
  assert.ok(one.rows[0].size < 24, `and gets smaller instead (${one.rows[0].size})`);
});

// ── THE SECOND-OPINION CASES (review of 2026-11-20) ──────────────────────────────────────────
// Each mounts its own artwork on a fresh page, frame-sized, and asks what a long value paints.

/** Mount one artwork, W x H, and fit `id` through each value; the layout table is optional. */
async function fitOn({ w, h, body, id, values, layout }) {
  const p = await browser.newPage({ viewport: { width: Math.max(w, 400), height: Math.max(h, 200) } });
  await p.setContent(`<!doctype html><html><head><style>
    body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:${w}px;height:${h}px}
  </style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="sans-serif" fill="#fff">${body}</svg>
  </div></div></body></html>`);
  if (layout) await p.addScriptTag({ content: `var NOACG_LAYOUT = ${JSON.stringify(layout)};` });
  await p.addScriptTag({ content: FIT });
  const got = await p.evaluate(({ id, values }) => {
    const el = document.getElementById(id);
    window.svgRestAndMeasure();
    window.fitSvgText();
    const drawn = el.getBoundingClientRect();
    const rows = values.map((value) => {
      const set = typeof value === 'string' ? { [id]: value } : value;
      for (const [k, v] of Object.entries(set)) document.getElementById(k).textContent = v;
      window.fitSvgText();
      const read = (k) => {
        const n = document.getElementById(k);
        const r = n.getBoundingClientRect();
        return { size: parseFloat(getComputedStyle(n).fontSize), left: r.left, right: r.right, top: r.top, lines: n.querySelectorAll('tspan[data-noacg-line]').length || 1, over: !!window.svgFitOver[k] };
      };
      return Object.fromEntries(Object.keys(set).map((k) => [k, read(k)]));
    });
    return { rows, drawn: { left: drawn.left, right: drawn.right, top: drawn.top }, room: window.svgFitRoom[id].width, panel: window.svgFitPanel(el)?.id ?? null };
  }, { id, values });
  await p.close();
  return got;
}
const LONG = 'Anna Maria Virtanen-Korhonen-Lindqvist af Ekenstam-Wallenberg';

test('1a: a name on a picture bar stops at the bar, whatever else the graphic draws far away', async () => {
  const got = await fitOn({
    w: 1920, h: 1080, id: 'f0', values: [LONG],
    body: `<image x="100" y="840" width="1000" height="130" href="${PIXEL}"/>
      <rect x="1700" y="40" width="180" height="100" fill="#f60"/>
      <text id="f0" x="130" y="900" font-size="48">Anna Virtanen</text>`,
  });
  const r = got.rows[0].f0;
  assert.ok(r.right <= 1100 + 0.5, `the name ends on the bar (right ${r.right.toFixed(1)})`);
});

test('1b: text never leaves the frame, even over a picture that bleeds past it', async () => {
  const wide = await fitOn({
    w: 1920, h: 1080, id: 'f0', values: [LONG + ' ' + LONG],
    body: `<image x="100" y="840" width="2300" height="130" href="${PIXEL}"/>
      <text id="f0" x="130" y="900" font-size="48">Anna Virtanen</text>`,
  });
  assert.ok(wide.rows[0].f0.right <= 1920 + 0.5, `inside a 1920 frame (right ${wide.rows[0].f0.right.toFixed(1)})`);
  const small = await fitOn({
    w: 500, h: 200, id: 'f0', values: [LONG],
    body: `<image x="0" y="60" width="700" height="80" href="${PIXEL}"/>
      <text id="f0" x="20" y="110" font-size="30">Anna</text>`,
  });
  assert.ok(small.rows[0].f0.right <= 500 + 0.5, `inside a 500 frame (right ${small.rows[0].f0.right.toFixed(1)})`);
});

test('1c: a line that is the widest thing drawn still gets room, up to what is beside it', async () => {
  const ada = await fitOn({
    w: 800, h: 300, id: 'f0', values: ['Ada Lovelace'],
    body: `<circle cx="20" cy="20" r="4" fill="#f60"/>
      <text id="f0" x="40" y="120" font-size="48">Ada</text>
      <text id="f1" x="390" y="120" font-size="24">LIVE</text>`,
  });
  assert.ok(ada.room > 250, `room reaches towards LIVE at 390, not Ada's own width (room ${ada.room.toFixed(1)})`);
  assert.equal(ada.rows[0].f0.size, 48, '"Ada Lovelace" keeps 48px');
  assert.ok(ada.rows[0].f0.right <= 390, 'and stops before LIVE');
  const caption = await fitOn({
    w: 1920, h: 1080, id: 'f0', values: ['A caption a little longer than drawn'],
    body: `<rect x="1800" y="40" width="20" height="20" fill="#f60"/>
      <text id="f0" x="100" y="900" font-size="30">A caption as drawn</text>`,
  });
  assert.equal(caption.rows[0].f0.size, 30, `a slightly longer caption keeps its size (room ${caption.room.toFixed(1)})`);
});

test('1d: a bar drawn as a stroked line is the room, not the whole frame', async () => {
  const got = await fitOn({
    w: 1920, h: 1080, id: 'f0', values: [LONG],
    body: `<line x1="100" y1="900" x2="1100" y2="900" stroke="#123" stroke-width="120"/>
      <text id="f0" x="130" y="915" font-size="48">Anna Virtanen</text>`,
  });
  assert.ok(got.rows[0].f0.right <= 1100 + 0.5, `the name ends on the stroked bar (right ${got.rows[0].f0.right.toFixed(1)})`);
});

test('1e: two unboxed lines growing towards each other never overlap', async () => {
  const facing = await fitOn({
    w: 800, h: 300, id: 'f0', values: [{ f0: 'Alexandra Montgomery-Smith', f1: 'LIVE FROM HELSINKI' }],
    body: `<text id="f0" x="40" y="100" font-size="30">Alex</text>
      <text id="f1" x="420" y="100" font-size="30" text-anchor="end">LIVE</text>`,
  });
  const { f0, f1 } = facing.rows[0];
  assert.ok(f0.right <= f1.left + 0.5, `start line ends ${f0.right.toFixed(1)}, end line starts ${f1.left.toFixed(1)}`);
  const centred = await fitOn({
    w: 800, h: 300, id: 'f0', values: [{ f0: 'Alexandra Montgomery-Smith' }],
    body: `<text id="f0" x="200" y="100" font-size="30" text-anchor="middle">Alex</text>
      <text id="f1" x="330" y="100" font-size="30">LIVE</text>`,
  });
  assert.ok(centred.rows[0].f0.right <= 330 + 0.5, `a centred line stops before what is beside it (right ${centred.rows[0].f0.right.toFixed(1)})`);
});

test('5a: a loose line sits on the bar under its baseline, not on a badge it grazes', async () => {
  const got = await fitOn({
    w: 800, h: 300, id: 'f0', values: [],
    body: `<rect id="bar" x="100" y="100" width="335" height="46" fill="#123"/>
      <rect id="badge" x="104" y="161" width="94" height="40" fill="#f60"/>
      <text id="f0" x="110" y="150" font-size="56">Al</text>`,
  });
  assert.equal(got.panel, 'bar');
});

test('5b: an alignment the author chose moves a loose line', async () => {
  const body = `<rect id="bar" x="100" y="100" width="500" height="160" fill="#123"/>
    <text id="f0" x="90" y="150" font-size="40">Anna</text>`;
  const top = await fitOn({ w: 800, h: 300, id: 'f0', values: ['Anna'], body, layout: { version: 1, rules: [], lines: [{ el: 'f0', h: 'start', v: 'top' }] } });
  const bottom = await fitOn({ w: 800, h: 300, id: 'f0', values: ['Anna'], body, layout: { version: 1, rules: [], lines: [{ el: 'f0', h: 'start', v: 'bottom' }] } });
  assert.equal(top.panel, 'bar');
  assert.ok(bottom.rows[0].f0.top - top.rows[0].f0.top > 40, `bottom (${bottom.rows[0].f0.top.toFixed(1)}) sits well below top (${top.rows[0].f0.top.toFixed(1)})`);
});

test('6: a frame-sized unfilled rectangle does not beat the bar a tall name sits on', async () => {
  const got = await fitOn({
    w: 1920, h: 1080, id: 'f0', values: [LONG],
    body: `<rect fill="none" width="1920" height="1080"/>
      <rect id="bar" x="100" y="860" width="1000" height="56" fill="#123"/>
      <text id="f0" x="130" y="905" font-size="56">Anna Virtanen</text>`,
  });
  assert.equal(got.panel, 'bar');
  assert.ok(got.rows[0].f0.right <= 1100 + 0.5, `the name ends on the bar (right ${got.rows[0].f0.right.toFixed(1)})`);
});

test('wrap: the runtime wraps where the step offers the choice, and not where it does not', async () => {
  const long = 'Which of these chess openings begins with the moves one e four e five two knight f three';
  const tall = await fitOn({
    w: 1920, h: 1080, id: 'f0', values: [long],
    body: `<rect x="100" y="700" width="1000" height="300" fill="#123"/>
      <text id="f0" x="130" y="760" font-size="40">Who won?</text>`,
  });
  assert.ok(tall.rows[0].f0.lines > 1, `a long question wraps in its tall box (${tall.rows[0].f0.lines} lines)`);
  const body = `<rect x="100" y="840" width="1000" height="130" fill="#123"/>
      <text id="f0" x="130" y="900" font-size="48">Anna Virtanen</text>
      <text id="f1" x="130" y="950" font-size="30">Reporter</text>`;
  const free = await fitOn({ w: 1920, h: 1080, id: 'f0', values: [long], body });
  const one = await fitOn({ w: 1920, h: 1080, id: 'f0', values: [long], body, layout: { version: 1, rules: [], lines: [{ el: 'f0', wrap: false }] } });
  assert.equal(free.rows[0].f0.lines, 1, 'a name with its title right under it stays on one line');
  assert.equal(free.rows[0].f0.size, one.rows[0].f0.size, 'and "wraps" paints exactly what "one line" paints');
  const serif = body.replace(/<text /g, '<text font-family="serif" ');
  const freeSerif = await fitOn({ w: 1920, h: 1080, id: 'f0', values: [long], body: serif });
  assert.equal(freeSerif.rows[0].f0.lines, 1, 'and so does a serif one, whose line box is taller');
});

test('nested artboard: a line inside a nested <svg> has the room its viewport shows', async () => {
  const got = await fitOn({
    w: 1920, h: 1080, id: 'f0', values: ['Anna Virtanen-Korhonen'],
    body: `<svg x="100" y="800" width="1400" height="200" viewBox="0 0 1400 200">
        <circle cx="10" cy="10" r="4" fill="#f60"/>
        <text id="f0" x="30" y="100" font-size="48">Anna</text>
      </svg>`,
  });
  assert.equal(got.rows[0].f0.size, 48, `a longer name keeps its size inside the 1400-wide viewport (room ${got.room.toFixed(1)})`);
  assert.ok(got.rows[0].f0.right <= 1500 + 0.5, 'and stays inside that viewport');
});

test('own clip: a clip set on the text itself bounds its room', async () => {
  const got = await fitOn({
    w: 1920, h: 1080, id: 'f0', values: [LONG],
    body: `<defs><clipPath id="cut"><rect x="100" y="850" width="600" height="80"/></clipPath></defs>
      <text id="f0" x="120" y="900" font-size="48" clip-path="url(#cut)">Anna Virtanen</text>`,
  });
  assert.ok(got.rows[0].f0.right <= 700 + 0.5 || got.rows[0].f0.over, `the name stays inside its own clip, or is reported (right ${got.rows[0].f0.right.toFixed(1)})`);
  assert.ok(got.room <= 600, `room ${got.room.toFixed(1)} stays inside the 600-unit clip`);
});

test('second: a name after another text on its row fills the row to its end', async () => {
  const second = await browser.newPage({ viewport: { width: 1000, height: 300 } });
  await second.setContent(`<!doctype html><style>body{margin:0} svg{display:block;width:1000px;height:300px}</style><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 300" font-family="sans-serif">
  <rect id="row" x="40" y="100" width="920" height="96" fill="#eee"/>
  <text id="f0" x="80" y="160" font-size="30">15:00</text>
  <text id="f1" x="460" y="160" font-size="34" text-anchor="end">Harbour</text>
  <text id="f2" x="540" y="160" font-size="34" text-anchor="start">Valley</text>
</svg></div>`);
  await second.addScriptTag({ content: FIT });
  const got = await second.evaluate(STEP, { id: 'f2', drawn: 'Valley', values: ['Wolverhampton Wands', 'Borussia Verein Moenchengladbach 1900'] });
  await second.close();
  assert.equal(got.rows[0].size, 34, `a name the row holds keeps its size (room ${got.room.toFixed(1)}, drawn ${got.drawn.toFixed(1)})`);
  assert.ok(got.rows[1].right <= 920.5, `a longer one keeps the 40 units the row starts with (right edge ${got.rows[1].right.toFixed(1)})`);
});

test('a long name in a tall face is never painted over the role under it', async () => {
  const face = readFileSync(root('public/fonts/oswald.woff2')).toString('base64');
  const tall = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const svg = readFileSync(root('docs/tutorials/template-library/SVG/lower-third-navy.svg'), 'utf8').replace(/<\?xml[^>]*>/, '');
  await tall.setContent(`<!doctype html><style>@font-face{font-family:Oswald;font-weight:200 700;src:url(data:font/woff2;base64,${face})} body{margin:0} svg{display:block;width:1920px;height:1080px}</style><div class="${TOKENS.PREFIX}-art">${svg.replace('id="Name"', 'id="f0"').replace('id="Role"', 'id="f1"')}</div>`);
  await tall.evaluate(() => Promise.all([document.fonts.load('700 60px Oswald'), document.fonts.load('34px Oswald')]));
  await tall.addScriptTag({ content: FIT });
  const got = await tall.evaluate(() => {
    const [name, role] = ['f0', 'f1'].map((id) => document.getElementById(id));
    window.svgRestAndMeasure();
    name.textContent = 'Alexandra Konstantopoulos-Vandermeulen';
    window.fitSvgText();
    const last = [...name.querySelectorAll('tspan[data-noacg-line]')].pop() ?? name;
    const m = name.getScreenCTM();
    const end = last.getEndPositionOfChar(last.getNumberOfChars() - 1);
    return { nameBaseline: m.b * end.x + m.d * end.y + m.f, roleTop: role.getBoundingClientRect().top, box: name.getBoundingClientRect().right };
  });
  await tall.close();
  assert.ok(got.nameBaseline < got.roleTop + 8, `the last line of the name stands above the role (baseline ${got.nameBaseline.toFixed(1)}, role ${got.roleTop.toFixed(1)})`);
  assert.ok(got.box <= 960.5, `and on its panel (${got.box.toFixed(1)})`);
});

/** One of the template library's cards in Manrope, its two lines bound as f0 (over) and f1 (under). */
async function card(file, over, under) {
  const face = readFileSync(root('public/fonts/manrope.woff2')).toString('base64');
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const svg = readFileSync(root(`docs/tutorials/template-library/SVG/${file}.svg`), 'utf8').replace(/<\?xml[^>]*>/, '');
  await p.setContent(`<!doctype html><style>@font-face{font-family:Manrope;font-weight:200 800;src:url(data:font/woff2;base64,${face})} body{margin:0} svg{display:block;width:1920px;height:1080px}</style><div class="${TOKENS.PREFIX}-art">${svg}</div>`);
  await p.evaluate(async ([over, under]) => {
    const texts = [...document.querySelectorAll('text')];
    [over, under].forEach((words, i) => { texts.find((t) => t.textContent.trim() === words).id = `f${i}`; });
    await document.fonts.load('700 40px Manrope');
  }, [over, under]);
  await p.addScriptTag({ content: FIT });
  await p.evaluate(() => { window.svgRestAndMeasure(); window.fitSvgText(); });
  return p;
}

for (const [file, over, under] of [['key-facts', 'KEY FACTS', 'The bridge in numbers'], ['player-card', 'Sam Lindqvist', 'North FC']]) {
  test(`${file}: a long value is never painted over the line drawn close over it`, async () => {
    const p = await card(file, over, under);
    const got = await p.evaluate(() => {
      const [above, el] = ['f0', 'f1'].map((id) => document.getElementById(id));
      const y = (t) => t.getStartPositionOfChar(0).y;
      return ['A much longer title that needs a second line', 'The very long title of a graphic that wraps on to three or perhaps even four lines'].map((value) => {
        el.textContent = value;
        window.fitSvgText();
        return { top: y(el) - 0.72 * parseFloat(getComputedStyle(el).fontSize), above: y(above) };
      });
    });
    await p.close();
    for (const r of got) assert.ok(r.top > r.above, `its capitals start under the baseline above (${r.top.toFixed(1)} against ${r.above.toFixed(1)})`);
  });
}

test('a value sent while the graphic is hidden is fitted when it comes back', async () => {
  const p = await card('key-facts', 'KEY FACTS', 'The bridge in numbers');
  await p.addScriptTag({ content: BOOT });
  const got = await p.evaluate(async (art) => {
    const el = document.getElementById('f1');
    const box = document.querySelector(art);
    const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const value = 'The very long title of a graphic that wraps on to three or perhaps even four lines';
    const send = (v) => { el.textContent = v; window.fitSvgText(); };
    await frames();
    send(value);
    const read = () => ({ size: getComputedStyle(el).fontSize, length: el.getAttribute('textLength'), lines: el.children.length, text: el.textContent });
    const shown = read();
    send('Short');
    box.style.display = 'none';
    await frames();
    send(value);
    box.style.display = '';
    await frames();
    return { shown, back: read() };
  }, `.${TOKENS.PREFIX}-art`);
  await p.close();
  assert.deepEqual(got.back, got.shown, 'the line reads as it does when the value arrives on screen');
});

test('a drawn look showing beside a line takes no room from it, whenever the line is measured', async () => {
  const look = await browser.newPage({ viewport: { width: 1000, height: 300 } });
  const name = `${TOKENS.PREFIX}-look`;
  const on = `${TOKENS.PREFIX}-on`;
  await look.setContent(`<!doctype html><style>body{margin:0} svg{display:block;width:1000px;height:300px} .${name}{display:none} .${name}.${on}{display:inline}</style><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 300" font-family="sans-serif">
  <rect id="panel" x="40" y="40" width="920" height="220" fill="#eee"/>
  <text id="f0" x="80" y="100" font-size="34">Who wins?</text>
  <g id="answer" class="${name}"><rect x="60" y="120" width="880" height="120" fill="#0a5"/><text id="f1" x="80" y="190" font-size="40">Anna</text></g>
</svg></div>`);
  await look.addScriptTag({ content: FIT });
  const got = await look.evaluate((on) => {
    const room = (id) => window.svgFitRoom[id] && [window.svgFitRoom[id].width, window.svgFitRoom[id].height];
    window.svgRestAndMeasure();
    const before = room('f0');
    const answer = document.getElementById('answer');
    answer.classList.add(on);
    window.svgRestAndMeasure();
    window.fitSvgText();
    return { before, after: room('f0'), inside: room('f1'), due: window.svgFitDue(), shows: answer.classList.contains(on) };
  }, on);
  await look.close();
  assert.deepEqual(got.after, got.before, 'the question keeps the room it had before the answer showed');
  assert.ok(got.inside?.[0] > 0 && !got.due, 'and the line inside the look is measured');
  assert.ok(got.shows, 'and the look still shows');
});

test('a name beside a rail that bends away under it keeps its start, whatever its length', async () => {
  // The rail's rectangle runs under the name; its drawing, on the name's rows, ends left of it
  // (e2e/fixtures/svg-shows/station-route.svg, the last stop).
  const p = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  await p.setContent(`<!doctype html><html><head><style>
    body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1000px;height:600px}
  </style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 600" font-family="sans-serif">
    <path id="rail" d="M560 590 L560 240 L420 60 L428 54 L570 236 L570 590 Z" fill="#412"/>
    <path id="plate" d="M100 300 H400 V360 H100 Z" fill="#123"/>
    <text id="f0" x="480" y="90" font-size="24">Festival Hall</text>
    <text id="f1" x="94" y="340" font-size="24">Festival Hall</text>
  </svg></div></div></body></html>`);
  await p.addScriptTag({ content: FIT });
  const got = await p.evaluate(() => {
    const el = document.getElementById('f0');
    window.svgRestAndMeasure();
    window.fitSvgText();
    const lefts = ['Festival Hall', 'Quay', 'Festival Hall East'].map((value) => {
      el.textContent = value;
      window.fitSvgText();
      return el.getBoundingClientRect().left;
    });
    const id = (o) => (o ? o.id : null);
    return { lefts, rail: id(window.svgFitPanelOf.f0), plate: id(window.svgFitPanelOf.f1) };
  });
  await p.close();
  assert.equal(got.rail, null, 'the rail is not the box the name sits in');
  assert.equal(got.plate, 'plate', 'a plate drawn as a path still is, for a name started left of it');
  for (const left of got.lefts) assert.ok(Math.abs(left - got.lefts[0]) < 3, `the name starts at ${got.lefts.map(Math.round).join(', ')}`);
});

test('a bar drawn as one thick stroke is still the box of a line that starts on it, at any scale', async () => {
  const p = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await p.setContent(`<!doctype html><html><head><style>
    body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1600px;height:900px}
  </style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 508 285.75" font-family="sans-serif">
    <path id="bar" d="M60 100 V130" fill="none" stroke="#123" stroke-width="80"/>
    <text id="f0" x="86" y="119" font-size="12">Hi</text>
  </svg></div></div></body></html>`);
  await p.addScriptTag({ content: FIT });
  const got = await p.evaluate(() => {
    window.svgRestAndMeasure();
    window.fitSvgText();
    const before = window.svgEndsBefore(document.getElementById('bar'), document.getElementById('f0').getBoundingClientRect());
    return { before, room: window.svgFitRoom.f0.width };
  });
  await p.close();
  assert.equal(got.before, false, 'the stroke reaches past the start of the line');
  assert.ok(got.room < 30, `the line has ${got.room.toFixed(1)} units of room, past the bar's end at 100`);
});
