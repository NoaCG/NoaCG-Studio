// gate: factory
// needs: browser
// guards: src/assets/svgImport.ts, src/templates/importedDesign/**, src/templates/behaviours/**, src/components/wizard/import/**, src/preview/composeDocument.ts, src/model/fonts.ts, src/validation/**, src/components/wizard/CreationWizard.tsx, public/fonts/**, e2e/fixtures/jev-svg/**, scripts/svg-import-passes.test.mjs, scripts/ladder-values.mjs, scripts/catalog-emit.mjs, scripts/driven-clock.mjs
// guards: src/templates/shared/**, src/assets/graphicSoundRuntime.ts
//
// WHAT TODAY'S IMPORT DOES WITH THE 18 DEVELOPMENT DESIGNS, BEFORE ANY RECOGNITION WORK.
//
// The jev-svg-import plan (docs/work-specs/jev-svg-import/spec.md, row 3, AC-3) changes how an
// ordinary SVG is read. This records where it starts: each development design of the frozen corpus
// (e2e/fixtures/jev-svg, three per stratum: lower third, scoreboard, clock, quiz, end credits and
// score+clock) through the same path the 51-file harness uses (`recordInPage` in
// scripts/svg-import-passes.test.mjs): the reader's inventory, the wizard's draft and field list,
// the build, the bound artwork, the generated controls, and the design mounted as the preview
// composes it. Per design it holds:
//
//   behaviour   the behaviour the import proposes from the names, or null
//   layers      every importer layer: `<importer id> <tag> @<element path> #<source id or ->`
//   fields      the field list the wizard offers: `<layer> on|off <kind>[ numeric][ clock] "<title>"`
//   controls    the template's SPX controls: `<field> <ftype> "<title>"`
//   labels      each labelled anchor of dev.expect.json against the import:
//               `<role> <kind> @<path> -> <layer or "no layer"> on|off|not offered`; `decoy` for
//               a non-editable one. Facts, not a score: rows 4 onward change them on purpose
//   appearance  sha256 of the reader's markup and of the bound artwork, both canonical (sorted
//               attributes, no namespace declarations: Chromium builds order those differently),
//               and of the emitted css, js and NOACG_LAYOUT / NOACG_BEHAVIOUR tables
//   gate        the export gate's refusals
//   text        the mounted design at rest, then with each LADDER_VALUES entry typed into every
//               text field: `<field> <painted lines> <font size %> over|fits`. Compared on the
//               Chromium build it was recorded on (RECORDED_ON), font size within TOLERANCE
//
// NO RE-RECORD SWITCH, ON PURPOSE. The record below is written by hand. A change that moves it
// edits this file, so the difference is in the pull request's diff for a reviewer, never folded
// into a regenerated snapshot. A failing design prints its fresh record as one
// `[jev-svg-baseline] record <id> <json>` line to compare against.
//
// `source` and `bound` were re-taken for the designers' names kept for the next import (#5434):
// with `data-noacg-name` and `data-noacg-names` left out, every record equals its previous value.
//
//   node --test scripts/jev-svg-baseline.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LADDER_VALUES } from './ladder-values.mjs';
import { measured } from './measured.mjs';
import { boundSvg, diff, recordInPage } from './svg-import-passes.test.mjs?library';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const DIR = root('e2e/fixtures/jev-svg/');
const manifest = JSON.parse(readFileSync(`${DIR}manifest.json`, 'utf8'));
const labels = JSON.parse(readFileSync(`${DIR}dev.expect.json`, 'utf8'));
const STRATA = ['lower-third', 'scoreboard', 'clock', 'quiz', 'credits', 'score-clock'];
const sha = (s) => createHash('sha256').update(s ?? '').digest('hex');

/** The Chromium build `text` was recorded on; another build lays text out differently. */
const RECORDED_ON = '161.0.8219.4';
/** Percentage points a font size may move and still match, as in the 51-file harness. */
const TOLERANCE = 1;

const designs = manifest.files.map((f) => {
  const markup = readFileSync(`${DIR}${f.path}`, 'utf8');
  const label = labels.designs.find((d) => d.id === f.id);
  return { name: f.id, file: f, markup, label };
});

/** Runs in the browser: per design, its importer layers with their element paths and source ids,
 *  every labelled anchor resolved to the layer at that path, and both markups in canonical form. */
const LAYERS = (items) => {
  const parse = (s) => new DOMParser().parseFromString(s, 'image/svg+xml').documentElement;
  const pathOf = (el, top) => {
    const out = [];
    for (let n = el; n && n !== top; n = n.parentElement) out.unshift([...n.parentElement.children].indexOf(n));
    return ['0', ...out].join('/');
  };
  const at = (top, path) => path.split('/').slice(1).reduce((el, i) => el?.children[Number(i)] ?? null, top);
  const canon = (el) => {
    const attrs = [...el.attributes].filter((a) => a.name !== 'xmlns' && !a.name.startsWith('xmlns:'))
      .map((a) => `${a.name}="${a.value}"`).sort();
    const kids = [...el.childNodes].map((n) => (n.nodeType === 1 ? canon(n) : n.nodeType === 3 || n.nodeType === 4 ? n.data : '')).join('');
    return `<${el.tagName}${attrs.map((a) => ` ${a}`).join('')}>${kids}</${el.tagName}>`;
  };
  return items.map(({ sanitized, bound, anchors }) => {
    const top = parse(sanitized);
    const layers = [...top.querySelectorAll('[data-noacg-candidate]')].map((el) =>
      `${el.getAttribute('data-noacg-candidate')} ${el.tagName} @${pathOf(el, top)} #${el.getAttribute('id') ?? '-'}`);
    const resolved = anchors.map((a) => {
      const el = at(top, a.path);
      return { ...a, layer: el && el.tagName === a.tag ? el.getAttribute('data-noacg-candidate') : null };
    });
    return { layers, resolved, sanitized: canon(top), bound: bound ? canon(parse(bound)) : null };
  });
};

/** A design's labelled anchors: its fields (credits through their sub-anchors) and its decoys. */
function anchorsOf(label) {
  if (!label) return [];
  const field = (f) => ({ role: f.role, kind: f.kind, path: f.source.element_path, tag: f.source.tag });
  return [
    ...label.expected.fields.flatMap((f) => (f.source_anchors ? f.source_anchors.map(field) : [field(f)])),
    ...(label.expected.noneditable ?? []).map((n) => ({ role: 'decoy', kind: 'fixed', path: n.source.element_path, tag: n.source.tag })),
  ];
}

