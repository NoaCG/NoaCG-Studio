// gate: factory
// needs: browser
// guards: src/assets/svgImport.ts, src/templates/behaviours/**, src/templates/importedDesign/**, src/components/wizard/import/draft.ts, src/preview/composeDocument.ts
//
// A VOTE BOARD DRAWN AS COLUMNS GROWS ITS BARS UPWARD (issue #2344).
//
// A bar drawn taller than wide is a column: it stands on its bottom edge and its height follows the
// share, where a bar drawn across grows from its left end (scripts/vote-board-bars.test.mjs). Three
// boards, every layer named the way the docs teach:
//
//   - square columns, <rect>: the height is set and the bottom stays where it was drawn;
//   - rounded columns, <path> (how Illustrator writes a rounded rectangle): the top half moves down,
//     so the rounded ends keep their shape, and only a share shorter than the ends is scaled;
//   - a bar drawn ACROSS and turned upright by a transform: it already grows along its own length,
//     which is now upward, and must keep doing so rather than be read as a column of its own; turned
//     either way, it rises from the end that is at the bottom on screen.
//
// And the other way round (issue #2974): a bar drawn TALL and turned a quarter to lie flat, as a
// rect or a rounded path, or turned by the group around it, grows along its own length from the
// end that is on the LEFT on screen, never from the right. A bar drawn across and MIRRORED keeps
// growing from its own start, which is now on the right: a reflection ALONG its length is the
// designer's choice. One across its length (a bar flipped top to bottom, a column left to right)
// changes nothing.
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

const OPTIONS = 5;
const WIDE = 120;
const TALL = 600;
const TOP = 220;
/** The first share is shorter than a rounded column's own ends (120 px of 600 is 20%). */
const SHARES = [5, 20, 25, 25, 25];

/** A rounded column as Illustrator writes one: a path, never a rect with rx. */
const pill = (x, y, w, h) => {
  const r = w / 2;
  return `M${x},${y + r}C${x},${y + r / 2} ${x + r / 2},${y} ${x + r},${y}`
    + `S${x + w},${y + r / 2} ${x + w},${y + r}V${y + h - r}`
    + `C${x + w},${y + h - r / 2} ${x + w - r / 2},${y + h} ${x + r},${y + h}`
    + `S${x},${y + h - r / 2} ${x},${y + h - r}Z`;
};

