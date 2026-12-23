// gate: factory
// needs: browser
// guards: src/templates/importedDesign/runtime/svgFit.js, src/templates/importedDesign/svg.ts
//
// A SCORE KEEPS ITS DRAWN SIZE WHEN ITS DIGIT COUNT GROWS, WHILE ITS PLATE HOLDS IT.
//
// The downloadable scoreboard (docs/tutorials/template-library/SVG/scoreboard.svg) painted "10" at
// 59% of the drawn size and "100" at 37%, in a plate that held both. Two causes, one line each
// below, both drawn the way exporters draw a score - one "0", centred in its own plate:
//
//   snug     the type's LINE box (ascent to descent) pokes past a snug plate while its em box
//            sits inside, so svgFitContainer found no plate and the room was the drawn "0"
//   centred  a plate found, but a centred line kept half its type as margin on each side, so a
//            40px "0" in a 96px plate had 56px of room
//
// And a centred line of WORDS keeps the half-type margin it had, which is the control.
//
// Then two scores drawn close together in the middle of ONE board (#778), where each had only the
// digit it was drawn with: the thing on its other side was read as its bound, or it stood in the
// half of the board that made it grow towards the other score. It grows to the side with room.
//
//   node --test scripts/svg-figure-fit.test.mjs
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

// The x of each "0" is where it sits centred in its plate; the runtime snaps it there anyway.
const PAGE = `<!doctype html><html><head><style>
  body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1000px;height:300px}
</style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 300" font-family="sans-serif" fill="#000">
  <rect x="0" y="0" width="1000" height="300" fill="#1d2b53"/>
  <rect id="snug" x="100" y="100" width="96" height="44" fill="#fc0"/>
  <rect id="roomy" x="300" y="80" width="96" height="80" fill="#fc0"/>
  <rect id="words" x="500" y="80" width="300" height="80" fill="#fc0"/>
  <text id="f1" x="148" y="136" text-anchor="middle" font-size="40">0</text>
  <text id="f2" x="348" y="134" text-anchor="middle" font-size="40">0</text>
  <text id="f3" x="650" y="134" text-anchor="middle" font-size="40">HOME</text>
</svg></div></div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 300 } });
await page.setContent(PAGE);
await page.addScriptTag({ content: FIT });
await page.evaluate((source) => { window.FIT_SOURCE = source; }, FIT);
test.after(() => browser.close());

/** Each value written into a line and fitted: its painted size, whether it is reported, and
 *  whether its advance stays inside its plate. */
const STEP = ({ id, values }) => {
  const el = document.getElementById(id);
  window.svgRestAndMeasure();
  window.fitSvgText();
  const out = values.map((value) => {
    el.textContent = value;
    window.fitSvgText();
    return { value, size: parseFloat(getComputedStyle(el).fontSize), over: !!window.svgFitOver[id], width: el.getComputedTextLength() };
  });
  el.textContent = '0';
  window.fitSvgText();
  return { rows: out, room: window.svgFitRoom[id].width, panel: window.svgFitPanel(el)?.id ?? null };
};

for (const [id, cause] of [['f1', 'snug'], ['f2', 'roomy']]) {
  test(`${cause}: a centred score keeps 40px through 9, 10 and 100, and shrinks only when the plate cannot hold it`, async () => {
    const got = await page.evaluate(STEP, { id, values: ['9', '10', '100', '1000000'] });
    assert.equal(got.panel, cause, 'the score is measured in its own plate');
    const [nine, ten, hundred, huge] = got.rows;
    for (const r of [nine, ten, hundred]) {
      assert.equal(r.size, 40, `${r.value} paints at the drawn size (room ${got.room.toFixed(1)}, advance ${r.width.toFixed(1)})`);
      assert.equal(r.over, false, `${r.value} is not reported too long`);
    }
    assert.ok(hundred.width <= 96, `"100" fits the 96-unit plate (${hundred.width.toFixed(1)})`);
    assert.ok(huge.size < 40, `a value the plate cannot hold still shrinks (${huge.size})`);
    assert.ok(huge.width <= got.room + 0.5, 'and stays inside its room');
  });
}

test('words: a centred line of words keeps half its type as margin on each side', async () => {
  const got = await page.evaluate(STEP, { id: 'f3', values: [] });
  assert.equal(got.panel, 'words');
  assert.ok(Math.abs(got.room - (300 - 40)) < 0.5, `room is the plate less half the type each side (${got.room})`);
});

// Two scores 24 units apart, each beside its team, and what the file says about their anchors.
const BOARDS = {
  'drawn from the left': ['x="450"', 'x="526"', ''],
  'the first stating its right edge': ['x="474" text-anchor="end"', 'x="526"', ''],
  'a stylesheet naming the default': ['class="s" x="450"', 'class="s" x="526"', '<style>.s{text-anchor:start}</style>'],
};
for (const [how, [one, two, css]] of Object.entries(BOARDS)) {
  test(`two scores side by side on one board, ${how}: 10 keeps its size, and neither moves nor meets the other`, async () => {
    const got = await page.evaluate(({ one, two, css, prefix }) => {
      const frame = document.createElement('iframe');
      document.body.appendChild(frame);
      frame.style.cssText = 'width:1000px;height:300px';
      frame.contentDocument.write(`<body style="margin:0"><div class="${prefix}-art"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 300" width="1000" height="300" font-family="monospace">${css}
        <rect x="100" y="80" width="800" height="80" fill="#fc0"/>
        <text id="f0" x="120" y="134" font-size="40">HOME</text><text id="f1" ${one} y="134" font-size="40">2</text>
        <text id="f2" ${two} y="134" font-size="40">1</text><text id="f3" x="880" y="134" text-anchor="end" font-size="40">AWAY</text></svg></div>`);
      frame.contentDocument.close();
      const w = frame.contentWindow;
      const script = frame.contentDocument.createElement('script');
      script.textContent = window.FIT_SOURCE;
      const el = (id) => frame.contentDocument.getElementById(id);
      const at = (id) => { const r = el(id).getBoundingClientRect(); return { left: r.left, right: r.right, size: parseFloat(w.getComputedStyle(el(id)).fontSize), over: !!w.svgFitOver?.[id] }; };
      const drawn = [at('f1'), at('f2')];
      frame.contentDocument.body.appendChild(script);
      w.svgRestAndMeasure();
      w.fitSvgText();
      const rest = [at('f1'), at('f2')];
      for (const [id, v] of [['f1', '12'], ['f2', '10'], ['f0', 'HOME TEAM LONG'], ['f3', 'AWAY TEAM LONG']]) el(id).textContent = v;
      w.fitSvgText();
      const long = ['f0', 'f1', 'f2', 'f3'].map(at);
      w.svgRestAndMeasure();
      w.fitSvgText();
      const again = ['f0', 'f1', 'f2', 'f3'].map(at);
      frame.remove();
      return { drawn, rest, long, again };
    }, { one, two, css, prefix: TOKENS.PREFIX });
    got.rest.forEach((r, i) => assert.ok(Math.abs(r.left - got.drawn[i].left) < 0.5, `score ${i + 1} stands where it was drawn (${r.left} against ${got.drawn[i].left})`));
    for (const r of [got.long[1], got.long[2]]) {
      assert.equal(r.size, 40, 'two digits paint at the drawn size');
      assert.equal(r.over, false);
    }
    for (let i = 1; i < 4; i++) assert.ok(got.long[i].left > got.long[i - 1].right, `line ${i} stays clear of the one before it`);
    assert.deepEqual(got.again, got.long, 'and a second pass answers the same');
  });
}

test('an anchor the author names on such a score leaves it where it was drawn, whichever of the two it is', async () => {
  const lefts = await page.evaluate(() => {
    const svg = document.querySelector('svg');
    svg.insertAdjacentHTML('beforeend', '<rect x="100" y="200" width="800" height="80" fill="#fc0"/><text id="f8" x="450" y="254" font-size="40">2</text><text id="f9" x="526" y="254" font-size="40">1</text>');
    return [undefined, 'start', 'end', 'middle'].map((h) => {
      window.NOACG_LAYOUT = { version: 1, rules: [], lines: h ? [{ el: 'f8', h, v: 'middle' }] : [] };
      window.svgFitAlign = {};
      const el = document.getElementById('f8');
      el.setAttribute('x', '450');
      el.removeAttribute('text-anchor');
      el.style.textAnchor = '';
      window.svgRestAndMeasure();
      window.fitSvgText();
      return el.getBoundingClientRect().left;
    });
  });
  const centred = lefts.pop();
  for (const left of lefts) assert.ok(Math.abs(left - lefts[0]) < 0.5, lefts.join(' '));
  assert.ok(centred > lefts[0] + 20, 'and the middle of the board, where the author asks for it');
});

test('a right-aligned column of figures keeps its right edge and is not turned, though the columns stand close', async () => {
  const got = await page.evaluate(() => {
    window.NOACG_LAYOUT = undefined;
    const svg = document.querySelector('svg');
    svg.insertAdjacentHTML('beforeend', '<g font-family="monospace"><text id="f10" x="560" y="54" font-size="30">9</text><text id="f11" x="640" y="54" font-size="30">3</text><text id="f12" x="720" y="54" font-size="30">2</text></g>');
    window.svgRestAndMeasure();
    window.fitSvgText();
    const at = () => ['f10', 'f11', 'f12'].map((id) => document.getElementById(id).getBoundingClientRect().right);
    const drawn = at();
    for (const id of ['f10', 'f11', 'f12']) document.getElementById(id).textContent = '10';
    window.fitSvgText();
    return { drawn, ten: at() };
  });
  got.ten.forEach((right, i) => assert.ok(Math.abs(right - got.drawn[i]) < 0.5, `column ${i + 1} ends at ${right}, drawn ${got.drawn[i]}`));
});

test('words no score can hold end at the edge of the picture, and the next score stands where it was drawn', async () => {
  const got = await page.evaluate(() => {
    window.NOACG_LAYOUT = undefined;
    const svg = document.querySelector('svg');
    svg.insertAdjacentHTML('beforeend', '<rect x="600" y="0" width="400" height="60" fill="#fc0"/><rect x="820" y="5" width="50" height="50"/><text id="f6" x="890" y="44" font-size="40">2</text>');
    const el = document.getElementById('f6');
    window.svgRestAndMeasure();
    const at = (v) => { el.textContent = v; window.fitSvgText(); return el.getBoundingClientRect(); };
    const drawn = at('2').left;
    const right = at('Postponed-until-the-second-of-February').right;
    window.svgRestAndMeasure();
    return { h: window.svgFitAlign.f6.h, away: window.svgFitAlign.f6.away, drawn, right, back: at('3').left };
  });
  assert.equal(got.away && got.h, 'start', 'the score was turned to fill rightwards');
  assert.ok(got.right <= 1000.5, `the words end on the picture (${got.right.toFixed(1)})`);
  assert.ok(Math.abs(got.back - got.drawn) < 0.5, 'and leave nothing moved');
});

test('the mapping step and the runtime spell "a figure" the same way', () => {
  // The return line of each function, which is the whole rule.
  const rule = (rel, name) => {
    const m = new RegExp(`function ${name}\\([^)]*\\)[^{]*\\{[\\s\\S]*?\\n\\s*(return [^\\n]*)\\n\\}`).exec(readFileSync(root(rel), 'utf8'));
    assert.ok(m, `${rel} spells the figure rule in ${name}`);
    return m[1].replace(/\bvalue\b|\bs\b/g, 'v');
  };
  assert.equal(rule('src/templates/importedDesign/runtime/svgFit.js', 'svgIsFigure'), rule('src/templates/importedDesign/svg.ts', 'isSvgFigure'));
});
