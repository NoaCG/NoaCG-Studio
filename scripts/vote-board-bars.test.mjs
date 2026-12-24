// gate: factory
// needs: browser
// guards: src/assets/svgImport.ts, src/templates/behaviours/**, src/templates/importedDesign/**, src/components/wizard/import/draft.ts, src/preview/composeDocument.ts
//
// A LIVE-VOTE BOARD KEEPS EVERY BAR IT DREW, AND ITS ROUNDED BARS KEEP THEIR SHAPE (issue #784).
//
// Two faults on the board a student draws for a live vote:
//
//   - The import kept only the twelve widest rectangles. A bar drawn at full length is exactly as
//     wide as its track, and the tracks come first, so on a board of more than five options the
//     last bars were in no list at all: the vote could neither propose them nor be pointed at
//     them, and those rows never moved. A named shape past the twelve is now kept.
//   - A bar drawn with rounded ends arrives as a <path> (that is how Illustrator writes a rounded
//     rectangle), and a path gauge was SCALED, which squashed the rounded ends as the bar moved.
//     It now moves its far half in, the way a path panel grows, and keeps the ends as drawn.
//
// And a quiz row drawn as a group with its LETTER AS LIVE TEXT is bound whole (issue #4152): the
// letter takes the group's name, the group was numbered apart from it, and only the plate was
// bound, so a two-answer question left the letters C and D on air. A long answer on such a row is
// measured against the row's own plate, though the plate is off until the answer has text (#4183),
// and a plate that grows with its text has its final width on the first update (#4193)
// and keeps it while the platform's "Locked in" badge shows (#4254).
//
// All run on the real import, the real proposal and the real composer, in Chromium, on a clock
// this file drives (scripts/driven-clock.mjs).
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

const OPTIONS = 8;
/** A rounded bar as Illustrator writes one: a path, never a rect with rx. */
const pill = (x, y, w, h) => {
  const r = h / 2;
  return `M${x + r},${y}H${x + w - r}C${x + w - r / 2},${y} ${x + w},${y + r / 2} ${x + w},${y + r}`
    + `S${x + w - r / 2},${y + h} ${x + w - r},${y + h}H${x + r}C${x + r / 2},${y + h} ${x},${y + h - r / 2} ${x},${y + r}`
    + `S${x + r / 2},${y} ${x + r},${y}Z`;
};

/** A full-frame vote board drawn the ordinary way: a plate, a question, and per option a label,
 *  a track and a bar at full length over it, every part named the way the docs teach. */
