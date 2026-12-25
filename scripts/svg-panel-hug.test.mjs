// gate: factory
// needs: browser
// guards: src/templates/importedDesign/runtime/svgGrowth.js, src/templates/importedDesign/runtime/svgFit.js, src/templates/importedDesign/runtime/svgFitBoot.js, src/templates/importedDesign/runtime/svgShapeShift.js
//
// A PANEL FITS ITS TEXT, SHORT OR LONG (owner, 2026-12-23), and the operator is told when the text is
// too small or too long. The three rules on small drawings, the runtime alone in a blank page:
//
//   hug       a row marked `hug` closes its panel up around a short value, with the margin the design
//             keeps beside its text, and each plate of a stack answers for its own line
//   smallest  text painted under SVG_FIT_SMALLEST is reported, at whatever share of its drawn size
//   max       a value over its line's character limit is reported and still shown whole
//
// The closing up has limits, each a drawing below: it takes what is drawn beside the panel with it and
// nothing from another row, stops at an icon in the panel or at a layer that stays, and never happens
// where the panel is shown through a mask or has a picture drawn right across it.
//
//   node --test scripts/svg-panel-hug.test.mjs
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
  LAYOUT_EL_ATTR: 'data-noacg-el',
};
const RUNTIME = ['svgFit', 'svgShapeShift', 'svgGrowth'].map((name) => {
  let js = readFileSync(root(`src/templates/importedDesign/runtime/${name}.js`), 'utf8').replace(/\r\n/g, '\n');
  for (const [token, value] of Object.entries(TOKENS)) js = js.split(`__${token}__`).join(value);
  assert.equal(/__[A-Z][A-Z0-9_]*__/.exec(js), null, `every token of ${name}.js is filled`);
  return js;
}).join('\n');

const browser = await chromium.launch();
test.after(() => browser.close());

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const row = (el, axis = 'x', more = {}) => ({ el, axis, safe: 0.04, ...(axis === 'x' ? { hug: true } : {}), ...more });

