// gate: factory
// needs: browser
// guards: src/templates/importedDesign/runtime/svgFit.js, src/components/wizard/import/stageMeasure.ts, e2e/fixtures/illustrator-exports/**, e2e/fixtures/svg-corpus/illustrator-mixed-outlines.svg
//
// A LINE THAT STATES NO text-anchor AND ENDS NEAR ITS BOX'S MIDDLE (#3884). Illustrator writes
// centred text that way, so such a line is centred. But two lines of different widths that start
// on one edge were set from the left, and centring one of them moved it out of its column.
//
// Each board is built as an import builds it and run in the faces it ships. The step's reading of
// the same line is held to the runtime's by scripts/svg-fit-rungs.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const ORIGIN = 'http://svg-shared-edge.harness';
const FACES = "font-family=\"'Inter'\" fill=\"#fff\"";
const board = (lines) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 300" width="1000" height="300">
  <rect id="Panel" x="100" y="50" width="800" height="200" fill="#17191f"/>${lines}</svg>`;
const line = (id, x, y, size, text, extra = '') => `<text id="${id}" x="${x}" y="${y}" ${FACES} font-size="${size}" ${extra}>${text}</text>`;

const BOARDS = {
  issue: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">
  <rect id="Panel" x="692" y="870" width="536" height="136" rx="68" fill="#17191f"/>
  <line x1="834" y1="898" x2="834" y2="978" stroke="#c9a96e"/>
  <text id="Name" x="860" y="928" font-family="Playfair Display" font-size="44" font-weight="600" fill="#ffffff">Aino Mäkelä</text>
  <text id="Role" x="860" y="968" font-family="DM Sans" font-size="21" fill="#d4b883">Presenter</text></svg>`,
  // One line alone near the middle, and two set about it, each with its own left edge.
  alone: board(line('A', 390, 160, 40, 'Aino Mäkelä')),
  // The same edge, but a line that says it is centred is no witness to a left edge.
  stated: board(line('A', 390, 130, 40, 'Aino Mäkelä') + line('B', 440, 200, 20, 'Presenter', 'text-anchor="middle"')),
  // Two lines of one width start together however they were set.
  sameWidth: board(line('A', 390, 130, 40, 'Aino Mäkelä') + line('B', 390, 200, 40, 'Aino Mäkelä')),
  // Lines of one text layer that bind apart, because one of them holds two labels.
  spans: board(`<text ${FACES}><tspan id="A" x="390" y="130" font-size="40">Aino Mäkelä</tspan><tspan id="B" x="390" y="200" font-size="20">Presenter</tspan><tspan id="C" x="700" y="200" font-size="20">22:40</tspan></text>`),
  // Both near the middle, in sizes and widths that are close: the pair gets one answer.
  pair: board(line('A', 400, 130, 44, 'Presenter') + line('B', 400, 200, 40, 'Presenter A')),
  // Hebrew letters set from the right: the edge is the left one.
  hebrew: board(line('A', 390, 130, 40, 'שלום לכולם כאן') + line('B', 390, 200, 20, 'מגישה')),
  // A heading centred in its panel, over a badge whose own words start on the heading's edge.
  badge: board(line('A', 390, 130, 40, 'Aino Mäkelä') + '<rect x="380" y="180" width="140" height="30" fill="#333"/>' + line('B', 390, 200, 20, 'Presenter')),
  // A line on the same edge in another box.
  otherBox: board(line('A', 390, 130, 40, 'Aino Mäkelä') + '<rect x="100" y="260" width="800" height="36" fill="#333"/>' + line('B', 390, 285, 20, 'Presenter')),
};
const EXPORTS = ['choice', 'countdown', 'quiz', 'scoreboard', 'switch', 'ticker', 'title'];
const files = {
  ...Object.fromEntries(EXPORTS.map((name) => [name, `e2e/fixtures/illustrator-exports/${name}.svg`])),
  mixedOutlines: 'e2e/fixtures/svg-corpus/illustrator-mixed-outlines.svg',
};
for (const [name, rel] of Object.entries(files)) BOARDS[name] = readFileSync(root(rel), 'utf8');

const entries = [
  ['assets/svgImport.ts', 'SVG_IMPORT'],
  ['components/wizard/import/svgDefault.ts', 'SVG_DEFAULT'],
  ['templates/importedDesign/svg.ts', 'SVG_TEMPLATE'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));