function board(rounded) {
  const rows = Array.from({ length: OPTIONS }, (_, i) => {
    const n = i + 1;
    const y = 200 + i * 100;
    const bar = rounded
      ? `<path id="Bar_x20_${n}" data-name="Bar ${n}" fill="#F6A623" d="${pill(400, y, 1200, 48)}"/>`
      : `<rect id="Bar_x20_${n}" data-name="Bar ${n}" x="400" y="${y}" width="1200" height="48" fill="#F6A623"/>`;
    return `<text id="Option_x20_${n}" data-name="Option ${n}" x="120" y="${y + 36}" font-size="32" fill="#fff">Option ${n}</text>`
      + `<text id="Figure_x20_${n}" data-name="Percent ${n}" x="1640" y="${y + 36}" font-size="32" fill="#fff">0%</text>`
      + `<rect id="Track_x20_${n}" data-name="Track ${n}" x="400" y="${y}" width="1200" height="48" fill="#1B2431"/>`
      + bar;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">`
    + `<rect id="Backplate" x="0" y="0" width="1920" height="1080" fill="#0D1017"/>`
    + `<text id="Question" x="120" y="120" font-size="56" fill="#fff">Which one?</text>`
    + rows.join('')
    + `</svg>`;
}

/** The board a designer organises by ROW (issue #2345): each option's label and bar wrapped in a
 *  group of its own, the texts named after their placeholder words the way Figma names them. */
function rowGroupBoard() {
  const rows = [1, 2, 3, 4].map((n) => `<g id="Options ${n}">`
    + `<text id="Option ${n}" x="60" y="${170 + n * 90}" font-size="32" fill="#fff">Option ${n}</text>`
    + `<rect id="Bar ${n}" x="360" y="${140 + n * 90}" width="600" height="40" fill="#f2a900"/></g>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1300" height="700" viewBox="0 0 1300 700">`
    + `<rect id="Plate" width="1300" height="700" fill="#101820"/>`
    + `<text id="Question" x="60" y="120" font-size="48" fill="#fff">Which way tonight?</text>`
    + rows.join('')
    + `</svg>`;
}

/** The same layers in two plain groups, the shape that always worked. */
function flatGroupBoard() {
  const texts = [1, 2, 3, 4].map((n) => `<text id="Option ${n}" x="60" y="${170 + n * 90}" font-size="32" fill="#fff">Option ${n}</text>`);
  const bars = [1, 2, 3, 4].map((n) => `<rect id="Bar ${n}" x="360" y="${140 + n * 90}" width="600" height="40" fill="#f2a900"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1300" height="700" viewBox="0 0 1300 700">`
    + `<rect id="Plate" width="1300" height="700" fill="#101820"/>`
    + `<g id="Bars">${bars.join('')}</g>`
    + `<g id="Words"><text id="Question" x="60" y="120" font-size="48" fill="#fff">Which way tonight?</text>${texts.join('')}</g>`
    + `</svg>`;
}

/** Runs in the browser: import, propose, and say which bars and option texts the vote can bind. */
const PROPOSE = ({ markup }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const label = (id) => svg.shapes.find((s) => s.id === id)?.label ?? null;
  const text = (id) => svg.candidates.find((c) => c.id === id)?.label ?? null;
  const proposal = window.NOACG_NAMING.bestProposal(svg);
  const bars = proposal?.layers?.bar ?? {};
  const options = proposal?.layers?.option ?? {};
  return {
    inventory: svg.shapes.map((s) => s.label),
    texts: svg.candidates.map((c) => c.label),
    recipe: proposal?.recipe ?? null,
    bound: Object.keys(bars).sort((a, b) => a - b).map((k) => `${k}: ${label(bars[k])}`),
    options: Object.keys(options).sort((a, b) => a - b).map((k) => `${k}: ${text(options[k])}`),
  };
};

/** Runs in the browser: the labels the reader gives the text layers. */
const TEXT_LABELS = ({ markup }) => window.NOACG_SVG.importSvgMarkup(markup).candidates.map((c) => c.label);

/** Quiz rows whose group name must win: each answer group holds a plate its designer named and a
 *  text named after copy that is NOT that row of that thing - Figma's copy name, copy with a lone
 *  letter in it, placeholder copy naming another role, and a bare letter tile. */
const QUIZ_COPY = ['Amsterdam', 'Is it a bird?', 'Option C', 'D'];
const FIGMA_QUIZ_ROWS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">`
  + ['A', 'B', 'C', 'D'].map((k, i) => `<g id="Answer ${k}"><rect id="Plate" x="0" y="${i * 120}" width="700" height="100" fill="#161B24"/>`
    + `<text id="${QUIZ_COPY[i]}" x="20" y="${i * 120 + 60}" font-size="30" fill="#fff">${QUIZ_COPY[i]}</text></g>`).join('')
  + `</svg>`;

/** A Figma scoreboard: each score group holds a plate and a figure Figma named after its copy
 *  ("1", "2"). A bare figure is not a row part, so the figure still takes "Score 1". */
const FIGMA_SCOREBOARD = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300">`
  + [1, 2].map((n) => `<text id="Team ${n}" x="20" y="${n * 120}" font-size="30" fill="#fff">Side ${n === 1 ? 'Home' : 'Away'}</text>`
    + `<g id="Score ${n}"><rect id="Plate" x="500" y="${n * 120 - 60}" width="120" height="80" fill="#161B24"/>`
    + `<text data-name="${n}" x="540" y="${n * 120}" font-size="40" fill="#fff">${n}</text></g>`).join('')
  + `</svg>`;

/** Runs in the browser: the reader's text labels and the proposed recipe. */
const LABELS_AND_RECIPE = ({ markup }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  return { texts: svg.candidates.map((c) => c.label), recipe: window.NOACG_NAMING.bestProposal(svg)?.recipe ?? null };
};

/** Runs in the browser: build the board as the wizard would, take it, land a vote, and measure
 *  every bar against the length it was drawn at. */
const VOTE = async ({ markup, shares }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const draft = window.__importDraft(svg);
  const behaviour = draft.svgBehaviour;
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions(draft) });
  const options = template.fields.find((f) => f.title === 'Options');
  if (!options) return { error: `no Options field (behaviour ${JSON.stringify(behaviour?.kind)})` };

  const w = await window.__mountDesign(template);
  const bars = [...w.document.querySelectorAll('[data-name^="Bar "], [id^="Bar_x20_"]')]
    .filter((el, i, all) => all.indexOf(el) === i && /^(rect|path)$/i.test(el.tagName));
  // Each bar's width, horizontal scale and height on screen.
  const measure = (el) => {
    const r = el.getBoundingClientRect();
    const m = el.getScreenCTM();
    return { width: r.width, scaleX: Math.round(Math.hypot(m.a, m.b) * 1000) / 1000, height: r.height };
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
  const base = drawn[0]?.scaleX ?? 1;
  document.getElementById('fx')?.remove();
  const total = shares.reduce((a, b) => a + b, 0);
  return {
    bars: bars.length,
    rows: after.map((a, i) => ({
      want: Math.round((drawn[i].width * shares[i]) / total),
      got: Math.round(a.width),
      // The bar's own drawing is not scaled sideways: its ends stay as they were drawn.
      squashed: Math.abs(a.scaleX - base) > 0.01,
      height: Math.round(a.height) === Math.round(drawn[i].height),
    })),
  };
};

const KEYS = ['A', 'B', 'C', 'D'];
/** A quiz board whose row groups hold the plate and the letter, the letter as live text. */
const LETTERED_QUIZ = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">`
  + `<text data-name="Question" x="400" y="200" font-size="44" fill="#fff">True or false?</text>`
  + KEYS.map((k, i) => `<g data-name="Answer row ${k}"><path d="M360 ${300 + i * 120}H1560V${396 + i * 120}H360Z" fill="#161B24"/>`
    + `<text x="380" y="${360 + i * 120}" font-size="34" fill="#fff">${k}</text></g>`).join('')
  + KEYS.map((k, i) => `<g data-name="Selected ${k}" display="none"><rect x="360" y="${300 + i * 120}" width="1200" height="96" fill="#1E2530"/></g>`).join('')
  + KEYS.map((k, i) => `<text data-name="Answer ${k}" x="460" y="${360 + i * 120}" font-size="34" fill="#fff">Words ${k}</text>`).join('')
  + `</svg>`;

/** Runs in the browser: take the lettered quiz with only `filled` answers typed, and say which
 *  row letters and plates are painted. */
const QUIZ_ROWS = async ({ markup, filled }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const draft = window.__importDraft(svg);
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions(draft) });
  const w = await window.__mountDesign(template);
  const values = Object.fromEntries(template.fields.filter((f) => /^Answer [A-D]$/.test(f.title))
    .map((f) => [f.field, filled.includes(f.title.slice(-1)) ? `Words ${f.title.slice(-1)}` : '']));
  w.update(JSON.stringify(values));
  w.play();
  w.__advance(4000);
  const painted = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const cs = w.getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    }
    return true;
  };
  const rows = [...w.document.querySelectorAll('g[data-name^="Answer row "]')];
  const shown = (tag) => rows.filter((g) => painted(g.querySelector(tag))).map((g) => g.dataset.name.slice(-1)).join('');
  const out = { kind: draft.svgBehaviour?.kind, letters: shown('text'), plates: shown('path') };
  document.getElementById('fx')?.remove();
  return out;
};