/** A full-frame vote board with one column per option: the share above it, the option below. */
function board(kind) {
  const cols = Array.from({ length: OPTIONS }, (_, i) => {
    const n = i + 1;
    const x = 360 + i * 260;
    const name = `id="Bar_x20_${n}" data-name="Bar ${n}" fill="#F6A623"`;
    const bar = kind === 'rounded'
      ? `<path ${name} d="${pill(x, TOP, WIDE, TALL)}"/>`
      // Stroked straight paths: their box has no thickness, only a length. The reader offers no
      // shape without an area, so a stroke becomes a bar the way a designer names one: its layer.
      : kind === 'strokeUp'
        ? `<g id="Bar_x20_${n}" data-name="Bar ${n}"><path d="M${x + WIDE / 2},${TOP + TALL}V${TOP}" stroke="#F6A623" stroke-width="${WIDE}"/></g>`
      : kind === 'strokeAcross'
        ? `<g id="Bar_x20_${n}" data-name="Bar ${n}"><path d="M${x},${TOP + TALL - 20}H${x + 200}" stroke="#F6A623" stroke-width="40"/></g>`
      : kind === 'turned'
        // Drawn TALL wide and WIDE high about the column's centre, then turned a quarter left, so
        // its own left end sits on the column's bottom edge.
        ? `<rect ${name} x="${x + WIDE / 2 - TALL / 2}" y="${TOP + TALL / 2 - WIDE / 2}" width="${TALL}" height="${WIDE}" transform="rotate(-90 ${x + WIDE / 2} ${TOP + TALL / 2})"/>`
      : kind === 'flippedColumn'
        // Mirrored left to right: a reflection ACROSS its length, so it still rises from its bottom.
        ? `<rect ${name} x="${x}" y="${TOP}" width="${WIDE}" height="${TALL}" transform="matrix(-1 0 0 1 ${2 * x + WIDE} 0)"/>`
      : kind === 'turnedRight'
        // The same bar turned a quarter RIGHT: its own left end is now at the top of the column.
        ? `<rect ${name} x="${x + WIDE / 2 - TALL / 2}" y="${TOP + TALL / 2 - WIDE / 2}" width="${TALL}" height="${WIDE}" transform="rotate(90 ${x + WIDE / 2} ${TOP + TALL / 2})"/>`
        : `<rect ${name} x="${x}" y="${TOP}" width="${WIDE}" height="${TALL}"/>`;
    return `<text id="Figure_x20_${n}" data-name="Percent ${n}" x="${x}" y="${TOP - 24}" font-size="32" fill="#fff">0%</text>`
      + `<text id="Option_x20_${n}" data-name="Option ${n}" x="${x}" y="${TOP + TALL + 56}" font-size="32" fill="#fff">Option ${n}</text>`
      + `<rect id="Track_x20_${n}" data-name="Track ${n}" x="${x}" y="${TOP}" width="${WIDE}" height="${TALL}" fill="#1B2431"/>`
      + bar;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">`
    + `<rect id="Backplate" x="0" y="0" width="1920" height="1080" fill="#0D1017"/>`
    + `<text id="Question" x="360" y="110" font-size="56" fill="#fff">Which one?</text>`
    + cols.join('')
    + `</svg>`;
}

const ACROSS = 1200;
/** Thicker than the first share is long (5% of 1200 px is 60 px), so a rounded bar is scaled there. */
const THICK = 80;
const LEFT = 360;
/** A shear past 45 degrees (tan 60), the way svgGeometry reads an Illustrator skew. */
const SHEAR = 1.732;

/** A full-frame vote board with one bar per option lying across, each DRAWN STANDING (THICK wide,
 *  ACROSS tall) about its track's centre and turned a quarter left to lie on the track, so its own
 *  top is at the track's left end. `laidGroup` turns a group around an upright rect instead.
 *  `mirrored` is a bar drawn across and mirrored left to right, so its own start is at the track's
 *  right end; `flipped` the same bar mirrored top to bottom, which leaves its start on the left. */
function rows(kind) {
  const lines = Array.from({ length: OPTIONS }, (_, i) => {
    const n = i + 1;
    const y = 220 + i * 150;
    const cx = LEFT + ACROSS / 2;
    const cy = y + THICK / 2;
    const name = `id="Bar_x20_${n}" data-name="Bar ${n}" fill="#F6A623"`;
    const turn = `transform="rotate(-90 ${cx} ${cy})"`;
    const x0 = cx - THICK / 2;
    const y0 = cy - ACROSS / 2;
    const bar = kind === 'laidRounded'
      ? `<path ${name} d="${pill(x0, y0, THICK, ACROSS)}" ${turn}/>`
      : kind === 'flipped'
        // Mirrored top to bottom: a reflection ACROSS its length, so it still grows from its left.
        ? `<rect ${name} x="${LEFT}" y="${y}" width="${ACROSS}" height="${THICK}" transform="matrix(1 0 0 -1 0 ${2 * cy})"/>`
      : kind === 'sheared'
        // Mirrored end to end and sheared along its length (more than 45 degrees, so its thickness
        // leans further across than down): still a mirror along its length, started on the right.
        ? `<rect ${name} x="${LEFT}" y="${y}" width="${ACROSS}" height="${THICK}" transform="matrix(-1 0 ${SHEAR} 1 ${2 * LEFT + ACROSS - SHEAR * y} 0)"/>`
      : kind === 'mirrored'
        ? `<rect ${name} x="${LEFT}" y="${y}" width="${ACROSS}" height="${THICK}" transform="matrix(-1 0 0 1 ${2 * cx} 0)"/>`
      : kind === 'laidGroup'
        ? `<g ${turn}><rect ${name} x="${x0}" y="${y0}" width="${THICK}" height="${ACROSS}"/></g>`
        : `<rect ${name} x="${x0}" y="${y0}" width="${THICK}" height="${ACROSS}" ${turn}/>`;
    return `<text id="Option_x20_${n}" data-name="Option ${n}" x="${LEFT}" y="${y - 14}" font-size="32" fill="#fff">Option ${n}</text>`
      + `<text id="Figure_x20_${n}" data-name="Percent ${n}" x="${LEFT + ACROSS + 30}" y="${y + 44}" font-size="32" fill="#fff">0%</text>`
      + `<rect id="Track_x20_${n}" data-name="Track ${n}" x="${LEFT}" y="${y}" width="${ACROSS}" height="${THICK}" fill="#1B2431"/>`
      + bar;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">`
    + `<rect id="Backplate" x="0" y="0" width="1920" height="1080" fill="#0D1017"/>`
    + `<text id="Question" x="${LEFT}" y="110" font-size="56" fill="#fff">Which one?</text>`
    + lines.join('')
    + `</svg>`;
}

/** Runs in the browser: build the board as the wizard would, take it, land a vote, and measure
 *  every column on screen against how it was drawn. */
const VOTE = async ({ markup, shares, from, lean = 0 }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const draft = window.__importDraft(svg);
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions(draft) });
  const options = template.fields.find((f) => f.title === 'Options');
  if (!options) return { error: `no Options field (behaviour ${JSON.stringify(draft.svgBehaviour?.kind)})` };

  const w = await window.__mountDesign(template);
  const bars = [...w.document.querySelectorAll('[data-name^="Bar "], [id^="Bar_x20_"]')]
    .filter((el, i, all) => all.indexOf(el) === i && /^(rect|path)$/i.test(el.tagName));
  const measure = (el) => {
    const r = el.getBoundingClientRect();
    const m = el.getScreenCTM();
    return from
      // A bar lying across: its length is its width on screen, it starts at its `from` edge.
      ? { width: r.height, height: r.width, bottom: r[from], scaleY: Math.round(Math.hypot(m.c, m.d) * 1000) / 1000 }
      : { width: r.width, height: r.height, bottom: r.bottom, scaleY: Math.round(Math.hypot(m.c, m.d) * 1000) / 1000 };
  };
  const drawn = bars.map(measure);
  const round = JSON.stringify({ [options.field]: shares.map((s, i) => `Option ${i + 1} | ${s}`).join('\n') });
  w.update(round);
  w.play();
  w.__advance(4000);
  // The bars move on a data repaint with the board on air, which is how a round lands.
  w.update(round);
  w.__advance(4000);
  const after = bars.map(measure);
  document.getElementById('fx')?.remove();
  const total = shares.reduce((a, b) => a + b, 0);
  return {
    bars: bars.length,
    rows: after.map((a, i) => ({
      // A sheared bar's box is longer than the bar by its lean, at every share.
      want: Math.round(((drawn[i].height - lean) * shares[i]) / total + lean),
      got: Math.round(a.height),
      // Its ends are as long as it is wide; longer than that, nothing may squash them.
      longerThanEnds: (drawn[i].height * shares[i]) / total >= drawn[i].width,
      squashed: Math.abs(a.scaleY - drawn[i].scaleY) > 0.01,
      bottom: Math.abs(a.bottom - drawn[i].bottom) <= 1,
      width: Math.abs(a.width - drawn[i].width) <= 1,
    })),
  };
};

/** Runs in the browser: land a round where the first bar has no votes, one where it has half and
 *  one where it has them all, and give its drawn length along `axis` (in px) after each, and where
 *  its start edge was each time (its bottom for a column, its left end for a bar across). */
const EMPTIED = async ({ markup, axis }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const draft = window.__importDraft(svg);
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions(draft) });
  const options = template.fields.find((f) => f.title === 'Options');
  if (!options) return { error: `no Options field (behaviour ${JSON.stringify(draft.svgBehaviour?.kind)})` };
  const w = await window.__mountDesign(template);
  const bar = w.document.querySelector('[data-name="Bar 1"], #Bar_x20_1');
  if (!bar) return { error: 'no Bar 1' };
  const length = () => Math.round(bar.getBoundingClientRect()[axis]);
  const start = () => {
    const r = bar.getBoundingClientRect();
    // From Chromium 161 an emptied rect has no box at all, only zeros: read its corner instead.
    if (!r.width && !r.height && bar.tagName === 'rect') {
      const at = (side) => bar[side].baseVal.value;
      const corner = new w.DOMPoint(at('x'), at('y') + at('height')).matrixTransform(bar.getScreenCTM());
      return Math.round(axis === 'height' ? corner.y : corner.x);
    }
    return Math.round(r[axis === 'height' ? 'bottom' : 'left']);
  };
  const starts = [start()];
  const round = (shares) => JSON.stringify({ [options.field]: shares.map((s, i) => `Option ${i + 1} | ${s}`).join('\n') });
  const drawn = length();
  w.update(round([0, 25, 25, 25, 25]));
  w.play();
  w.__advance(4000);
  w.update(round([0, 25, 25, 25, 25]));
  w.__advance(4000);
  const emptied = length();
  starts.push(start());
  w.update(round([50, 50, 0, 0, 0]));
  w.__advance(4000);
  const half = length();
  starts.push(start());
  w.update(round([100, 0, 0, 0, 0]));
  w.__advance(4000);
  const full = length();
  starts.push(start());
  document.getElementById('fx')?.remove();
  return { drawn, emptied, half, full, starts };
};