const started = Date.now();
let browser = null;
let layered = null;
const raws = await recordInPage(designs, LADDER_VALUES, async (page, records) => {
  browser = page.context().browser().version();
  layered = await page.evaluate(LAYERS, designs.map((d) => {
    const raw = records[d.name];
    return { sanitized: raw.markup ?? '<svg/>', bound: raw.template ? boundSvg(raw.template.html) : null, anchors: anchorsOf(d.label) };
  }));
});
const records = Object.fromEntries(designs.map((d, i) => [d.name, recordOf(raws[d.name], layered[i])]));
const seconds = ((Date.now() - started) / 1000).toFixed(1);
measured(designs.length, 'jev-svg development designs');
console.log(`[jev-svg-baseline] ${designs.length} designs in ${seconds} s on Chromium ${browser}`);

/** One design's record, in the shape of BASELINE below. */
function recordOf(raw, extra) {
  if (raw.refused) return { refused: raw.refused };
  const rows = new Map(raw.fieldList.fields.map((f) => [f.candidateId, f]));
  const offered = (id) => (!id ? '' : rows.has(id) ? (rows.get(id).on ? ' on' : ' off') : ' not offered');
  return {
    behaviour: raw.proposal.behaviour ? raw.proposal.behaviour.kind : null,
    layers: extra.layers,
    fields: raw.fieldList.fields.map((f) => `${f.candidateId} ${f.on ? 'on' : 'off'} ${f.kind}${f.numeric ? ' numeric' : ''}${f.clock ? ' clock' : ''} "${f.title}"`),
    controls: raw.template.fields.map((f) => `${f.field} ${f.ftype} "${f.title}"`),
    labels: extra.resolved.map((a) => `${a.role} ${a.kind} @${a.path} -> ${a.layer ?? 'no layer'}${offered(a.layer)}`),
    appearance: {
      source: sha(extra.sanitized),
      bound: sha(extra.bound),
      css: sha(raw.template.css),
      js: sha(raw.template.js),
      layout: sha(raw.tables.layout),
      behaviour: sha(raw.tables.behaviour),
    },
    gate: raw.gate,
    text: Object.fromEntries(['rest', ...Object.keys(LADDER_VALUES)].map((k) => [k, raw.runtime[k].lines.map((l) =>
      `${l.id} ${l.lines} ${l.sizePct ?? '-'} ${l.over ? 'over' : 'fits'}`)])),
  };
}

/** Every text line that moved: painted lines and overflow exactly, font size within TOLERANCE. */
function textMoves(was = {}, now = {}) {
  const out = [];
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    const a = was[key] ?? [];
    const b = now[key] ?? [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const [x, y] = [a[i]?.split(' '), b[i]?.split(' ')];
      const same = x && y && x[0] === y[0] && x[1] === y[1] && x[3] === y[3]
        && (x[2] === y[2] || Math.abs(Number(x[2]) - Number(y[2])) <= TOLERANCE);
      if (!same) out.push(`text.${key}.${i}: ${JSON.stringify(a[i])} -> ${JSON.stringify(b[i])}`);
    }
  }
  return out;
}