/** A quiz board of two rows of two plates, the plate groups named `name` and a letter. */
const TWO_COLUMN_QUIZ = (name) => {
  const at = KEYS.map((k, i) => ({ k, x: i % 2 ? 980 : 160, y: i < 2 ? 420 : 620 }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">`
    + `<text data-name="Question" x="160" y="220" font-size="48" fill="#fff">What did it take?</text>`
    + at.map(({ k, x, y }) => `<g data-name="${name} ${k}"><rect x="${x}" y="${y}" width="780" height="140" fill="#26334a"/></g>`).join('')
    + at.map(({ k, x, y }) => `<g data-name="Selected ${k}" display="none"><rect x="${x}" y="${y}" width="780" height="140" fill="#456"/></g>`
      + `<text data-name="Answer ${k}" x="${x + 90}" y="${y + 84}" font-size="38" fill="#fff">Word ${k}</text>`).join('')
    + `</svg>`;
};
const LONG_ANSWER = '88 miles per hour and the year 1955, in November, on a Saturday';

/** The two-column board with narrower plates, and with a verdict on each answer, words included. */
const GROWING_QUIZ = TWO_COLUMN_QUIZ('Answer row').replaceAll('width="780"', 'width="620"');
const VERDICT_QUIZ = GROWING_QUIZ.replace('</svg>', `${KEYS.flatMap((k, i) => ['Correct', 'Wrong'].map((verdict) => {
  const x = i % 2 ? 990 : 170;
  const y = i < 2 ? 424 : 624;
  return `<g data-name="${verdict} ${k}"><rect x="${x}" y="${y}" width="60" height="30" fill="#256"/>`
    + `<text data-name="${verdict} word ${k}" x="${x + 4}" y="${y + 20}" font-size="14" fill="#fff">${verdict}</text></g>`;
})).join('')}</svg>`);

/** Runs in the browser: take the board with `words` on A and B only, and say how each sits: its
 *  lines, its type size, and its painted box in the artwork's units. Then pick A and measure the
 *  whole board again, as a font that arrives late does, and say it all once more. */
const ANSWERS_SIT = async ({ markup, words }) => {
  const draft = window.__importDraft(window.NOACG_SVG.importSvgMarkup(markup));
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions(draft) });
  const w = await window.__mountDesign(template);
  const answers = template.fields.filter((f) => /^Answer [AB]$/.test(f.title));
  const empty = template.fields.filter((f) => /^Answer [CD]$/.test(f.title));
  w.update(JSON.stringify(Object.fromEntries([...answers.map((f) => [f.field, words]), ...empty.map((f) => [f.field, ''])])));
  w.play();
  w.__advance(4000);
  const toArt = w.document.querySelector('.imported-design-art').getScreenCTM().inverse();
  const rows = Object.keys(draft.svgBehaviour?.rows?.[0] ?? {}).includes('row');
  const showing = () => [...w.document.querySelectorAll('.imported-design-look.imported-design-on')].map((el) => el.dataset.name).sort().join(', ');
  const sits = () => answers.map((f) => {
    const el = w.document.getElementById(f.field);
    const r = el.getBoundingClientRect();
    return {
      lines: el.querySelectorAll('[data-noacg-line]').length || 1,
      size: Math.round(parseFloat(w.getComputedStyle(el).fontSize)),
      left: Math.round(r.left * toArt.a + toArt.e),
      right: Math.round(r.right * toArt.a + toArt.e),
      top: Math.round(r.top * toArt.d + toArt.f),
      bottom: Math.round(r.bottom * toArt.d + toArt.f),
    };
  });
  const lines = sits();
  w.update(JSON.stringify({ [template.fields.find((f) => f.title === 'Selected answer').field]: 'A' }));
  w.noacgDispatch('select');
  w.__advance(2000);
  const picked = showing();
  w.refitSvgText();
  w.__advance(500);
  const again = { lines: sits(), showing: showing() };
  document.getElementById('fx')?.remove();
  return { rows, lines, picked, again };
};

