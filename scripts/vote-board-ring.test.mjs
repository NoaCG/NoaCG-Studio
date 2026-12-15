// gate: factory
// needs: browser
// guards: src/assets/svgImport.ts, src/templates/behaviours/**, src/templates/importedDesign/**, src/components/wizard/import/draft.ts, src/preview/composeDocument.ts
//
// A VOTE BOARD DRAWN AS A RING SHOWS THE SHARES IN IT (issue #2344, option B).
//
// The designer draws ONE layer named `Ring`: a filled circle is a pie, a circle with no fill and a
// stroke is a donut. NoaCG paints the shares into it as arcs, one per option in option order,
// clockwise from the top, in each option's `Bar N` colour. Centre, radius and thickness are the
// drawing's own. Checked ON SCREEN: the point in the middle of each option's expected arc, and
// points just inside both its ends, must be painted in that option's colour; an option with no
// votes paints nothing; an empty round leaves the ring as drawn.
//
// Boards: a pie and a donut, three options with drawn bars; a donut whose LAYER is named Ring
// (a group holding the circle); a donut styled through a class (how
// Illustrator writes one) inside a scaled group, four options, no bars at all, so its colours come
// from the ring's own; a donut whose invisible fill an exporter wrote at zero opacity, placed in
// percentages, beside bars drawn over their own tracks; and a board without a Ring, which must emit
// no ring painter at all.
//
// All on the real import, the real proposal and the real composer, in Chromium, on a clock this
// file drives (scripts/driven-clock.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';
import { measured } from './measured.mjs';

const entry = (rel) => fileURLToPath(new URL(`../src/${rel}`, import.meta.url));
const SPECS = [
  { entry: entry('assets/svgImport.ts'), globalName: 'NOACG_SVG' },
  { entry: entry('templates/behaviours/naming.ts'), globalName: 'NOACG_NAMING' },
  { entry: entry('components/wizard/import/draft.ts'), globalName: 'NOACG_DRAFT' },
  { entry: entry('templates/importedDesign/svg.ts'), globalName: 'NOACG_IMPORTED' },
  { entry: entry('preview/composeDocument.ts'), globalName: 'NOACG_COMPOSE' },
];

const CX = 1300;
const CY = 540;
const R = 300;
const STROKE = 90;
const BAR_INKS = ['#e63946', '#2a9d8f', '#f4a261', '#457b9d'];

/** A full-frame vote board: the question, the options on the left, and the ring on the right. */
function board({ ring, options, bars }) {
  const rows = Array.from({ length: options }, (_, i) => {
    const n = i + 1;
    const y = 300 + i * 140;
    return `<text id="Option_x20_${n}" data-name="Option ${n}" x="160" y="${y}" font-size="40" fill="#fff">Option ${n}</text>`
      + `<text id="Figure_x20_${n}" data-name="Percent ${n}" x="560" y="${y}" font-size="40" fill="#fff">0%</text>`
      + (bars === 'grouped'
        // A bar drawn over its own track, in one group: its colour is the one on top.
        ? `<g id="Bar_x20_${n}" data-name="Bar ${n}"><rect x="160" y="${y + 20}" width="480" height="24" fill="#333a44"/><rect x="160" y="${y + 20}" width="300" height="24" fill="${BAR_INKS[i]}"/></g>`
        : bars ? `<rect id="Bar_x20_${n}" data-name="Bar ${n}" x="160" y="${y + 20}" width="480" height="24" fill="${BAR_INKS[i]}"/>` : '');
  });
  const drawn = {
    pie: `<circle id="Ring" cx="${CX}" cy="${CY}" r="${R}" fill="#2b3442"/>`,
    donut: `<circle id="Ring" cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="#2b3442" stroke-width="${STROKE}"/>`,
    // As Illustrator writes it: the paint in a class, and the ring inside a group it scaled.
    classed: `<g transform="translate(${CX} ${CY}) scale(0.8) translate(${-CX} ${-CY})"><circle id="Ring" class="st9" cx="${CX}" cy="${CY}" r="${R}"/></g>`,
    // A layer named Ring holding its circle: how a layer, rather than the object, exports.
    grouped: `<g id="Ring"><circle cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="#2b3442" stroke-width="${STROKE}"/></g>`,
    // A donut whose fill an exporter wrote at zero opacity, placed in percentages of the frame.
    clear: `<circle id="Ring" cx="${(CX / 1920) * 100}%" cy="50%" r="${R}" fill="#ffffff" fill-opacity="0" stroke="#2b3442" stroke-width="${STROKE}"/>`,
    // A donut inside a group that rounds its line ends: the arcs must still end on their shares.
    capped: `<g stroke-linecap="round"><circle id="Ring" cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="#2b3442" stroke-width="${STROKE}"/></g>`,
    // A donut moved and scaled by a CSS transform in its class (where the importer puts inline
    // styles), about its own centre.
    moved: `<circle id="Ring" class="mv" cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="#2b3442" stroke-width="${STROKE}"/>`,
    none: '',
  }[ring];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">`
    + `<style>.st9{fill:none;stroke:#1d6fd8;stroke-width:${STROKE}px;}`
    + `.mv{transform-box:fill-box;transform-origin:center;transform:translate(-160px,60px) scale(0.75);}</style>`
    + `<rect id="Backplate" x="0" y="0" width="1920" height="1080" fill="#0D1017"/>`
    + `<text id="Question" x="160" y="140" font-size="56" fill="#fff">Which one?</text>`
    + rows.join('')
    + drawn
    + `</svg>`;
}