/** Recorded 2026-10-31 on main 6b3592c3, before any jev-svg-import row changed the importer. */
const BASELINE = {
  'lower-third-1': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      's1 rect @0/1 #-',
      's2 rect @0/2 #-',
      't0 text @0/3 #presenter',
      't1 text @0/4 #role',
      't2 text @0/5 #score',
    ],
    fields: [
      't0 on text "presenter"',
      't1 on text "role"',
      't2 on text "score"',
    ],
    controls: [
      'f0 textfield "presenter"',
      'f1 textfield "role"',
      'f2 textfield "score"',
    ],
    labels: [
      'person.name text @0/3 -> t0 on',
      'person.role text @0/4 -> t1 on',
      'decoy fixed @0/5 -> t2 on',
    ],
    appearance: {
      source: '413f2969baf4f91b28a56e92c19fc20f3af04ccd7ed94dc48f69085cfaef2ba7',
      bound: '3a8b09210ffac1a6f68a318689b9272d7ca3132839ab3c1bde5c5003bc29cf16',
      css: '498c73f97cea1a2c645f783063534d6c103f4c71664d7f4d7edb3d5c7fa3bb32',
      js: 'b0fd91624498a3e91e23d9a6cd66569f22cf411880ddc99ce41955d0d1d08fc9',
      layout: '32e2098cb7fb9fd0c13a9806806ad4c0c970e0fb29b93c51712c6622b4aba46c',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits'],
      over1: ['f0 1 76 fits', 'f1 1 100 fits', 'f2 4 100 fits'],
      over2: ['f0 1 61 over', 'f1 1 96 over', 'f2 5 100 fits'],
      over3: ['f0 2 59 over', 'f1 2 71 over', 'f2 6 92 over'],
      absurd: ['f0 2 55 over', 'f1 2 71 over', 'f2 8 71 over'],
      unbroken: ['f0 1 88 fits', 'f1 1 100 fits', 'f2 1 34 over'],
    },
  },
  'lower-third-2': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      's1 rect @0/1/0 #-',
      't0 text @0/1/1/0 #-',
      't1 text @0/1/1/1 #-',
      't2 text @0/1/1/2 #-',
      't3 text @0/2 #-',
    ],
    fields: [
      't0 on text "Ім’я"',
      't1 on text "Посада"',
      't2 on text "Київ"',
      't3 off text numeric "Text 4"',
    ],
    controls: [
      'f0 textfield "Ім’я"',
      'f1 textfield "Посада"',
      'f2 textfield "Київ"',
    ],
    labels: [
      'person.name text @0/1/1/0 -> t0 on',
      'person.role text @0/1/1/1 -> t1 on',
      'location text @0/1/1/2 -> t2 on',
      'decoy fixed @0/2 -> t3 off',
      'decoy fixed @0/3/0 -> no layer',
    ],
    appearance: {
      source: '7b15155f5ffbf34a124a7699947682f74b942e2a18d47713670ab075420813fa',
      bound: '55d80dd4022c406dee81c9fd45512cd6931b3b9df12b4e303080952b5a51bcfe',
      css: '7b29d76737fa66c5f178a783bb772c4f57c56464f23177abd0bca413d1ed8111',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits'],
      over1: ['f0 2 41 over', 'f1 2 50 over', 'f2 5 100 fits'],
      over2: ['f0 2 34 over', 'f1 2 42 over', 'f2 6 100 fits'],
      over3: ['f0 3 31 over', 'f1 3 32 over', 'f2 8 100 fits'],
      absurd: ['f0 3 30 over', 'f1 3 30 over', 'f2 10 84 over'],
      unbroken: ['f0 1 30 over', 'f1 1 31 over', 'f2 1 34 over'],
    },
  },
  'lower-third-3': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
    ],
    fields: [
    ],
    controls: [
    ],
    labels: [
    ],
    appearance: {
      source: '9832827458dfc70b303c3862be64f0c1f3b20544d7354b39da1d853c4a1c187b',
      bound: 'd0043df951dcc1031f3f7e4712d0f43a6c797fa2bc8f83733bc019c9e4b55a3f',
      css: '6567d0949e35e614d4bd88dcdd2a6e1c904496599f5b377146961ed0394704ff',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: { rest: [] },
  },
  'scoreboard-1': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      's1 rect @0/1 #-',
      's2 rect @0/2 #-',
      't0 text @0/3 #Team-A',
      't1 text @0/4 #Team-B',
      't2 text @0/5 #Value-A',
      't3 text @0/6 #Value-B',
      't4 text @0/7 #Clock',
    ],
    fields: [
      't0 on text "Team-A"',
      't1 on text "Team-B"',
      't2 on text numeric "Value-A"',
      't3 on text numeric "Value-B"',
      't4 on text numeric "Clock"',
    ],
    controls: [
      'f0 textfield "Team-A"',
      'f1 textfield "Team-B"',
      'f2 number "Value-A"',
      'f3 number "Value-B"',
      'f4 number "Clock"',
    ],
    labels: [
      'team.home text @0/3 -> t0 on',
      'team.away text @0/4 -> t1 on',
      'score.home number @0/5 -> t2 on',
      'score.away number @0/6 -> t3 on',
      'decoy fixed @0/7 -> t4 on',
    ],
    appearance: {
      source: 'ff749c50313f8270b6ebbccab688f5f6fc25337d41acbe30d9d78070fc556491',
      bound: 'db17705bb906c8b850a8aa3e613e6ce1e07be8d5370e903b0eca6f35221945d9',
      css: 'f7c1131d1b32d7076c382c459f749c45626445e71f99424f61f87f3664bba078',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      over1: ['f0 1 55 over', 'f1 1 55 over', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      over2: ['f0 2 48 over', 'f1 2 48 over', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      over3: ['f0 2 42 over', 'f1 2 42 over', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      absurd: ['f0 3 31 over', 'f1 3 31 over', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      unbroken: ['f0 1 55 over', 'f1 1 55 over', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
    },
  },
  'scoreboard-2': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      's1 rect @0/1 #-',
      't0 text @0/2 #-',
      't1 text @0/4 #-',
      't2 text @0/5 #-',
      't3 text @0/6 #-',
      't4 text @0/7 #-',
    ],
    fields: [
      't0 on text "MATCH"',
      't1 on text "Команда"',
      't2 on text numeric "Шар 7"',
      't3 on text "Команда 2"',
      't4 on text numeric "Шар 8"',
    ],
    controls: [
      'f0 textfield "MATCH"',
      'f1 textfield "Команда"',
      'f2 number "Шар 7"',
      'f3 textfield "Команда 2"',
      'f4 number "Шар 8"',
    ],
    labels: [
      'team.home text @0/4 -> t1 on',
      'score.home number @0/5 -> t2 on',
      'team.away text @0/6 -> t3 on',
      'score.away number @0/7 -> t4 on',
      'decoy fixed @0/2 -> t0 on',
    ],
    appearance: {
      source: '53935010f66553ca44d96897af63443a0124649dc7070dd81571f0474c79a84f',
      bound: '00f9b440dffdc514389324fa0ad8aad462a654f47c0d44bf60dfc4fa8fa48d32',
      css: '525695f02378c8589697bf3af856aa600119bddfb8e8f9b83c419d50725e04f8',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      over1: ['f0 1 55 over', 'f1 2 50 over', 'f2 1 100 fits', 'f3 2 50 over', 'f4 1 100 fits'],
      over2: ['f0 2 50 over', 'f1 2 50 over', 'f2 1 100 fits', 'f3 2 50 over', 'f4 1 100 fits'],
      over3: ['f0 2 50 over', 'f1 2 35 over', 'f2 1 100 fits', 'f3 2 35 over', 'f4 1 100 fits'],
      absurd: ['f0 2 32 over', 'f1 3 32 over', 'f2 1 100 fits', 'f3 3 32 over', 'f4 1 100 fits'],
      unbroken: ['f0 1 55 over', 'f1 1 38 over', 'f2 1 100 fits', 'f3 1 38 over', 'f4 1 100 fits'],
    },
  },
  'scoreboard-3': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/1 #-',
      't1 text @0/2 #Score',
      's1 rect @0/3 #-',
      't2 text @0/4 #layer0',
      't3 text @0/5 #layer1',
      's2 rect @0/6 #-',
      't4 text @0/7 #layer2',
      't5 text @0/8 #layer3',
      's3 rect @0/9 #-',
      't6 text @0/10 #layer4',
      't7 text @0/11 #layer5',
      's4 rect @0/12 #-',
      't8 text @0/13 #layer6',
      't9 text @0/14 #layer7',
    ],
    fields: [
      't0 on text "ROUND ROBIN"',
      't1 on text numeric "Score"',
      't2 on text "Marsh"',
      't3 on text numeric "Text 4"',
      't4 on text "Dune"',
      't5 on text numeric "Text 6"',
      't6 on text "Reef"',
      't7 on text numeric "Text 8"',
      't8 on text "Grove"',
      't9 on text numeric "Text 10"',
    ],
    controls: [
      'f0 textfield "ROUND ROBIN"',
      'f1 number "Score"',
      'f2 textfield "Marsh"',
      'f3 number "Text 4"',
      'f4 textfield "Dune"',
      'f5 number "Text 6"',
      'f6 textfield "Reef"',
      'f7 number "Text 8"',
      'f8 textfield "Grove"',
      'f9 number "Text 10"',
    ],
    labels: [
      'team.1 text @0/4 -> t2 on',
      'score.1 number @0/5 -> t3 on',
      'team.2 text @0/7 -> t4 on',
      'score.2 number @0/8 -> t5 on',
      'team.3 text @0/10 -> t6 on',
      'score.3 number @0/11 -> t7 on',
      'team.4 text @0/13 -> t8 on',
      'score.4 number @0/14 -> t9 on',
      'decoy fixed @0/1 -> t0 on',
      'decoy fixed @0/2 -> t1 on',
    ],
    appearance: {
      source: '874cae0e155850c7d849ca2517cda30787933caa6d3543915ea2b92552e7b90a',
      bound: '64c764e9dbf6454a81ea8a7dd2de36cf8a62aa101b9ddff162b395da8862e508',
      css: 'ec9422e22a12cdded5b345fd6f718d9250fe5fb057d3727f851db35d9fff7f15',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits', 'f6 1 100 fits', 'f7 1 100 fits', 'f8 1 100 fits', 'f9 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits', 'f6 1 100 fits', 'f7 1 100 fits', 'f8 1 100 fits', 'f9 1 100 fits'],
      over1: ['f0 2 100 fits', 'f1 1 100 fits', 'f2 1 55 over', 'f3 1 100 fits', 'f4 1 55 over', 'f5 1 100 fits', 'f6 1 55 over', 'f7 1 100 fits', 'f8 1 55 over', 'f9 1 100 fits'],
      over2: ['f0 2 91 over', 'f1 1 100 fits', 'f2 2 49 over', 'f3 1 100 fits', 'f4 2 49 over', 'f5 1 100 fits', 'f6 2 49 over', 'f7 1 100 fits', 'f8 2 49 over', 'f9 1 100 fits'],
      over3: ['f0 3 67 over', 'f1 1 100 fits', 'f2 2 47 over', 'f3 1 100 fits', 'f4 2 46 over', 'f5 1 100 fits', 'f6 2 46 over', 'f7 1 100 fits', 'f8 2 47 over', 'f9 1 100 fits'],
      absurd: ['f0 3 60 over', 'f1 1 100 fits', 'f2 3 33 over', 'f3 1 100 fits', 'f4 3 33 over', 'f5 1 100 fits', 'f6 3 33 over', 'f7 1 100 fits', 'f8 3 33 over', 'f9 1 100 fits'],
      unbroken: ['f0 1 67 over', 'f1 1 100 fits', 'f2 1 55 over', 'f3 1 100 fits', 'f4 1 55 over', 'f5 1 100 fits', 'f6 1 55 over', 'f7 1 100 fits', 'f8 1 55 over', 'f9 1 100 fits'],
    },
  },
  'clock-1': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/2 #timer',
      't1 text @0/3 #-',
    ],
    fields: [
      't0 on text clock "timer"',
      't1 on text "STUDIO 12"',
    ],
    controls: [
      'f0 textfield "timer"',
      'f1 textfield "STUDIO 12"',
    ],
    labels: [
      'clock.display clock @0/2 -> t0 on',
      'decoy fixed @0/3 -> t1 on',
    ],
    appearance: {
      source: '7fcd411de0bfd75f098b66df17cb6688ee2b0dc5e3fec96d5e191a2b91962398',
      bound: '52c2cf587de4d530299a01bda7221ac66d821a40d07275ec2bfef50b6f82cae4',
      css: '65c402060317c057e11930c055ef120182fc8f4c67538ee92c8d00388ec9c2a7',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits'],
      short: ['f0 1 75 fits', 'f1 1 100 fits'],
      over1: ['f0 3 32 over', 'f1 2 48 over'],
      over2: ['f0 3 30 over', 'f1 2 48 over'],
      over3: ['f0 3 30 over', 'f1 2 37 over'],
      absurd: ['f0 3 30 over', 'f1 3 33 over'],
      unbroken: ['f0 1 30 over', 'f1 1 55 over'],
    },
  },
  'clock-2': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      's1 rect @0/1/0 #-',
      't0 text @0/1/1 #-',
      't1 text @0/1/2/0 #-',
    ],
    fields: [
      't0 on text "В ЕФІРІ ЗА"',
      't1 on text clock "Текст 2"',
    ],
    controls: [
      'f0 textfield "В ЕФІРІ ЗА"',
      'f1 textfield "Текст 2"',
    ],
    labels: [
      'clock.display clock @0/1/2/0 -> t1 on',
      'decoy fixed @0/1/1 -> t0 on',
      'decoy fixed @0/2/0 -> no layer',
    ],
    appearance: {
      source: 'd84daaf3e509cbe9eff4c9781ed02293fea321381f53273445e69b0e12df7f8c',
      bound: '12ac697fe511a012aa41d5e8785e7f08657740d26baadf3274bf79935fdb9c98',
      css: 'e87362dfd3c8f9bd2030a318e97002276992619d92f6e934d0d33f5d8c45051b',
      js: 'b0fd91624498a3e91e23d9a6cd66569f22cf411880ddc99ce41955d0d1d08fc9',
      layout: '32e2098cb7fb9fd0c13a9806806ad4c0c970e0fb29b93c51712c6622b4aba46c',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 82 fits'],
      over1: ['f0 3 88 over', 'f1 3 33 over'],
      over2: ['f0 4 80 over', 'f1 3 30 over'],
      over3: ['f0 5 63 over', 'f1 3 30 over'],
      absurd: ['f0 6 52 over', 'f1 3 30 over'],
      unbroken: ['f0 1 35 over', 'f1 1 30 over'],
    },
  },
  'clock-3': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/1 #-',
      't1 text @0/2 #Text_04',
      't2 text @0/3 #-',
    ],
    fields: [
      't0 on text "Doors open"',
      't1 on text clock "Text 2"',
      't2 on text "UTC?"',
    ],
    controls: [
      'f0 textfield "Doors open"',
      'f1 textfield "Text 2"',
      'f2 textfield "UTC?"',
    ],
    labels: [
      'clock.display clock @0/2 -> t1 on',
      'decoy fixed @0/1 -> t0 on',
      'decoy fixed @0/3 -> t2 on',
    ],
    appearance: {
      source: '2e4a7d20e04821a06a29be2e5e0c46cd48d00b97794b0ae75f2f080c39466efb',
      bound: '89355751179d4167b43b2b4f47e5190cc0b23658f6d43eb25136ef256a1359fe',
      css: '7d1c698e7200e429524a075bec4628bf228d5ed7996fad441e8eb204bc8f75b9',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits'],
      over1: ['f0 1 60 over', 'f1 2 43 over', 'f2 1 81 over'],
      over2: ['f0 1 55 over', 'f1 2 36 over', 'f2 2 67 over'],
      over3: ['f0 2 50 over', 'f1 3 32 over', 'f2 2 67 over'],
      absurd: ['f0 2 41 over', 'f1 3 30 over', 'f2 2 56 over'],
      unbroken: ['f0 1 69 over', 'f1 1 30 over', 'f2 1 93 over'],
    },
  },
  'quiz-1': {
    behaviour: 'quiz',
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/1 #Question',
      's1 rect @0/2 #-',
      't1 text @0/3 #answer1',
      's2 rect @0/4 #-',
      't2 text @0/5 #answer2',
      's3 rect @0/6 #-',
      't3 text @0/7 #answer3',
      's4 rect @0/8 #-',
      't4 text @0/9 #answer4',
    ],
    fields: [
      't0 on text "Question"',
      't1 on text "answer1"',
      't2 on text "answer2"',
      't3 on text "answer3"',
      't4 on text "answer4"',
    ],
    controls: [
      'f0 textfield "Question"',
      'f1 textfield "answer1"',
      'f2 textfield "answer2"',
      'f3 textfield "answer3"',
      'f4 textfield "answer4"',
      'f5 dropdown "Correct answer"',
      'f6 dropdown "Selected answer"',
    ],
    labels: [
      'quiz.question text @0/1 -> t0 on',
      'quiz.answer.1 text @0/3 -> t1 on',
      'quiz.answer.2 text @0/5 -> t2 on',
      'quiz.answer.3 text @0/7 -> t3 on',
      'quiz.answer.4 text @0/9 -> t4 on',
    ],
    appearance: {
      source: '30e63f05be937d717485bc7dc6896d845c4302ccf85513485063344ec62e2310',
      bound: 'a47f31f0f889a6cfa1f468ddc16b43eaecefc568f64d1d144e8cea553b2fe40b',
      css: '90b01af24c48512bd868a7cbcc2bb2f73d4b52b1a4228be519d2b37568459fbf',
      js: '28ff83af547ac4470866b2f60dacd8a1529932c21a46f31c4bbc7be2f446491c',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: 'a7ebb963fa864b84c15fc3fa9fa6b6f1b94ba3ed701fa60fb27ac61333229f8d',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      over1: ['f0 2 100 fits', 'f1 3 92 fits', 'f2 3 92 fits', 'f3 3 92 fits', 'f4 3 92 fits'],
      over2: ['f0 2 100 fits', 'f1 3 86 fits', 'f2 3 86 fits', 'f3 3 86 fits', 'f4 3 86 fits'],
      over3: ['f0 3 94 fits', 'f1 4 68 fits', 'f2 4 68 fits', 'f3 4 68 fits', 'f4 4 68 fits'],
      absurd: ['f0 3 87 fits', 'f1 5 55 over', 'f2 5 55 over', 'f3 5 55 over', 'f4 5 55 over'],
      unbroken: ['f0 1 96 fits', 'f1 1 55 over', 'f2 1 55 over', 'f3 1 55 over', 'f4 1 55 over'],
    },
  },
  'quiz-2': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/1 #-',
      't1 text @0/3 #-',
      't2 text @0/4 #-',
      't3 text @0/6 #-',
      't4 text @0/7 #-',
      't5 text @0/9 #-',
      't6 text @0/10 #-',
      't7 text @0/12 #-',
      't8 text @0/13 #-',
    ],
    fields: [
      't0 on text "Питання"',
      't1 on text numeric "Text 2"',
      't2 on text "Текст"',
      't3 on text numeric "Text 4"',
      't4 on text "Текст 2"',
      't5 on text numeric "Text 6"',
      't6 on text "Текст 3"',
      't7 on text numeric "Text 8"',
      't8 on text "Текст 4"',
    ],
    controls: [
      'f0 textfield "Питання"',
      'f1 number "Text 2"',
      'f2 textfield "Текст"',
      'f3 number "Text 4"',
      'f4 textfield "Текст 2"',
      'f5 number "Text 6"',
      'f6 textfield "Текст 3"',
      'f7 number "Text 8"',
      'f8 textfield "Текст 4"',
    ],
    labels: [
      'quiz.question text @0/1 -> t0 on',
      'quiz.answer.1 text @0/4 -> t2 on',
      'quiz.answer.2 text @0/7 -> t4 on',
      'quiz.answer.3 text @0/10 -> t6 on',
      'quiz.answer.4 text @0/13 -> t8 on',
      'decoy fixed @0/3 -> t1 on',
      'decoy fixed @0/6 -> t3 on',
      'decoy fixed @0/9 -> t5 on',
      'decoy fixed @0/12 -> t7 on',
      'decoy fixed @0/14/0 -> no layer',
    ],
    appearance: {
      source: '46f18697b0912c78d237d0724fbf6e4493b74bc56a4d25b9c6686cef0808065c',
      bound: '6b6bee6fe8cf5e8b012e080728d11a27ecf489266846e407c5063ac13fe5fa33',
      css: '8ba74b0f51551503728cc9acff363bf3e093705eba8a472085ba22dfe3c31cac',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits', 'f6 1 100 fits', 'f7 1 100 fits', 'f8 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits', 'f6 1 100 fits', 'f7 1 100 fits', 'f8 1 100 fits'],
      over1: ['f0 1 62 over', 'f1 1 100 fits', 'f2 1 55 over', 'f3 1 100 fits', 'f4 1 55 over', 'f5 1 100 fits', 'f6 1 55 over', 'f7 1 100 fits', 'f8 3 100 fits'],
      over2: ['f0 1 55 over', 'f1 1 100 fits', 'f2 2 48 over', 'f3 1 100 fits', 'f4 2 48 over', 'f5 1 100 fits', 'f6 2 48 over', 'f7 1 100 fits', 'f8 3 100 fits'],
      over3: ['f0 2 50 over', 'f1 1 100 fits', 'f2 2 46 over', 'f3 1 100 fits', 'f4 2 46 over', 'f5 1 100 fits', 'f6 2 46 over', 'f7 1 100 fits', 'f8 4 79 fits'],
      absurd: ['f0 2 42 over', 'f1 1 100 fits', 'f2 3 32 over', 'f3 1 100 fits', 'f4 3 32 over', 'f5 1 100 fits', 'f6 3 32 over', 'f7 1 100 fits', 'f8 5 62 over'],
      unbroken: ['f0 1 71 over', 'f1 1 100 fits', 'f2 1 55 over', 'f3 1 100 fits', 'f4 1 55 over', 'f5 1 100 fits', 'f6 1 55 over', 'f7 1 100 fits', 'f8 1 55 over'],
    },
  },
  'quiz-3': {
    behaviour: 'recipe',
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/1 #score',
      's1 path @0/2 #-',
      's2 path @0/3 #-',
      't1 text @0/4 #Clock',
      't2 text @0/5 #Reveal',
      't3 text @0/6 #-',
    ],
    fields: [
      't0 on text "score"',
      't1 on text "Clock"',
      't2 on text "Reveal"',
      't3 on text "Text 4"',
    ],
    controls: [
      'f0 textfield "score"',
      'f1 textfield "Clock"',
      'f2 textfield "Text 4"',
      'f3 textfield "The reveal"',
    ],
    labels: [
      'quiz.question text @0/1 -> t0 on',
      'quiz.answer.1 text @0/4 -> t1 on',
      'quiz.answer.2 text @0/5 -> t2 on',
      'decoy fixed @0/6 -> t3 on',
    ],
    appearance: {
      source: 'ce1084c6ca87f10ee507484c519b71723d9e77d547921dae105676978a3c5a6d',
      bound: '826f10e4a2a6fcc5307155b146a85e2db3f5c9d0975d9ac960b7b0996f7184f2',
      css: 'f6574fb12c84a128b5f2110595c66ca00f1542234a8c9f60b7860b5baa470eda',
      js: '63d7bb2d89baee4ef2fff47dc4e2518476499c4aa7aa348f1ef3d4f2c57a6c23',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '17d5e70f01e2236b374607c10b45818cf0369ba2243d5b870813db1d30bfa5b4',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 2 100 fits', 'f2 1 100 fits'],
      over1: ['f0 2 93 fits', 'f1 5 51 over', 'f2 1 100 fits'],
      over2: ['f0 2 93 fits', 'f1 6 42 over', 'f2 1 100 fits'],
      over3: ['f0 2 75 fits', 'f1 7 36 over', 'f2 1 100 fits'],
      absurd: ['f0 3 62 fits', 'f1 8 30 over', 'f2 2 100 fits'],
      unbroken: ['f0 1 81 fits', 'f1 1 30 over', 'f2 1 100 fits'],
    },
  },
  'credits-1': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/1 #-',
      't1 text @0/2 #role0',
      't2 text @0/3 #name0-0',
      't3 text @0/4 #name0-1',
      't4 text @0/5 #role1',
      't5 text @0/6 #name1-0',
    ],
    fields: [
      't0 on text "PRODUCTION"',
      't1 on text "role0"',
      't2 on text "name0-0"',
      't3 on text "name0-1"',
      't4 on text "role1"',
      't5 on text "name1-0"',
    ],
    controls: [
      'f0 textfield "PRODUCTION"',
      'f1 textfield "role0"',
      'f2 textfield "name0-0"',
      'f3 textfield "name0-1"',
      'f4 textfield "role1"',
      'f5 textfield "name1-0"',
    ],
    labels: [
      'credits.role text @0/2 -> t1 on',
      'credits.name text @0/3 -> t2 on',
      'credits.name text @0/4 -> t3 on',
      'credits.role text @0/5 -> t4 on',
      'credits.name text @0/6 -> t5 on',
      'decoy fixed @0/1 -> t0 on',
    ],
    appearance: {
      source: 'df45dfa16e332385b0354028279e6e7afb72158b8cc92e50807d2ca173aacdff',
      bound: '2239bbc38c92a2215f914a1573fc6d7b1941796633940d0165df15cca9727ed8',
      css: '20f978ebb75e7989c548fa95049a677a90a7acc5e98c62f6c57d29754ac47c55',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits'],
      over1: ['f0 1 80 fits', 'f1 1 97 fits', 'f2 1 68 over', 'f3 1 68 over', 'f4 2 100 fits', 'f5 2 100 fits'],
      over2: ['f0 1 64 over', 'f1 1 78 over', 'f2 1 55 over', 'f3 1 55 over', 'f4 2 100 fits', 'f5 2 100 fits'],
      over3: ['f0 1 55 over', 'f1 1 55 over', 'f2 2 48 over', 'f3 2 48 over', 'f4 2 100 fits', 'f5 3 100 fits'],
      absurd: ['f0 2 48 over', 'f1 2 48 over', 'f2 2 46 over', 'f3 2 46 over', 'f4 3 72 over', 'f5 5 100 fits'],
      unbroken: ['f0 1 92 fits', 'f1 1 100 fits', 'f2 1 78 fits', 'f3 1 78 fits', 'f4 1 100 fits', 'f5 1 78 fits'],
    },
  },
  'credits-2': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      's1 rect @0/1 #-',
      't0 text @0/2 #-',
      't1 text @0/3 #-',
      't2 text @0/4 #-',
      't3 text @0/5 #-',
      't4 text @0/6 #-',
      't5 text @0/7 #-',
    ],
    fields: [
      't0 on text "ÉQUIPE"',
      't1 on text "fonction"',
      't2 on text "nom"',
      't3 on text "fonction 2"',
      't4 on text "nom 2"',
      't5 on text "nom 3"',
    ],
    controls: [
      'f0 textfield "ÉQUIPE"',
      'f1 textfield "fonction"',
      'f2 textfield "nom"',
      'f3 textfield "fonction 2"',
      'f4 textfield "nom 2"',
      'f5 textfield "nom 3"',
    ],
    labels: [
      'credits.role text @0/3 -> t1 on',
      'credits.name text @0/4 -> t2 on',
      'credits.role text @0/5 -> t3 on',
      'credits.name text @0/6 -> t4 on',
      'credits.name text @0/7 -> t5 on',
      'decoy fixed @0/2 -> t0 on',
    ],
    appearance: {
      source: 'f05607f440799635b3f7d83d6b023b1c5a1e1b8bc1c660b483d043e67771dda2',
      bound: '54a242e4979cf22ae7b777359b5f44b090949a39c5073858be46108fc37bafe4',
      css: '64c8c40059781e38f0a4579ccaa245537b429113205d3f1b999265cb20168bed',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits'],
      over1: ['f0 1 99 fits', 'f1 1 55 over', 'f2 1 59 over', 'f3 3 100 fits', 'f4 1 59 over', 'f5 2 100 fits'],
      over2: ['f0 1 79 over', 'f1 2 50 over', 'f2 1 55 over', 'f3 4 100 fits', 'f4 1 55 over', 'f5 2 91 fits'],
      over3: ['f0 1 55 over', 'f1 2 42 over', 'f2 2 50 over', 'f3 5 82 over', 'f4 2 50 over', 'f5 3 67 over'],
      absurd: ['f0 2 48 over', 'f1 3 32 over', 'f2 2 40 over', 'f3 6 67 over', 'f4 2 40 over', 'f5 3 60 over'],
      unbroken: ['f0 1 100 fits', 'f1 1 55 over', 'f2 1 68 over', 'f3 1 55 over', 'f4 1 68 over', 'f5 1 67 over'],
    },
  },
  'credits-3': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/1 #-',
      't1 text @0/2/0 #Layer1',
      't2 text @0/2/1 #Layer2',
      't3 text @0/3/0 #Layer3',
      't4 text @0/3/1 #Layer4',
    ],
    fields: [
      't0 on text "CREDITS"',
      't1 on text "Design"',
      't2 on text "Jun Harbor"',
      't3 on text "Music"',
      't4 on text "Sol Reed"',
    ],
    controls: [
      'f0 textfield "CREDITS"',
      'f1 textfield "Design"',
      'f2 textfield "Jun Harbor"',
      'f3 textfield "Music"',
      'f4 textfield "Sol Reed"',
    ],
    labels: [
      'credits.role text @0/2/0 -> t1 on',
      'credits.name text @0/2/1 -> t2 on',
      'credits.role text @0/3/0 -> t3 on',
      'credits.name text @0/3/1 -> t4 on',
      'decoy fixed @0/1 -> t0 on',
    ],
    appearance: {
      source: '6c5e8aa57c329ace20351353719349142ac807e89b44f0ef23dfc7572b8c1907',
      bound: '2a6897581c16daaca1a091c7f71da829da406e995aa4d3954e53470efa91bc58',
      css: 'f7c1131d1b32d7076c382c459f749c45626445e71f99424f61f87f3664bba078',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      over1: ['f0 1 94 fits', 'f1 1 76 over', 'f2 2 67 fits', 'f3 4 71 over', 'f4 4 100 fits'],
      over2: ['f0 1 76 fits', 'f1 2 62 over', 'f2 2 67 fits', 'f3 4 71 over', 'f4 4 100 fits'],
      over3: ['f0 1 55 over', 'f1 2 62 over', 'f2 2 59 fits', 'f3 5 56 over', 'f4 5 80 fits'],
      absurd: ['f0 2 50 over', 'f1 2 55 over', 'f2 3 44 over', 'f3 6 45 over', 'f4 7 64 fits'],
      unbroken: ['f0 1 100 fits', 'f1 1 87 over', 'f2 1 65 fits', 'f3 1 30 over', 'f4 1 38 over'],
    },
  },
  'score-clock-1': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      's1 rect @0/1 #-',
      't0 text @0/2 #home',
      't1 text @0/3 #home-score',
      's2 rect @0/4 #-',
      't2 text @0/5 #match-time',
      't3 text @0/6 #away-score',
      't4 text @0/7 #away',
    ],
    fields: [
      't0 on text "home"',
      't1 on text numeric "home-score"',
      't2 on text clock "match-time"',
      't3 on text numeric "away-score"',
      't4 on text "away"',
    ],
    controls: [
      'f0 textfield "home"',
      'f1 number "home-score"',
      'f2 textfield "match-time"',
      'f3 number "away-score"',
      'f4 textfield "away"',
    ],
    labels: [
      'team.home text @0/2 -> t0 on',
      'score.home number @0/3 -> t1 on',
      'clock.display clock @0/5 -> t2 on',
      'score.away number @0/6 -> t3 on',
      'team.away text @0/7 -> t4 on',
    ],
    appearance: {
      source: '2688b4c3a82344fba131f6114b384d9c0dde50955bd00bc4c8707dcb9cd9c7ba',
      bound: '30678b61c18267457bdb9392043a8da11b5da87d77183780e7909aca325c1714',
      css: '2f879d10da8fc370c3f1a4979f24d825fcb6888c72d51e3023dffced7b3c9848',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      over1: ['f0 3 63 over', 'f1 1 100 fits', 'f2 2 34 over', 'f3 1 100 fits', 'f4 4 56 over'],
      over2: ['f0 4 59 over', 'f1 1 100 fits', 'f2 3 31 over', 'f3 1 100 fits', 'f4 4 55 over'],
      over3: ['f0 5 47 over', 'f1 1 100 fits', 'f2 3 30 over', 'f3 1 100 fits', 'f4 5 41 over'],
      absurd: ['f0 6 39 over', 'f1 1 100 fits', 'f2 3 30 over', 'f3 1 100 fits', 'f4 7 34 over'],
      unbroken: ['f0 1 30 over', 'f1 1 100 fits', 'f2 1 30 over', 'f3 1 100 fits', 'f4 1 30 over'],
    },
  },
  'score-clock-2': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/2 #-',
      's1 rect @0/3 #-',
      's2 rect @0/4 #-',
      't1 text @0/5 #-',
      't2 text @0/6 #-',
      't3 text @0/7 #-',
      't4 text @0/8 #-',
    ],
    fields: [
      't0 on text clock "Zegar"',
      't1 on text "Nazwa"',
      't2 on text "Nazwa 2"',
      't3 on text numeric "Wynik"',
      't4 on text numeric "Wynik 2"',
    ],
    controls: [
      'f0 textfield "Zegar"',
      'f1 textfield "Nazwa"',
      'f2 textfield "Nazwa 2"',
      'f3 number "Wynik"',
      'f4 number "Wynik 2"',
    ],
    labels: [
      'clock.display clock @0/2 -> t0 on',
      'team.home text @0/5 -> t1 on',
      'team.away text @0/6 -> t2 on',
      'score.home number @0/7 -> t3 on',
      'score.away number @0/8 -> t4 on',
    ],
    appearance: {
      source: 'fcb0eb869e40fc693c7f948d4e84d19684a2ed4f8e98b57ce51119716c91aee1',
      bound: '1468f1c1df1b92d151fab47cd5fc946765f83cbffdbb4c154206fb6b6c821054',
      css: '6567d0949e35e614d4bd88dcdd2a6e1c904496599f5b377146961ed0394704ff',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      short: ['f0 2 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits'],
      over1: ['f0 5 47 over', 'f1 2 43 over', 'f2 2 41 over', 'f3 1 100 fits', 'f4 1 100 fits'],
      over2: ['f0 5 42 over', 'f1 2 36 over', 'f2 2 34 over', 'f3 1 100 fits', 'f4 1 100 fits'],
      over3: ['f0 6 39 over', 'f1 3 33 over', 'f2 3 33 over', 'f3 1 100 fits', 'f4 1 100 fits'],
      absurd: ['f0 7 30 over', 'f1 3 30 over', 'f2 3 30 over', 'f3 1 100 fits', 'f4 1 100 fits'],
      unbroken: ['f0 1 30 over', 'f1 1 30 over', 'f2 1 30 over', 'f3 1 100 fits', 'f4 1 100 fits'],
    },
  },
  'score-clock-3': {
    behaviour: null,
    layers: [
      's0 rect @0/0 #-',
      't0 text @0/1 #timer',
      's1 rect @0/2/0 #-',
      't1 text @0/2/1 #object0',
      't2 text @0/2/2 #object2',
      's2 rect @0/2/3 #-',
      't3 text @0/2/4 #object1',
      't4 text @0/2/5 #object3',
      't5 text @0/3 #object4',
      't6 text @0/4 #-',
    ],
    fields: [
      't0 on text "timer"',
      't1 on text "object0"',
      't2 on text numeric "object2"',
      't3 on text "object1"',
      't4 on text numeric "object3"',
      't5 on text clock "object4"',
      't6 on text "Next fixture"',
    ],
    controls: [
      'f0 textfield "timer"',
      'f1 textfield "object0"',
      'f2 number "object2"',
      'f3 textfield "object1"',
      'f4 number "object3"',
      'f5 textfield "object4"',
      'f6 textfield "Next fixture"',
    ],
    labels: [
      'team.home text @0/2/1 -> t1 on',
      'score.home number @0/2/2 -> t2 on',
      'team.away text @0/2/4 -> t3 on',
      'score.away number @0/2/5 -> t4 on',
      'clock.display clock @0/3 -> t5 on',
      'decoy fixed @0/1 -> t0 on',
      'decoy fixed @0/4 -> t6 on',
    ],
    appearance: {
      source: '3c99f1b8b8c7d56ba85113ae429577b813c1fe8d80abf7a09d6496f19176af35',
      bound: 'e9f83643cc5c15ce2023cf1be04989df16c9b0208645bb46e6db725121197e03',
      css: '35b28f091e6113399d1caefce9d1d1900d74fef7496b998cc7a138ab62ea06d8',
      js: '871ba0f7ba28e94189491842a5d7dd260d8dd552457af74a6f104c997defe6f7',
      layout: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
      behaviour: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    },
    gate: [],
    text: {
      rest: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits', 'f6 1 100 fits'],
      short: ['f0 1 100 fits', 'f1 1 100 fits', 'f2 1 100 fits', 'f3 1 100 fits', 'f4 1 100 fits', 'f5 1 100 fits', 'f6 1 100 fits'],
      over1: ['f0 1 100 fits', 'f1 3 64 over', 'f2 1 100 fits', 'f3 3 64 over', 'f4 1 100 fits', 'f5 3 32 over', 'f6 3 100 fits'],
      over2: ['f0 2 100 fits', 'f1 3 62 over', 'f2 1 100 fits', 'f3 3 61 over', 'f4 1 100 fits', 'f5 3 32 over', 'f6 3 100 fits'],
      over3: ['f0 2 100 fits', 'f1 4 48 over', 'f2 1 100 fits', 'f3 4 48 over', 'f4 1 100 fits', 'f5 3 30 over', 'f6 5 100 fits'],
      absurd: ['f0 3 88 fits', 'f1 5 38 over', 'f2 1 100 fits', 'f3 5 38 over', 'f4 1 100 fits', 'f5 3 30 over', 'f6 7 100 fits'],
      unbroken: ['f0 1 100 fits', 'f1 1 31 over', 'f2 1 100 fits', 'f3 1 31 over', 'f4 1 100 fits', 'f5 1 30 over', 'f6 1 58 over'],
    },
  },
};