/** Runs in the browser: rows whose plates grow sideways with their text (#4193). Each step of
 *  `takes` is sent TWICE, and says how the answers and their plates sit after each. */
const PLATES_GROW = async ({ markup, takes, reveal }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const plates = svg.shapes.filter((s) => /^Answer row/.test(s.label));
  const draft = window.__importDraft(svg);
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({
    designSvg: { ...window.NOACG_DRAFT.svgDesignOptions(draft), growth: plates.map((s) => ({ candidateId: s.id, axis: 'x' })) },
  });
  const w = await window.__mountDesign(template);
  await new Promise((resolve) => setTimeout(resolve, 400));   // the fit measures again once the page has loaded
  w.play();
  w.__advance(4000);
  if (reveal) {
    const values = { 'Answer A': 'No', 'Answer B': 'Yes', 'Answer C': '', 'Answer D': '', 'Selected answer': 'A' };
    w.update(JSON.stringify(Object.fromEntries(Object.entries(values).map(([title, value]) => [template.fields.find((f) => f.title === title).field, value]))));
    for (const event of ['select', 'lock', 'next']) { w.noacgDispatch(event); w.__advance(1500); }
  }
  const art = w.document.querySelector('.imported-design-art');
  const sits = () => [...art.querySelectorAll('g[data-name^="Answer row "]')].map((g, i) => {
    const field = template.fields.find((f) => f.title === `Answer ${'ABCD'[i]}`).field;
    const el = w.document.getElementById(field);
    return { width: Math.round(g.getBoundingClientRect().width * art.getScreenCTM().inverse().a), lines: el.querySelectorAll('[data-noacg-line]').length || 1, size: Math.round(parseFloat(w.getComputedStyle(el).fontSize)) };
  });
  const state = w.noacgMachineState().groups.main;
  const out = takes.map((words) => {
    const data = JSON.stringify(Object.fromEntries(['A', 'B', 'C', 'D'].map((k) => [template.fields.find((f) => f.title === `Answer ${k}`).field, words[k] ?? ''])));
    return [1, 2].map(() => { w.update(data); w.__advance(500); return sits(); });
  });
  document.getElementById('fx')?.remove();
  return { growing: plates.length, state, out };
};