/** Runs in the browser: build the board as the wizard would, take it, land each round, and read
 *  what is painted around the ring after each. */
const RING = async ({ markup, rounds }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const draft = window.__importDraft(svg);
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions(draft) });
  const options = template.fields.find((f) => f.title === 'Options');
  if (!options) return { error: `no Options field (behaviour ${JSON.stringify(draft.svgBehaviour?.kind)})` };
  const ringPainter = /function noacgRing\(/.test(template.js);
  const w = await window.__mountDesign(template);
  const named = w.document.querySelector('#Ring, [data-name="Ring"]');
  if (!named) return { error: 'no Ring', ringPainter };
  const ring = named.matches('circle, ellipse') ? named : named.querySelector('circle, ellipse');
  // Where the ring is on screen, and how thick, read off the drawing through every transform.
  const ctm = ring.getScreenCTM();
  const cx = ring.cx.baseVal.value;
  const cy = ring.cy.baseVal.value;
  const r = ring.r.baseVal.value;
  const centre = { x: ctm.a * cx + ctm.c * cy + ctm.e, y: ctm.b * cx + ctm.d * cy + ctm.f };
  const scale = Math.hypot(ctm.a, ctm.b);
  const style = w.getComputedStyle(ring);
  const donut = style.fill === 'none' || style.fillOpacity === '0';
  const mid = donut ? r * scale : (r * scale) / 2;   // the middle of what is painted
  // Read now: the style is live, and empties once the frame is taken down below.
  const stroke = parseFloat(style.strokeWidth);
  const barInks = [...w.document.querySelectorAll('[data-name^="Bar "], [id^="Bar_x20_"]')].filter((b, i, all) => all.indexOf(b) === i)
    .map((b) => w.getComputedStyle(b.matches('g') ? b.lastElementChild : b).fill);
  /** What colour the screen shows at `turn` (0..1 clockwise from the top), on the painted band. */
  const at = (turn) => {
    const a = turn * 2 * Math.PI;
    const x = centre.x + Math.sin(a) * mid;
    const y = centre.y - Math.cos(a) * mid;
    const el = w.document.elementFromPoint(x, y);
    if (!el) return null;
    if (el === ring) return 'ring';
    const ink = w.getComputedStyle(el).stroke;
    return ink && ink !== 'none' ? ink : w.getComputedStyle(el).fill;
  };
  const say = (shares) => JSON.stringify({ [options.field]: shares.map((s, i) => `Option ${i + 1} | ${s}`).join('\n') });
  w.update(say(rounds[0]));
  w.play();
  w.__advance(4000);
  const out = [];
  for (const shares of rounds) {
    w.update(say(shares));
    w.__advance(4000);
    const total = shares.reduce((a, b) => a + b, 0);
    let start = 0;
    const arcs = shares.map((s) => {
      const share = total > 0 ? s / total : 0;
      const arc = { share, inks: share > 0 ? [at(start + share / 2), at(start + Math.min(0.01, share / 4)), at(start + share - Math.min(0.01, share / 4))] : [] };
      start += share;
      return arc;
    });
    // Painted elements over the ring: their width must be the drawing's band, on its circle.
    const painted = [...ring.parentNode.querySelectorAll('circle')].filter((c) => c !== ring && c.getAttribute('data-noacg-ring') !== null);
    out.push({
      shares,
      arcs,
      // An empty round: every point on the band shows the drawn ring.
      empty: total === 0 ? [0.1, 0.35, 0.6, 0.85].map(at) : null,
      geometry: painted.map((c) => ({
        r: parseFloat(c.getAttribute('r')),
        width: parseFloat(w.getComputedStyle(c).strokeWidth),
      })),
    });
  }
  document.getElementById('fx')?.remove();
  return {
    ringPainter, donut, r, rounds: out,
    barInks,
    stroke };
};