test('the baseline is the 18 development designs, three per stratum, each file as the manifest pins it', () => {
  assert.equal(manifest.partition, 'development');
  assert.equal(designs.length, 18);
  for (const stratum of STRATA) assert.equal(designs.filter((d) => d.label?.stratum === stratum).length, 3, stratum);
  for (const d of designs) assert.equal(sha(d.markup), d.file.sha256, `${d.name}: the file is not the one the manifest pins`);
  assert.deepEqual(Object.keys(BASELINE), designs.map((d) => d.name), 'a design has no record, or the record names one the manifest does not');
});

for (const d of designs) {
  test(`${d.name}: the import matches its recorded baseline`, () => {
    const { text: wasText, ...was } = BASELINE[d.name] ?? {};
    const { text, ...now } = records[d.name];
    const lines = diff(was, now, 0);
    const textMoved = textMoves(wasText, text);
    if (browser === RECORDED_ON) lines.push(...textMoved);
    // Printed when anything moved, the uncompared text included, so a CI log carries it.
    if (lines.length || textMoved.length) console.log(`[jev-svg-baseline] record ${d.name} ${JSON.stringify(records[d.name])}`);
    assert.equal(lines.length, 0, `${d.name} moved from its baseline:\n  ${lines.join('\n  ')}`);
  });
}

// On CI a different build fails rather than skips: a browser upgrade must re-take `text` in the diff,
// never switch the comparison off unseen.
test('the text is compared on the build it was recorded on', { skip: browser === RECORDED_ON || process.env.CI ? false : `recorded on Chromium ${RECORDED_ON}, this is ${browser}: CI compares it` }, () => {
  assert.equal(browser, RECORDED_ON, `CI runs Chromium ${browser}, the record's text is from ${RECORDED_ON}: take the printed records on this build and update RECORDED_ON`);
});