/** The verdict board with its question on a plate of its own, level with the badge's corner. */
const QUESTION_PLATE_QUIZ = VERDICT_QUIZ.replace(/<text data-name="Question"[^>]*>/,
  '<g data-name="Question plate"><rect x="160" y="60" width="1040" height="130" fill="#345"/></g><text data-name="Question" x="200" y="140" font-size="48" fill="#fff">');

/** Runs in the browser: the width of one plate, its text long, at every step to the reveal, and
 *  after the same data is sent again while the answer is locked. The board draws nothing for the
 *  lock, so the platform's own badge shows. */
const PLATE_TO_REVEAL = async ({ markup, name, title, words }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const plate = svg.shapes.find((s) => s.label === name);
  const template = window.NOACG_IMPORTED.IMPORTED_SVG.create({
    designSvg: { ...window.NOACG_DRAFT.svgDesignOptions(window.__importDraft(svg)), growth: [{ candidateId: plate.id, axis: 'x' }] },
  });
  const w = await window.__mountDesign(template);
  await new Promise((resolve) => setTimeout(resolve, 400));   // the fit measures again once the page has loaded
  const art = w.document.querySelector('.imported-design-art');
  const width = () => Math.round(art.querySelector(`g[data-name="${name}"]`).getBoundingClientRect().width * art.getScreenCTM().inverse().a);
  const field = (title) => template.fields.find((f) => f.title === title).field;
  const send = () => w.update(JSON.stringify({ [field('Answer A')]: 'Yes', [field('Answer B')]: '', [field('Answer C')]: '', [field('Answer D')]: '', [field('Selected answer')]: 'A', [field(title)]: words }));
  send();
  w.play();
  w.__advance(4000);
  const badge = () => { const el = art.querySelector('[data-noacg-default="locked"]'); return el ? Math.round(el.getBoundingClientRect().left) : null; };
  const out = { play: width() };
  for (const event of ['select', 'lock', 'next']) {
    w.noacgDispatch(event);
    w.__advance(1500);
    out[w.noacgMachineState().groups.main] = width();
    if (event === 'lock') { const at = badge(); send(); w.__advance(500); out['locked, sent again'] = width(); out.badgeStays = at !== null && at === badge(); }
  }
  document.getElementById('fx')?.remove();
  return out;
};

/** Groups that must NOT be bound whole, each around a live text: a vote's bar (scaling it would
 *  stretch the words), a standings row's place number (it stays with the slot), and a score
 *  figure in a group named like a flash (hiding it would hide the score). */