const KINDS = ['square', 'rounded', 'turned', 'turnedRight', 'flippedColumn'];
/** Bars lying across, measured along their screen width from their screen left edge. */
const LAID = ['laid', 'laidRounded', 'laidGroup', 'flipped'];
/** Emptied, halved and filled again: stroked bars both ways, and the drawn square and rounded columns. */
const STROKES = { strokeUp: 'height', strokeAcross: 'width', square: 'height', rounded: 'height' };
const { runs, emptied } = await withBundledPage(SPECS, async (page) => {
  await installDrivenPage(page);
  const out = {};
  for (const kind of KINDS) out[kind] = await page.evaluate(VOTE, { markup: board(kind), shares: SHARES });
  for (const kind of LAID) out[kind] = await page.evaluate(VOTE, { markup: rows(kind), shares: SHARES, from: 'left' });
  out.mirrored = await page.evaluate(VOTE, { markup: rows('mirrored'), shares: SHARES, from: 'right' });
  out.sheared = await page.evaluate(VOTE, { markup: rows('sheared'), shares: SHARES, from: 'right', lean: SHEAR * THICK });
  const back = {};
  for (const [kind, axis] of Object.entries(STROKES)) back[kind] = await page.evaluate(EMPTIED, { markup: board(kind), axis });
  return { runs: out, emptied: back };
});