const seen = await withBundledPage(entries, async (page) => {
  const built = await page.evaluate(async (boards) => {
    const out = {};
    for (const [name, markup] of Object.entries(boards)) {
      const { design } = await window.SVG_DEFAULT.svgDefaultImport(window.SVG_IMPORT.importSvgMarkup(markup), { width: 1920, height: 1080 }, {});
      const { html, css, js } = window.SVG_TEMPLATE.IMPORTED_SVG.create({ designSvg: design });
      out[name] = { html, css, js };
    }
    return out;
  }, BOARDS);
  const context = await page.context().browser().newContext({ viewport: { width: 1920, height: 1080 } });
  const gsap = readFileSync(root('src/assets/gsap.min.js'), 'utf8');
  let document_ = '';
  let files_ = {};
  await context.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: document_ });
    const file = files_[pathname.split('/').pop()];
    if (file) return route.fulfill(file);
    const font = /\/fonts\/([\w-]+\.woff2)$/.exec(pathname);
    return font ? route.fulfill({ path: root(`public/fonts/${font[1]}`), contentType: 'font/woff2' }) : route.abort();
  });
  const graphic = await context.newPage();
  const rows = {};
  for (const [name, { html, css, js }] of Object.entries(built)) {
    document_ = html;
    files_ = {
      'gsap.min.js': { contentType: 'text/javascript', body: gsap },
      'template.js': { contentType: 'text/javascript', body: js },
      'template.css': { contentType: 'text/css', body: css },
    };
    await graphic.goto(`${ORIGIN}/`);
    rows[name] = await graphic.evaluate(async () => {
      await Promise.all([...document.fonts].map((face) => face.load()));
      const drawn = () => Object.fromEntries(Object.keys(window.svgFitAlign).map((id) => {
        const el = document.getElementById(id);
        return [id, { h: window.svgFitAlign[id].h, derived: window.svgFitAlign[id].derived, x: el.getStartPositionOfChar(0).x }];
      }));
      window.refitSvgText();
      const first = drawn();
      // A longer value, and the drawn one back: the reading is the drawing's, never the last value's.
      const f0 = document.getElementById('f0');
      const was = f0.textContent;
      f0.textContent = `${was} ${was}`;
      window.refitSvgText();
      const longer = drawn();
      f0.textContent = was;
      window.refitSvgText();
      const back = drawn();
      // What a behaviour does to a readout beside the line.
      for (const o of document.querySelectorAll('.imported-design-art text')) if (o !== f0) o.setAttribute('text-anchor', 'middle');
      window.refitSvgText();
      return { first, longer, back, rewritten: drawn().f0, room: window.svgFitRoom.f0?.width, size: window.svgFitSizes.f0 };
    });
  }
  await context.close();
  return rows;
});

test('two lines drawn from one left edge both stay on it, whatever is typed', () => {
  for (const pass of ['first', 'longer', 'back']) {
    const { f0, f1 } = seen.issue[pass];
    assert.deepEqual([f0.h, f1.h], ['start', 'start'], pass);
    // Where the first letter is set: its ink may start a little outside.
    assert.deepEqual([f0.x, f1.x], [860, 860], pass);
  }
});

test('an Illustrator line that starts where the one under it does stays there', () => {
  assert.equal(seen.mixedOutlines.first.f0.h, 'start');
  assert.equal(seen.mixedOutlines.first.f0.x, 0);
});

for (const [name, what] of [
  ['spans', 'two lines of one text layer'],
  ['pair', 'two lines of near sizes, both near the middle,'],
  ['hebrew', 'two lines of Hebrew'],
]) test(`${what} on one left edge stay on it`, () => {
  assert.deepEqual(['f0', 'f1'].map((id) => seen[name].first[id].h), ['start', 'start']);
});

test('a line kept on its edge near the middle fills its box to half its type', () => {
  const { room, size } = seen.pair;
  assert.ok(Math.abs(room - (900 - 400 - size / 2)) < 1, `${room}`);
});

test('a line stays on its edge when the text beside it is rewritten on air', () => {
  assert.equal(seen.issue.rewritten.h, 'start');
});

for (const [name, why] of [
  ['alone', 'a line with nothing beside it'],
  ['stated', 'a line that states another alignment'],
  ['sameWidth', 'a line of the same width'],
  ['badge', 'the only line on its edge sits in a badge of its own'],
  ['otherBox', 'a line in another box'],
]) test(`a line near the middle is still centred by ${why}`, () => {
  assert.equal(seen[name].first.f0.h, 'middle');
});

test('the centred lines of the Illustrator exports are still centred', () => {
  const centred = Object.fromEntries(EXPORTS.map((name) => [name, Object.entries(seen[name].first)
    .filter(([, row]) => row.derived && row.h === 'middle').map(([id]) => id)]));
  assert.deepEqual(centred, {
    choice: ['f0', 'f1'], countdown: ['f0'], quiz: ['f0'], scoreboard: ['f0', 'f1', 'f2', 'f3'], switch: ['f0', 'f1'], ticker: ['f0'], title: ['f0', 'f1'],
  });
});