const wrap = (name, n, inner) => `<g data-name="${name}"><rect x="100" y="${n * 120}" width="600" height="80" fill="#123"/>${inner}</g>`;
const label = (name, n, words, x = 800) => `<text ${name ? `data-name="${name}"` : ''} x="${x}" y="${n * 120 + 50}" font-size="30" fill="#fff">${words}</text>`;
const frame = (rows) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1300 500" width="1300" height="500">${[1, 2].map(rows).join('')}</svg>`;
const PARTS = {
  bar: frame((n) => wrap(`Bar ${n}`, n, label('', n, 'votes', 120)) + label(`Option ${n}`, n, 'Yes')),
  plate: frame((n) => wrap(`Row ${n}`, n, label('', n, n, 120)) + label(`Position ${n}`, n, n, 1200) + label(`Name ${n}`, n, 'Ann') + label(`Points ${n}`, n, '10', 1000)),
  flash: frame((n) => wrap(`Goal ${n}`, n, label('', n, '0', 120)) + label(`Team ${n}`, n, 'Home')),
};

/** Runs in the browser: the layer a role is bound to on each row, as its kind (g group, s shape)
 *  and its label. */
const BOUND = ({ markup, role }) => {
  const svg = window.NOACG_SVG.importSvgMarkup(markup);
  const labels = new Map([...svg.groups, ...svg.shapes].map((l) => [l.id, l.label]));
  const bound = window.NOACG_NAMING.bestProposal(svg)?.layers?.[role] ?? {};
  return Object.values(bound).map((id) => `${id[0]} ${labels.get(id)}`);
};

/** The lettered quiz with a chip on each row, drawn FIRST and named close to a pick. */
const CHIP_QUIZ = LETTERED_QUIZ.replace('<g data-name="Answer row A">', `${KEYS.map((k, i) => wrap(`Audience pick ${k}`, i + 3, label('', i + 3, '24%', 120))).join('')}$&`);

const SHARES = [5, 10, 15, 20, 25, 10, 10, 5];

const runs = await withBundledPage(SPECS, async (page) => {
  await installDrivenPage(page);
  return {
    square: await page.evaluate(PROPOSE, { markup: board(false) }),
    rounded: await page.evaluate(PROPOSE, { markup: board(true) }),
    roundedVote: await page.evaluate(VOTE, { markup: board(true), shares: SHARES }),
    squareVote: await page.evaluate(VOTE, { markup: board(false), shares: SHARES }),
    rowGroups: await page.evaluate(PROPOSE, { markup: rowGroupBoard() }),
    flatGroups: await page.evaluate(PROPOSE, { markup: flatGroupBoard() }),
    figmaQuiz: await page.evaluate(TEXT_LABELS, { markup: FIGMA_QUIZ_ROWS }),
    figmaScore: await page.evaluate(LABELS_AND_RECIPE, { markup: FIGMA_SCOREBOARD }),
    twoAnswers: await page.evaluate(QUIZ_ROWS, { markup: LETTERED_QUIZ, filled: 'AB' }),
    fourAnswers: await page.evaluate(QUIZ_ROWS, { markup: LETTERED_QUIZ, filled: 'ABCD' }),
    longOnRows: await page.evaluate(ANSWERS_SIT, { markup: TWO_COLUMN_QUIZ('Answer row'), words: LONG_ANSWER }),
    longOnPanels: await page.evaluate(ANSWERS_SIT, { markup: TWO_COLUMN_QUIZ('Panel'), words: LONG_ANSWER }),
    shortOnRows: await page.evaluate(ANSWERS_SIT, { markup: TWO_COLUMN_QUIZ('Answer row'), words: 'Yes' }),
    platesGrow: await page.evaluate(PLATES_GROW, {
      markup: GROWING_QUIZ,
      takes: [{ A: LONG_ANSWER }, { A: LONG_ANSWER, B: 'Yes' }, { A: LONG_ANSWER }, { A: 'No', B: 'Yes' }],
    }),
    platesUnderVerdicts: await page.evaluate(PLATES_GROW, { markup: VERDICT_QUIZ, takes: [{ A: LONG_ANSWER }, { A: LONG_ANSWER, B: 'Yes' }] }),
    platesOnReveal: await page.evaluate(PLATES_GROW, { markup: VERDICT_QUIZ, reveal: true, takes: [{ A: 'No', B: 'Yes', C: LONG_ANSWER }] }),
    answerToReveal: await page.evaluate(PLATE_TO_REVEAL, { markup: VERDICT_QUIZ, name: 'Answer row A', title: 'Answer A', words: LONG_ANSWER }),
    questionToReveal: await page.evaluate(PLATE_TO_REVEAL, { markup: QUESTION_PLATE_QUIZ, name: 'Question plate', title: 'Question', words: `${LONG_ANSWER}?` }),
    chipPicks: await page.evaluate(BOUND, { markup: CHIP_QUIZ, role: 'answer.selected' }),
    bar: await page.evaluate(BOUND, { markup: PARTS.bar, role: 'bar' }),
    plate: await page.evaluate(BOUND, { markup: PARTS.plate, role: 'plate' }),
    flash: await page.evaluate(BOUND, { markup: PARTS.flash, role: 'team.flash' }),
  };
});