/** One drawing on a 1920x1080 frame, driven through each set of values in turn. */
async function drive(art, rules, steps, { lines = [], smallest } = {}) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.setContent(`<!doctype html><html><body style="margin:0"><div class="${TOKENS.PREFIX}-box"><div class="${TOKENS.PREFIX}-art">
<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080" style="display:block" font-family="sans-serif" fill="#fff">${art}</svg></div></div></body></html>`);
  await page.addScriptTag({ content: RUNTIME });
  const out = await page.evaluate(({ rules, lines, steps, smallest }) => {
    window.NOACG_LAYOUT = { version: 1, rules, lines };
    if (smallest != null) window.SVG_FIT_SMALLEST = smallest;
    const shapes = [...document.querySelectorAll('svg [id]')];
    const read = () => Object.fromEntries(shapes.map((el) => {
      const r = el.getBoundingClientRect();
      return [el.id, { left: r.left, right: r.right, width: r.width, top: r.top, height: r.height, size: parseFloat(getComputedStyle(el).fontSize), text: el.textContent }];
    }));
    const drawn = read();
    window.svgRestAndMeasure();
    window.fitSvgText();
    const seen = steps.map((values) => {
      for (const id in values) document.getElementById(id).textContent = values[id];
      window.fitSvgText();
      const first = read();
      const own = Object.fromEntries(shapes.filter((el) => el.getBBox && el.parentNode.getScreenCTM).map((el) => {
        const b = el.getBBox();
        const m = el.parentNode.getScreenCTM().inverse().multiply(el.getScreenCTM());
        return [el.id, { top: b.y + m.f, height: b.height }];
      }));
      window.refitSvgText();
      return { ...first, own, again: JSON.stringify(read()) === JSON.stringify(first), over: window.noacgTextOverflow() };
    });
    window.svgLayoutRest();
    return { drawn, seen, rested: read() };
  }, { rules, lines, steps, smallest });
  await page.close();
  for (const [i, s] of out.seen.entries()) assert.ok(s.again, `step ${i}: a second pass gives the same artwork`);
  return out;
}
const near = (a, b, what, tol = 2) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a.toFixed(1)} should be ${b.toFixed(1)}`);

const NAME = `<rect id="plate" data-noacg-el="g0" x="120" y="800" width="900" height="100" fill="#123"/>
  <text id="f0" x="160" y="866" font-size="48">Anna Virtanen</text>`;

test('a short name closes its panel up, with the drawn margin on both sides, and a long one widens it', async () => {
  const { drawn, seen, rested } = await drive(NAME, [row('g0')], [{ f0: 'Li Wu' }, { f0: 'Anna Maria Virtanen-Korhonen-Lindqvist af Ekenstam' }]);
  const [short, long] = seen;
  assert.equal(short.plate.left, 120, 'the anchored edge stays');
  near(short.plate.right - short.f0.right, 40, 'the margin after the name is the one before it');
  assert.ok(long.plate.right > 1020, `a long name widens the panel (${long.plate.right})`);
  assert.equal(long.f0.size, 48, 'at the drawn size');
  assert.deepEqual(rested.plate, drawn.plate, 'and the design comes back');
});

test('without `hug` the panel is never narrower than it was drawn', async () => {
  const { seen } = await drive(NAME, [{ el: 'g0', axis: 'x', safe: 0.04 }], [{ f0: 'Li Wu' }]);
  assert.equal(seen[0].plate.width, 900);
});

const STACK = `${NAME}
  <rect id="role" data-noacg-el="g1" x="120" y="908" width="600" height="60" fill="#c33"/>
  <text id="f1" x="160" y="948" font-size="28">Captain</text>`;

test('each plate of a stack fits its own line, and neither moves the other', async () => {
  const { seen } = await drive(STACK, [row('g0'), row('g1')], [
    { f0: 'Li Wu', f1: 'Deputy Minister for Foreign Trade and Regional Development' },
    { f0: 'Anna Maria Virtanen-Korhonen-Lindqvist', f1: 'Host' },
  ]);
  for (const s of seen) {
    near(s.plate.right - s.f0.right, 40, 'the name plate keeps its margin');
    near(s.role.right - s.f1.right, 40, 'the role plate keeps its margin');
    assert.equal(s.f1.size, 28, 'the role keeps its size');
    assert.equal(s.plate.left, 120);
    assert.equal(s.role.left, 120);
  }
});

test('plates in a row travel with the edge before them, their words on them, also when a word wraps', async () => {
  const art = `<rect id="tag" data-noacg-el="g0" x="120" y="820" width="260" height="88" fill="#25f"/>
    <rect id="aim" data-noacg-el="g1 g2" x="388" y="820" width="640" height="88" fill="#123"/>
    <rect id="under" data-noacg-el="g3" x="120" y="916" width="900" height="60" fill="#345"/>
    <text id="f0" x="148" y="876" font-size="36">FOLLOW</text>
    <text id="f1" x="420" y="880" font-size="44">@studio</text>
    <text id="f2" x="148" y="956" font-size="28">Every Friday</text>`;
  const { seen } = await drive(art, [row('g3'), row('g1'), row('g2', 'y'), row('g0')], [
    { f0: 'GO', f1: 'Now', f2: 'New graphics every single Friday evening' },
    { f0: 'FOLLOW US TODAY', f1: 'Deputy Minister for Foreign Trade and Regional Development and Northern Affairs, on every channel', f2: 'A' },
  ]);
  for (const [i, s] of seen.entries()) {
    near(s.aim.left - s.tag.right, 8, `step ${i}: the gap between the two plates is as drawn`);
    near(s.f1.left - s.aim.left, 32, `step ${i}: the word stays where it was drawn on its plate`, 4);
    assert.ok(s.f1.right <= s.aim.right + 1, `step ${i}: and inside it`);
    assert.equal(s.under.left, 120, `step ${i}: the plate in the row below stays`);
  }
  assert.ok(seen[1].aim.top < 820, 'the second plate grew a line');
});

test('what is drawn beside a stack stands as far off its widest plate as it was drawn', async () => {
  const art = `${STACK}<rect id="logo" x="1028" y="800" width="168" height="168" fill="#fc0"/><circle id="clock" cx="1800" cy="850" r="40"/>`;
  const { drawn, seen } = await drive(art, [row('g0'), row('g1')], [{ f0: 'Li Wu', f1: 'Host' }, { f0: 'Li Wu', f1: 'Deputy Minister for Trade' }]);
  for (const s of seen) {
    near(s.logo.left - Math.max(s.plate.right, s.role.right), 8, 'the logo keeps its gap');
    assert.deepEqual(s.clock.left, drawn.clock.left, 'a clock in the far corner stays');
  }
});

test('a panel stops closing up at what is drawn in it, and at what stays beside it', async () => {
  const icon = await drive(`${NAME}<circle id="dot" cx="960" cy="850" r="20" fill="red"/>`, [row('g0')], [{ f0: 'Li' }]);
  assert.ok(icon.seen[0].plate.right >= icon.seen[0].dot.right, 'the icon stays on the panel');
  // The plate below has no rule, so it stays as drawn and the logo beside both may not run into it.
  const beside = await drive(`${NAME}<rect id="fixed" x="120" y="908" width="900" height="60" fill="#345"/>
    <rect id="logo" x="1028" y="800" width="168" height="168" fill="#fc0"/>`, [row('g0')], [{ f0: 'Li' }]);
  assert.ok(beside.seen[0].logo.left >= beside.seen[0].fixed.right, 'the logo stays clear of the plate that stays');
});

test('a masked panel and one under a picture from edge to edge keep their drawn width', async () => {
  const masked = await drive(`<mask id="m"><rect x="120" y="800" width="900" height="100" fill="#fff"/></mask><g mask="url(#m)">${NAME}</g>`, [row('g0')], [{ f0: 'Li' }]);
  assert.equal(masked.seen[0].plate.width, 900, 'masked');
  const picture = await drive(`${NAME.replace('<text', `<image id="pic" x="120" y="800" width="900" height="100" href="${PIXEL}"/><text`)}`, [row('g0')], [{ f0: 'Li' }]);
  assert.equal(picture.seen[0].plate.width, 900, 'under a picture');
});

test('a line drawn along the plate from the outside closes up with it, and a tab on its edge holds it', async () => {
  for (const [y, what] of [[900, 'under'], [794, 'over']]) {
    const { seen, rested, drawn } = await drive(`${NAME}<rect id="line" x="120" y="${y}" width="900" height="6" fill="#fc0"/>`, [row('g0')], [{ f0: 'Li Wu' }, { f0: 'Anna Maria Virtanen-Korhonen-Lindqvist af Ekenstam' }]);
    assert.ok(seen[0].plate.width < 400, what);
    for (const s of seen) near(s.line.right, s.plate.right, `the line ${what} the plate ends where the plate does`, 0.5);
    assert.deepEqual(rested.line, drawn.line);
  }
  const tab = await drive(`${NAME}<rect id="tab" x="820" y="750" width="200" height="50" fill="#fc0"/>`, [row('g0')], [{ f0: 'Li' }]);
  assert.ok(tab.seen[0].plate.right >= tab.seen[0].tab.right, 'the tab keeps a plate under it');
  const wave = await drive(`${NAME}<path id="wave" d="M120 900 L120 880 Q345 860 570 880 Q795 900 1020 880 L1020 900Z" fill="#fc0"/>`, [row('g0')], [{ f0: 'Li' }]);
  near(wave.seen[0].wave.right, wave.seen[0].plate.right, 'a drawn wave is not folded', 0.5);
  const smooth = await drive(`${NAME}<path id="wave" d="M120 900 L120 880 Q345 860 570 880 T1020 880 L1020 900Z" fill="#fc0"/>`, [row('g0')], [{ f0: 'Li' }]);
  assert.equal(smooth.seen[0].plate.width, 900, 'a smooth curve across the middle has no run to give');
  assert.ok(wave.seen[0].plate.width >= 675, `${wave.seen[0].plate.width}: no further than its straight run`);
});

test('a line between two plates ends where the wider of them does', async () => {
  for (const line of ['y="900" width="900" height="6"', 'y="898" width="900" height="10"']) {
    const { seen, rested, drawn } = await drive(`${NAME}<rect id="role" data-noacg-el="g1" x="120" y="906" width="900" height="60" fill="#c33"/>
      <rect id="line" x="120" ${line} fill="#fc0"/><text id="f1" x="160" y="948" font-size="34">Captain</text>`, [row('g0'), row('g1')],
      [{ f0: 'Li Wu', f1: 'Host' }, { f0: 'Li', f1: 'Deputy Minister for Foreign Trade' }, { f0: 'Anna Maria Virtanen-Korhonen-Lindqvist af', f1: 'Host' }]);
    for (const s of seen) near(s.line.right, Math.max(s.plate.right, s.role.right), s.f0.text, 0.5);
    assert.deepEqual(rested.line, drawn.line);
  }
});

test('a cleared plate closes the way it was set: to its middle, or to its right', async () => {
  const centred = await drive(`<rect id="plate" data-noacg-el="g0" x="460" y="800" width="1000" height="100" fill="#123"/><text id="f0" x="960" y="866" font-size="48" text-anchor="middle">Championship final</text>`, [row('g0')], [{ f0: '' }]);
  near(centred.seen[0].plate.left + centred.seen[0].plate.right, 1920, 'centred', 1);
  const right = await drive(`<rect id="plate" data-noacg-el="g0" x="900" y="800" width="900" height="100" fill="#123"/><text id="f0" x="1760" y="866" font-size="48" text-anchor="end">Anna Virtanen</text>`, [row('g0')], [{ f0: 'Li' }, { f0: '' }]);
  for (const s of right.seen) near(s.plate.right, 1800, 'right', 1);
  assert.ok(right.seen[1].plate.width <= right.seen[0].plate.width);
});

test('a layer too far off to come in with a plate is never pulled in, whatever the other plate does', async () => {
  for (const x of [1500, 1640]) {
    const { seen } = await drive(`${STACK}<rect id="logo" x="${x}" y="800" width="168" height="168" fill="#fc0"/>`, [row('g0'), row('g1')],
      ['Host', '', 'Deputy Minister for Foreign Trade and Region', 'Deputy Minister for Foreign Trade and Regional A'].map((f1) => ({ f0: 'Li Wu', f1 })));
    for (const s of seen) assert.equal(s.logo.left, x, `role "${s.f1.text}"`);
  }
});

test('a plate beside a short one widens into the room that leaves, whatever the order of the rows', async () => {
  const art = `<rect id="name" data-noacg-el="g0" x="120" y="800" width="800" height="100" fill="#123"/>
    <rect id="role" data-noacg-el="g1" x="928" y="800" width="700" height="100" fill="#c33"/>
    <text id="f0" x="160" y="866" font-size="48">Anna Virtanen</text><text id="f1" x="968" y="866" font-size="48">Captain</text>`;
  const values = [{ f0: 'Anna Maria Virtanen-Korhonen-Lindqvist af Ek', f1: 'Host' }];
  const one = (await drive(art, [row('g0'), row('g1')], values)).seen[0];
  const other = (await drive(art, [row('g1'), row('g0')], values)).seen[0];
  assert.equal(one.f0.size, 48);
  assert.deepEqual(one, other);
});

test('a cleared field closes its plate as far as it goes, and never opens it', async () => {
  const { seen } = await drive(STACK, [row('g0'), row('g1')], [{ f0: 'Anna', f1: 'Host' }, { f0: 'Anna', f1: '' }, { f0: 'Anna', f1: 'Host' }]);
  assert.ok(seen[1].role.width <= seen[0].role.width, `${seen[1].role.width} is no wider than ${seen[0].role.width}`);
  assert.deepEqual(seen[2], seen[0], 'the same values give the same picture, whatever came between');
});

test('a centred title closes up from both sides and stays centred', async () => {
  const { seen } = await drive(`<rect id="plate" data-noacg-el="g0" x="460" y="400" width="1000" height="160" fill="#123"/>
    <text id="f0" x="960" y="500" font-size="80" text-anchor="middle">THE WEEKLY SHOW</text>`, [row('g0')], [{ f0: 'REPLAY' }]);
  near((seen[0].plate.left + seen[0].plate.right) / 2, 960, 'the panel');
  near((seen[0].f0.left + seen[0].f0.right) / 2, 960, 'the title');
  assert.ok(seen[0].plate.width < 1000);
});

test('plates drawn against the side they would leave keep their width, a whole row or stack alike', async () => {
  const plate = (n, x, y, w, h = 120) => `<rect id="p${n}" data-noacg-el="g${n}" x="${x}" y="${y}" width="${w}" height="${h}" fill="#123"/>
    <text id="f${n}" x="${x + 30}" y="${y + h * 0.7}" font-size="36">NEWS ${n}</text>`;
  const rail = '<rect x="1092" y="80" width="8" height="120" fill="#fc0"/>';
  const logo = '<rect x="600" y="800" width="168" height="168" fill="#c33"/>';
  for (const [what, art] of Object.entries({
    'an ident in the corner': plate(0, 1100, 80, 700),
    'one with a rail before it': rail + plate(0, 1100, 80, 700),
    'two in a row': plate(0, 1000, 80, 400) + plate(1, 1408, 80, 392),
    'two in a stack beside a logo': logo + plate(0, 848, 800, 900, 100) + plate(1, 848, 908, 900, 60),
  })) {
    const two = art.includes('id="p1"');
    const rules = two ? [row('g0'), row('g1')] : [row('g0')];
    const { drawn, seen } = await drive(art, rules, [two ? { f0: 'A', f1: 'A' } : { f0: 'A' }]);
    assert.deepEqual(seen[0].p0, drawn.p0, what);
    if (two) assert.deepEqual(seen[0].p1, drawn.p1, what);
  }
  // The second plate of a row that starts on the left closes up, and so does one the author capped.
  const follows = await drive(plate(0, 120, 800, 800) + plate(1, 928, 800, 700), [row('g0'), row('g1')], [{ f1: 'A' }]);
  assert.ok(follows.seen[0].p1.width < 300, `${follows.seen[0].p1.width}`);
  const ticker = await drive('<rect x="120" y="940" width="1760" height="60" fill="#c33"/>' + plate(0, 120, 800, 800, 100), [row('g0')], [{ f0: 'A' }]);
  assert.ok(ticker.seen[0].p0.width < 300, `beside a long ticker: ${ticker.seen[0].p0.width}`);
  const capped = await drive(plate(0, 1100, 80, 700), [row('g0', 'x', { cap: 0.05 })], [{ f0: 'A' }]);
  assert.ok(capped.seen[0].p0.width < 300, `${capped.seen[0].p0.width}`);
});

test('text painted under the smallest size is reported, and 0 turns that off', async () => {
  const art = `<rect id="box" x="120" y="800" width="300" height="40" fill="#123"/><text id="f0" x="130" y="830" font-size="30">Anna Virtanen</text>`;
  const long = [{ f0: 'Anna' }, { f0: 'Anna Maria Virtanen-Lindqvist' }];
  const on = (await drive(art, [], long)).seen;
  assert.ok(on[1].f0.size < 24 && on[1].f0.size > 30 * 0.55, `the case is small type above the 55% line (${on[1].f0.size})`);
  assert.deepEqual(on.map((s) => s.over), [[], ['f0']]);
  assert.deepEqual((await drive(art, [], long, { smallest: 0 })).seen[1].over, []);
  // Type drawn flat is as small as it stands, however wide: 60 px type down to about 40, at half its height.
  const wide = (line) => `<rect id="box" x="120" y="800" width="600" height="70" fill="#123"/><text id="f0" ${line} font-size="60">Anna Virtanen</text>`;
  const upright = (await drive(wide('x="140" y="852"'), [], long)).seen[1];
  const flat = (await drive(wide('x="140" y="852" transform="matrix(1 0 0 0.5 0 426)"'), [], long)).seen[1];
  assert.ok(upright.f0.size > 33 && flat.f0.size > 33 && flat.f0.size < 48, `${upright.f0.size} and ${flat.f0.size}`);
  assert.deepEqual([upright.over, flat.over], [[], ['f0']]);
  // Type the designer drew small is the design, not a fault of the value.
  const small = await drive(art.replace('font-size="30"', 'font-size="18"'), [], [{ f0: 'Anna' }]);
  assert.deepEqual(small.seen[0].over, []);
});

test('a value over its character limit is reported and shown whole', async () => {
  const seen = (await drive(NAME, [row('g0')], [{ f0: 'Anna' }, { f0: 'Annabella' }, { f0: 'An😀na' }], { lines: [{ el: 'f0', max: 5 }] })).seen;
  assert.deepEqual(seen.map((s) => s.over), [[], ['f0'], []]);
  assert.equal(seen[1].f0.text, 'Annabella');
});

test('a panel drawn in a turned or mirrored group grows as the same panel drawn level', async () => {
  // A plate near the bottom of the picture, its text centred on its height. The plate on top of it
  // is left out of the groups on their side, where nothing travels (svgCollectFollowers).
  const art = (open, close, kicker) => `<g transform="translate(960,900) ${open}">
    ${kicker ? `<rect id="kicker" transform="${close}" x="-600" y="-180" width="300" height="60" fill="#c33"/>` : ''}
    <rect id="plate" data-noacg-el="g0" transform="${close}" x="-600" y="-110" width="1200" height="180" fill="#123"/>
    <text id="f0" transform="${close}" x="-560" y="-6" font-size="44">Which hill is the highest?</text></g>`;
  const long = [{ f0: 'Which of these five hills in the north is the highest one of all, and by how many metres does it stand over the next, measured from the sea? '.repeat(2) }];
  for (const [open, close, kicker] of [
    ['rotate(-90)', 'rotate(90)', false], ['rotate(90)', 'rotate(-90)', false],
    ['rotate(180)', 'rotate(180)', true], ['scale(1,-1)', 'scale(1,-1)', true],
  ]) {
    const level = await drive(art('', '', kicker), [row('g0', 'y')], long);
    const turned = await drive(art(open, close, kicker), [row('g0', 'y')], long);
    const grown = level.drawn.plate.top - level.seen[0].plate.top;
    assert.ok(grown > 40, `the level plate grows upwards (${grown.toFixed(1)})`);
    for (const id of Object.keys(level.drawn)) {
      for (const side of ['left', 'top']) near(turned.seen[0][id][side], level.seen[0][id][side], `${open}: ${id} ${side}`);
    }
    assert.deepEqual(turned.rested.plate, turned.drawn.plate, 'and the design comes back');
  }
});

test('a tilted panel grows around its lines as the same panel drawn level does', async () => {
  const headline = 'Parliament votes tonight on the new energy bill after a long debate in the chamber';
  const seenAt = (y, turn) => drive(`<g transform="translate(560,${y}) rotate(${turn})">
    <rect id="plate" data-noacg-el="g0" width="900" height="130" fill="#123"/>
    <text id="f0" x="40" y="34" font-size="24">BREAKING NEWS</text>
    <text id="f1" x="40" y="102" font-size="64">Vote tonight</text></g>`, [row('g0', 'y')], [{ f1: headline }]);
  // Growing down, then up, each read in the drawing's own coordinates.
  for (const y of [200, 850]) {
    const level = (await seenAt(y, 0)).seen[0].own;
    assert.ok(level.plate.height > 250, `the level panel grew (${level.plate.height})`);
    for (const turn of [-4, 4, -12, 12]) {
      const own = (await seenAt(y, turn)).seen[0].own;
      for (const id of ['plate', 'f0', 'f1']) for (const key of ['top', 'height']) {
        near(own[id][key], level[id][key], `at ${turn} degrees from ${y}, ${id} ${key}`);
      }
    }
  }
});

test('a stretched and tilted group is not read as one on its side', async () => {
  const { seen } = await drive(`<g transform="translate(960,640) rotate(-30) scale(.5,1)">
    <rect id="plate" data-noacg-el="g0" x="-150" y="-60" width="300" height="100" fill="#123"/>
    <text id="f0" x="0" y="0" font-size="30" text-anchor="middle">Mika</text></g>`,
  [row('g0', 'y')], [{ f0: 'Which hill is the highest of the five hills in the north of the country' }]);
  const { plate, f0 } = seen[0];
  near((f0.left + f0.right) / 2, (plate.left + plate.right) / 2, 'the text stays on the middle of its plate, across', 6);
  near(f0.top + f0.height / 2, plate.top + plate.height / 2, 'and down', 6);
});