/** Runs in the browser: a board without a Ring builds with no ring painter in it. */
const PLAIN = async ({ markup }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const draft = window.__importDraft(svg);
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions(draft) });
  return {
    vote: !!template.fields.find((f) => f.title === 'Options'),
    ringPainter: /noacgRing/.test(template.js),
    ringRule: /"ring":/.test(template.js),
    // A named circle is offered to the ring alone, never to another role's picker.
    winner: draft.svgBehaviour?.rows?.[0]?.winner ?? '',
    // ...and a ring is a circle: a shape named Pie is not proposed as one.
    ring: draft.svgBehaviour?.ring ?? '',
  };
};

const ROUNDS3 = [[0, 0, 0], [50, 50, 0], [100, 0, 0], [20, 30, 50], [0, 0, 7]];
const ROUNDS4 = [[0, 0, 0, 0], [1, 1, 1, 1], [10, 0, 30, 60], [0, 100, 0, 0]];
const CASES = {
  pie: { markup: board({ ring: 'pie', options: 3, bars: true }), rounds: ROUNDS3, bars: true },
  donut: { markup: board({ ring: 'donut', options: 3, bars: true }), rounds: ROUNDS3, bars: true },
  grouped: { markup: board({ ring: 'grouped', options: 3, bars: true }), rounds: ROUNDS3, bars: true },
  clear: { markup: board({ ring: 'clear', options: 3, bars: 'grouped' }), rounds: ROUNDS3, bars: true },
  capped: { markup: board({ ring: 'capped', options: 3, bars: true }), rounds: ROUNDS3, bars: true },
  moved: { markup: board({ ring: 'moved', options: 3, bars: true }), rounds: ROUNDS3, bars: true },
  classed: { markup: board({ ring: 'classed', options: 4, bars: false }), rounds: ROUNDS4, bars: false },
};

const { runs, plain } = await withBundledPage(SPECS, async (page) => {
  await installDrivenPage(page);
  const out = {};
  for (const [name, c] of Object.entries(CASES)) out[name] = await page.evaluate(RING, c);
  const dot = '<circle id="Winner_x20_1" data-name="Winner 1" cx="700" cy="320" r="12" fill="#ffd400"/>'
    + '<path id="Pie" d="M1100,300H1500V700H1100Z" fill="#2b3442"/></svg>';
  const without = await page.evaluate(PLAIN, { markup: board({ ring: 'none', options: 3, bars: true }).replace('</svg>', dot) });
  return { runs: out, plain: without };
});

measured(Object.values(runs).reduce((n, run) => n + (run.rounds?.length ?? 0), 0), 'vote rings voted');

for (const name of Object.keys(CASES)) {
  test(`a ${name} ring shows every option's share as its own arc, clockwise from the top`, () => {
    const run = runs[name];
    assert.equal(run.error, undefined, run.error);
    assert.ok(run.ringPainter, 'the ring painter is emitted');
    assert.equal(run.barInks.length, CASES[name].bars ? run.rounds[0].shares.length : 0, 'the bars drawn');
    const off = [];
    for (const round of run.rounds) {
      const inks = round.arcs.map((arc) => arc.inks[0]).filter(Boolean);
      round.arcs.forEach((arc, i) => {
        if (arc.share === 0) return;
        const want = run.barInks.length ? run.barInks[i] : null;
        for (const got of arc.inks) {
          if (got === 'ring' || got === null) off.push(`${round.shares}: option ${i + 1} shows the drawn ring, not its arc`);
          else if (want && got !== want) off.push(`${round.shares}: option ${i + 1} is ${got}, its bar is ${want}`);
        }
        // Without bars, every option still has a colour of its own.
        if (!want && new Set(inks).size !== inks.length) off.push(`${round.shares}: two options share a colour (${inks})`);
      });
      if (round.empty && round.empty.some((got) => got !== 'ring')) off.push(`${round.shares}: an empty round paints over the ring (${round.empty})`);
      if (round.geometry.length !== round.shares.length) off.push(`${round.shares}: ${round.geometry.length} arcs painted for ${round.shares.length} options`);
      for (const g of round.geometry) {
        const wantR = run.donut ? run.r : run.r / 2;
        const wantW = run.donut ? run.stroke : run.r;
        if (!(Math.abs(g.r - wantR) <= 0.5 && Math.abs(g.width - wantW) <= 0.5)) off.push(`${round.shares}: an arc is r ${g.r} x ${g.width}, the drawing is r ${wantR} x ${wantW}`);
      }
    }
    assert.deepEqual([...new Set(off)], []);
  });
}

test('a vote board without a Ring builds no ring painter and no ring rule', () => {
  assert.ok(plain.vote, 'the board is a vote');
  assert.equal(plain.ringPainter, false);
  assert.equal(plain.ringRule, false);
  assert.equal(plain.winner, '', 'a circle named Winner 1 is not proposed as a winner look');
  assert.equal(plain.ring, '', 'a shape named Pie is not proposed as the ring');
});