measured(OPTIONS * 2 + 4 * 2 + runs.figmaQuiz.length, 'vote board bars proposed (square, rounded, row groups, flat groups) and quiz row names');

const wanted = Array.from({ length: OPTIONS }, (_, i) => `${i + 1}: Bar ${i + 1}`);

test('an eight-option vote board proposes every bar it drew', () => {
  assert.equal(runs.square.recipe, 'vote');
  assert.deepEqual(runs.square.bound, wanted, `inventory: ${runs.square.inventory.join(', ')}`);
});

test('so does the same board with rounded bars drawn as paths', () => {
  assert.equal(runs.rounded.recipe, 'vote');
  assert.deepEqual(runs.rounded.bound, wanted, `inventory: ${runs.rounded.inventory.join(', ')}`);
});

// Issue #2345: a group per row named the row ("Options 1"), and the climb past the text named
// after its own words gave the text that name, which no role reads, so the board proposed nothing.
const fourBars = [1, 2, 3, 4].map((n) => `${n}: Bar ${n}`);
const fourOptions = [1, 2, 3, 4].map((n) => `${n}: Option ${n}`);
for (const kind of ['rowGroups', 'flatGroups']) {
  test(`a vote board drawn in ${kind === 'rowGroups' ? 'a group per row' : 'two plain groups'} is proposed as a vote with every row`, () => {
    const run = runs[kind];
    assert.equal(run.recipe, 'vote', `texts: ${run.texts.join(', ')}`);
    assert.deepEqual(run.bound, fourBars, `inventory: ${run.inventory.join(', ')}`);
    assert.deepEqual(run.options, fourOptions, `texts: ${run.texts.join(', ')}`);
  });
}

test('a text named after copy that is not its row still takes its row group\'s name', () => {
  assert.deepEqual(runs.figmaQuiz, ['Answer A', 'Answer B', 'Answer C', 'Answer D']);
});

test('a scoreboard figure named after its copy still takes its score group\'s name and is proposed', () => {
  assert.deepEqual(runs.figmaScore.texts, ['Team 1', 'Score 1', 'Team 2', 'Score 2']);
  assert.equal(runs.figmaScore.recipe, 'score');
});

for (const kind of ['square', 'rounded']) {
  test(`every ${kind} bar moves to its share of the vote`, () => {
    const run = runs[`${kind}Vote`];
    assert.equal(run.error, undefined);
    assert.equal(run.bars, OPTIONS);
    const off = run.rows.map((r, i) => (Math.abs(r.got - r.want) > 3 ? `Bar ${i + 1}: ${r.got}px for ${r.want}px` : null)).filter(Boolean);
    assert.deepEqual(off, []);
  });
}

test('a rounded bar is never squashed sideways while it is longer than its own ends', () => {
  const squashed = runs.roundedVote.rows.map((r, i) => (r.squashed || !r.height ? `Bar ${i + 1}` : null)).filter(Boolean);
  assert.deepEqual(squashed, []);
});

test('a quiz row drawn with its letter as live text goes away whole when its answer is empty', () => {
  assert.deepEqual(runs.twoAnswers, { kind: 'quiz', letters: 'AB', plates: 'AB' });
  assert.deepEqual(runs.fourAnswers, { kind: 'quiz', letters: 'ABCD', plates: 'ABCD' });
});

