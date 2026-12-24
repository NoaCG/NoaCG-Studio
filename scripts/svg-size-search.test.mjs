// gate: factory
// needs: browser
// guards: src/templates/importedDesign/runtime/svgFit.js, src/templates/importedDesign/svg.ts
//
// A VALUE TOO LONG FOR ITS BOX IS SET AS LARGE AS THE BOX HOLDS IT (#778).
//
// The size search comes down in coarse steps: a tenth at a time while a smaller size may still win
// a line, and by the width ratio of the widest line once none can be won. It used to stop at the
// first step that fitted, so a question could air at 27 px in a box that held it at 31. Here every
// value that had to shrink is painted again a little larger, and must not fit there.
//
// And a line drawn exactly on its box's middle stays there when it shrinks: smaller type has a
// shorter box over the same baseline, so the line stood up to 6 px low.
//
//   node --test scripts/svg-size-search.test.mjs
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

/** A question centred in a tall plate, a line in a plate one line high, and a title that starts
 *  near the top of a card and wraps downwards. */
const PAGE = `<!doctype html><html><head><style>
  body{margin:0} .${TOKENS.PREFIX}-art svg{display:block;width:1600px;height:900px}
</style></head><body><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" font-family="sans-serif" fill="#000">
  <rect x="100" y="100" width="1000" height="130" fill="#fc0"/>
  <rect x="100" y="300" width="700" height="70" fill="#fc0"/>
  <rect x="100" y="450" width="800" height="260" fill="#fc0"/>
  <rect x="1000" y="450" width="500" height="320" fill="#fc0"/>
  <text id="f3" x="1030" y="520" font-size="70">Mayor on</text>
  <rect x="900" y="300" width="600" height="70" fill="#fc0"/>
  <text id="f4" x="1200" y="0" text-anchor="middle" font-size="44">Final score</text>
  <rect x="900" y="100" width="600" height="70" fill="#fc0"/>
  <text id="f5" x="1200" y="0" dy="15" text-anchor="middle" font-size="44">Final score</text>
  <rect x="900" y="200" width="600" height="70" fill="#fc0"/>
  <text x="920" y="0" font-size="44"><tspan id="f6">Final</tspan><tspan x="1400">22:40</tspan></text>
  <text id="f0" x="600" y="181" text-anchor="middle" font-size="46">Who won the cup?</text>
  <text id="f1" x="130" y="350" font-size="44">Anna Virtanen</text>
  <text id="f2" x="140" y="530" font-size="60">Mayor resigns</text>
</svg></div></div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.setContent(PAGE);
// f4 to f6 are set down exactly on their plates' middles, in whatever face this machine has.
const MIDDLES = { f4: 335, f5: 135, f6: 235 };
await page.evaluate((middles) => {
  for (const [id, middle] of Object.entries(middles)) {
    const el = document.getElementById(id);
    const b = el.getBBox();
    el.closest('text').setAttribute('y', String(middle - (b.y + b.height / 2)));
  }
}, MIDDLES);
await page.addScriptTag({ content: FIT });
test.after(() => browser.close());

/** A value written into a line and fitted, then painted 4% larger in the same room. */
const RUN = ({ id, value }) => {
  const el = document.getElementById(id);
  el.textContent = value;
  window.refitSvgText();
  const size = parseFloat(getComputedStyle(el).fontSize);
  const lines = el.querySelectorAll('tspan[data-noacg-line]').length || 1;
  const drawn = window.svgFitSizes[id];
  const room = window.svgFitRoom[id];
  window.svgUnsqueeze(el);                       // a condensed line measures narrower than its type
  const larger = window.svgPaintAt(el, value, Math.min(drawn, size * 1.04), room.width, room.height, window.svgLineHeight(el), room, 1, false);
  const out = { size, lines, drawn, holdsLarger: larger.width <= room.width + 0.5 && !larger.tall };
  window.refitSvgText();
  return out;
};

for (const id of ['f0', 'f1', 'f2']) {
  test(`${id}: a value that shrank is as large as its box holds`, async () => {
    let shrunk = 0;
    for (const [length, value] of Object.entries(LADDER_VALUES)) {
      const r = await page.evaluate(RUN, { id, value });
      if (r.size >= r.drawn - 0.01) continue;
      shrunk += 1;
      assert.equal(r.holdsLarger, false, `${length}: set at ${r.size} of ${r.drawn} on ${r.lines} line(s), and the box holds it 4% larger`);
    }
    assert.ok(shrunk >= 2, `only ${shrunk} value(s) shrank, so the rule was hardly asked`);
  });
}

test('a value the box holds stays at its drawn size', async () => {
  const r = await page.evaluate(RUN, { id: 'f0', value: 'Who won?' });
  assert.equal(r.size, 46);
});

test('a wrapped block that fills its room keeps the margin of its plate, top and bottom', async () => {
  let wrapped = 0;
  for (const [length, value] of Object.entries(LADDER_VALUES)) {
    const r = await page.evaluate((text) => {
      const el = document.getElementById('f3');
      el.textContent = text;
      window.refitSvgText();
      const b = el.getBBox();
      const room = window.svgFitRoom.f3;
      return { top: b.y - room.top, bottom: room.top + room.height - b.y - b.height, lines: el.children.length };
    }, value);
    if (r.lines < 2) continue;
    wrapped += 1;
    assert.ok(r.top > -1 && r.bottom > -1, `${length}: ${r.lines} lines stand ${r.top.toFixed(1)} px under the top and ${r.bottom.toFixed(1)} px over the bottom of the room`);
  }
  assert.ok(wrapped >= 2, `only ${wrapped} value(s) wrapped`);
});

test('a centred line that shrank stands on the middle of its box, and keeps its value', async () => {
  for (const value of [LADDER_VALUES.unbroken, 'Lounais-Suomen aluehallintovirasto', LADDER_VALUES.over1]) {
    const r = await page.evaluate((text) => {
      const el = document.getElementById('f4');
      el.textContent = text;
      window.refitSvgText();
      const once = el.outerHTML;
      window.refitSvgText();
      const b = el.getBBox();
      return {
        off: b.y + b.height / 2 - 335, size: parseFloat(getComputedStyle(el).fontSize),
        value: window.svgFitValue(el), settled: once === el.outerHTML,
      };
    }, value);
    assert.ok(r.size < 44, `"${value}" did not shrink, so nothing was asked`);
    assert.ok(Math.abs(r.off) < 0.6, `"${value}" stands ${r.off.toFixed(1)} px off the middle`);
    assert.equal(r.value, value);
    assert.ok(r.settled, 'a second fit gives the same artwork');
  }
  const plain = await page.evaluate(() => {
    const el = document.getElementById('f4');
    el.textContent = 'Final score';
    window.refitSvgText();
    return el.children.length;
  });
  assert.equal(plain, 0, 'at its drawn size it is plain text');
});

test('a shrunk centred line keeps the start of its text, and the text\'s own dy', async () => {
  for (const id of ['f5', 'f6']) {
    for (const value of ['Lounais-Suomen aluehallintovirasto ja muut', LADDER_VALUES.over1]) {
      const r = await page.evaluate(({ id, value }) => {
        const el = document.getElementById(id);
        el.textContent = value;
        window.refitSvgText();
        const b = el.getBBox();
        return { left: b.x, right: b.x + b.width, middle: b.y + b.height / 2, size: parseFloat(getComputedStyle(el).fontSize) };
      }, { id, value });
      assert.ok(r.size < 44, `${id}: "${value}" did not shrink, so nothing was asked`);
      assert.ok(Math.abs(r.middle - MIDDLES[id]) < 0.6, `${id}: "${value}" stands ${(r.middle - MIDDLES[id]).toFixed(1)} px off the middle`);
      assert.ok(r.left > 899 && r.right < 1501, `${id}: "${value}" runs from ${r.left.toFixed(0)} to ${r.right.toFixed(0)}, off its plate`);
    }
  }
});