measured([...KINDS, ...LAID, 'mirrored', 'sheared'].reduce((n, kind) => n + (runs[kind].rows?.length ?? 0), 0) + Object.keys(emptied).length, 'upright vote board columns voted');

for (const kind of KINDS) {
  test(`every ${kind} column rises to its share of the vote from the bottom it was drawn on`, () => {
    const run = runs[kind];
    assert.equal(run.error, undefined);
    assert.equal(run.bars, OPTIONS);
    const off = run.rows.map((r, i) => {
      const said = [];
      if (Math.abs(r.got - r.want) > 3) said.push(`${r.got}px for ${r.want}px`);
      if (!r.bottom) said.push('its bottom moved');
      if (!r.width) said.push('its width changed');
      return said.length ? `Bar ${i + 1}: ${said.join(', ')}` : null;
    }).filter(Boolean);
    assert.deepEqual(off, []);
  });
}

for (const kind of Object.keys(STROKES)) {
  test(`a ${kind} bar at 0, 50 and 100% of the vote keeps its start edge and comes back to full length`, () => {
    const run = emptied[kind];
    assert.equal(run.error, undefined);
    assert.ok(run.drawn > 100, `drawn ${run.drawn}px`);
    assert.ok(run.emptied <= 1, `emptied to ${run.emptied}px`);
    assert.ok(Math.abs(run.half - run.drawn / 2) <= 3, `half is ${run.half}px of ${run.drawn}px`);
    assert.ok(Math.abs(run.full - run.drawn) <= 3, `back to ${run.full}px of ${run.drawn}px`);
    const moved = run.starts.filter((at) => Math.abs(at - run.starts[0]) > 1);
    assert.deepEqual(moved, [], `its start edge was drawn at ${run.starts[0]}px`);
  });
}

const ACROSS_CASES = [
  ...LAID.map((kind) => [kind, `every ${kind} bar lying across grows to its share from its left end`, 'left']),
  ['mirrored', 'every mirrored bar grows to its share from its own start, on the right', 'right'],
  ['sheared', 'every mirrored and sheared bar grows to its share from its own start, on the right', 'right'],
];
for (const [kind, title, from] of ACROSS_CASES) {
  test(title, () => {
    const run = runs[kind];
    assert.equal(run.error, undefined);
    assert.equal(run.bars, OPTIONS);
    const off = run.rows.map((r, i) => {
      const said = [];
      if (Math.abs(r.got - r.want) > 3) said.push(`${r.got}px for ${r.want}px`);
      if (!r.bottom) said.push(`its ${from} end moved`);
      if (!r.width) said.push('its thickness changed');
      return said.length ? `Bar ${i + 1}: ${said.join(', ')}` : null;
    }).filter(Boolean);
    assert.deepEqual(off, []);
  });
}

test('a rounded column is never squashed while it is longer than its own ends', () => {
  for (const kind of ['rounded', 'laidRounded']) {
    const rows = runs[kind].rows;
    assert.ok(rows.some((r) => !r.longerThanEnds), `${kind}: the vote has a share shorter than the ends, which is scaled`);
    const squashed = rows.map((r, i) => (r.longerThanEnds && r.squashed ? `Bar ${i + 1}` : null)).filter(Boolean);
    assert.deepEqual(squashed, [], kind);
  }
});