test('a long answer wraps inside its row plate, exactly as on a board whose plates are not rows', () => {
  assert.equal(runs.longOnRows.rows, true, 'the board binds its plates as answer rows');
  assert.equal(runs.longOnPanels.rows, false, 'the compared board binds none');
  runs.longOnRows.lines.forEach((l, i) => {
    const plate = i ? 980 : 160;
    assert.ok(l.lines > 1 && l.size === 38, `answer ${KEYS[i]} wraps at its drawn size: ${JSON.stringify(l)}`);
    assert.ok(l.left >= plate && l.right <= plate + 780 && l.top >= 420 && l.bottom <= 560, `answer ${KEYS[i]} stays in its plate: ${JSON.stringify(l)}`);
  });
  assert.deepEqual(runs.longOnRows.lines, runs.longOnPanels.lines);
});

test('a short answer stays where it was drawn, and a new measurement during a pick changes nothing', () => {
  assert.deepEqual(runs.shortOnRows.lines.map((l) => [l.lines, l.size, l.left]), [[1, 38, 250], [1, 38, 1070]]);
  for (const run of [runs.longOnRows, runs.shortOnRows]) {
    assert.equal(run.picked, 'Answer row A, Answer row B, Selected A', 'the rows in use and the pick show, C and D do not');
    assert.deepEqual(run.again, { lines: run.lines, showing: run.picked });
  }
});

test('a row plate that grows has its final width the first time its text is sent', () => {
  assert.equal(runs.platesGrow.growing, 4, 'every answer plate has a growth rule');
  runs.platesGrow.out.forEach(([first, second], i) => assert.deepEqual(first, second, `step ${i + 1} sent again changes nothing`));
  const [alone, beside, aloneAgain, short] = runs.platesGrow.out.map(([rows]) => rows);
  assert.ok(alone[0].lines === 1 && alone[0].width > 820, `alone, A grows to hold its answer on one line: ${JSON.stringify(alone[0])}`);
  assert.ok(beside[0].lines > 1 && beside[0].width < 820 && beside[1].width === 620, `beside B it stops before B's plate: ${JSON.stringify(beside)}`);
  assert.deepEqual(aloneAgain, alone, 'and grows again once B is gone');
  assert.deepEqual(short.map((r) => r.width), [620, 620, 0, 0], 'a short answer leaves its plate as drawn');
});

test('a verdict with words of its own does not hold a growing row plate back', () => {
  const { platesUnderVerdicts: before, platesOnReveal: after } = runs;
  for (const run of [before, after]) for (const [first, second] of run.out) assert.deepEqual(first, second, 'sent again changes nothing');
  assert.deepEqual(before.out, runs.platesGrow.out.slice(0, 2), 'a hidden verdict changes nothing');
  assert.equal(after.state, 'reveal');
  const c = after.out[0][0][2];
  assert.ok(c.size === 38 && c.width > 620, `C comes into use on the reveal and grows as far as D's verdict: ${JSON.stringify(c)}`);
});

for (const [what, key, drawn] of [['answer', 'answerToReveal', 620], ['question', 'questionToReveal', 1040]]) {
  test(`a grown ${what} plate keeps its width through the lock and the reveal`, () => {
    const { badgeStays, ...widths } = runs[key];
    assert.equal(badgeStays, true, 'the "Locked in" badge shows and does not travel with the plate');
    assert.ok(widths.play > drawn + 200, `the plate grew: ${JSON.stringify(widths)}`);
    assert.deepEqual(widths, { play: widths.play, selected: widths.play, locked: widths.play, 'locked, sent again': widths.play, reveal: widths.play });
  });
}

test('a group read by its own name never takes a row from the layer named for it', () => {
  assert.deepEqual(runs.chipPicks, KEYS.map((k) => `g Selected ${k}`));
});

test('a bar, a standings plate and a score figure keep their shape bound, never the group around their text', () => {
  assert.deepEqual(runs.bar, ['s Bar 1', 's Bar 2']);
  assert.deepEqual(runs.plate, ['s Row 1', 's Row 2']);
  assert.deepEqual(runs.flash, ['s Goal 1', 's Goal 2']);
});
