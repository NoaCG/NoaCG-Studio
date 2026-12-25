// The hand-in verbs' own logic, offline: no network, no browser, no NoaCG deployment
// (docs/work-specs/noacg-harness/spec.md D3 and section 3.2).
//
//   - the digest (digest.ts): the one number that proves a delivered package is the version last
//     looked at. If it moved with key order or line endings, a Windows host and the container
//     would disagree about the same graphic; if it stayed put when a source changed, a stale
//     record would pass as reviewed.
//   - the coverage plan (coverage.ts): what the matrix holds. A plan that silently dropped the
//     light ground, an event or the long values would hand a reviewer frames that cannot show the
//     defect the matrix exists to show, and nothing downstream would notice.
//   - the refusals that need no browser: `coverage` and `record` without --out.
//   - the forced look (review.ts, docs/work-specs/harness-ladder/spec.md D1): `record --review`
//     hands in only a review with a verdict for every frame of the current coverage, none open and
//     none stale. A gate that let one frame through unseen would make the frames-opened count the
//     only check left.
//
// Run `npm run build` first - these import the built `dist/`.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

import { canonicalJson, sourceDigest } from '../dist/digest.js';
import { coveragePlan, fixtureLogo, fixturePhoto, frameFile, fullest, LATER_MS, LONG_LABEL_MIN, longer, MAX_UPDATES, MOST_ITEMS, mapStress, settlesOwnState, SETTLED_MS, sidesOf, STRIP_MS, tickerLabelProblem } from '../dist/coverage.js';
import { zipPathFor } from '../dist/commands/record.js';
import { standingsProblem } from '../dist/standings.js';
import { LOST_SHARE, pictureTextProblems, settledTexts } from '../dist/pictureText.js';
import { copies, earlierFrames, REVIEW_FORMAT, reviewFor, reviewProblems, reviewSummary, verdictState } from '../dist/review.js';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'dist', 'index.js');

function template(overrides = {}) {
  return {
    name: 'Board',
    type: 'scoreboard',
    resolution: { width: 1920, height: 1080 },
    fps: 50,
    html: '<div id="f0"></div>\r\n<div id="f2"></div>',
    css: '.a{}\r\n',
    js: 'function play(){}\n',
    fields: [],
    settings: { a: '1', b: '2' },
    assets: [{ path: 'b.png', data: 'data:,b' }, { path: 'a.png', data: 'data:,a' }],
    layers: [],
    ...overrides,
  };
}

const SCOREBOARD_FIELDS = [
  { field: 'f0', ftype: 'textfield', title: 'Home team', value: 'Lions' },
  { field: 'f1', ftype: 'number', title: 'Home score', value: '2' },
  { field: 'f2', ftype: 'textfield', title: 'Away team', value: 'Tigers' },
  { field: 'f3', ftype: 'number', title: 'Away score', value: '1' },
  { field: 'f4', ftype: 'filelist', title: 'Logo', value: 'images/logo.png' },
];
const defaultsOf = (fields) => Object.fromEntries(fields.map((f) => [f.field, f.value]));

test('the digest is the sources, not their key order, line endings or asset order', () => {
  const a = sourceDigest(template());
  assert.match(a, /^sha256:[0-9a-f]{64}$/);
  const reordered = template({ settings: { b: '2', a: '1' }, assets: [{ path: 'a.png', data: 'data:,a' }, { path: 'b.png', data: 'data:,b' }], html: '<div id="f0"></div>\n<div id="f2"></div>', css: '.a{}\n' });
  assert.equal(sourceDigest(reordered), a, 'the same graphic on a CRLF checkout or from another bridge order');
  for (const changed of [{ js: 'function play(){ }\n' }, { name: 'Board 2' }, { assets: [{ path: 'a.png', data: 'data:,A' }] }, { fields: [{ field: 'f0', ftype: 'textfield', title: 'T', value: 'x' }] }]) {
    assert.notEqual(sourceDigest(template(changed)), a, `a change to ${Object.keys(changed)[0]} is a new version`);
  }
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 3, c: undefined }] }), '{"a":[2,{"d":3}],"b":1}');
  // A zip carries the thumbnail `validate --screenshots` wrote as an asset; its folder is read
  // without it. Both are one version: the frame is an output, not a source (found in H3, where a
  // container's record.zip read as another version than the folder it was recorded from).
  const withThumbnail = template({ assets: [...template().assets, { path: 'thumbnail.png', data: 'data:image/png;base64,AAAA' }] });
  assert.equal(sourceDigest(withThumbnail), a, 'a thumbnail is never a new version');
});

test('a long value is about 1.7 times its sample and ends on the sample\'s own last word', () => {
  const v = longer('Senior Correspondent');
  assert.ok(v.length >= Math.ceil('Senior Correspondent'.length * 1.7), v);
  assert.ok(v.startsWith('Senior Correspondent '), v);
  assert.equal(longer('Got a question for the panel?'), 'Got a question for the panel? Got a question panel?', 'a sentence that just stops reads as one the graphic cut');
  for (const one of ['Senior Correspondent', 'Weekend for two in Lapland', 'News']) assert.ok(longer(one).endsWith(` ${one.split(' ').at(-1)}`), longer(one));
  assert.equal(longer('one\ntwo').split('\n').length, 2, 'each line of a list grows, the line count stays');
  assert.ok(longer('').length > 10, 'an empty sample still gets a long value');
  // #1246: a `Label | value` line grows its label, to at least LONG_LABEL_MIN characters, and
  // keeps its value, so a poll's long-value frames show a long option rather than `52 Yes`.
  const [yes, no] = longer('Yes | 52\nNo | 33').split('\n');
  assert.match(yes, /^Yes( Yes)+ \| 52$/);
  assert.ok(yes.length - ' | 52'.length >= LONG_LABEL_MIN, yes);
  assert.match(no, /^No( No)+ \| 33$/, 'every line grows its own label');
  const long = 'A longer answer option the presenter reads in full';
  assert.equal(longer(`${long} | 41`).split(' | ')[1], '41');
  assert.ok(longer(`${long} | 41`).startsWith(`${long} A longer`), 'a label already long still grows 1.7 times');
  assert.match(longer('Home | 2 | 1'), /^Home( Home)+ \| 2 \| 1$/, 'every cell after the label is kept as it is');
  assert.ok(longer('| 15').startsWith('| 15 '), 'a line with no label grows as plain text');
  assert.equal(longer('Senior Correspondent'), longer('Senior Correspondent', 1.7, 0), 'a plain text has no floor');
  // A later name or title grows as well, and a time in front stays a time (#769).
  const [time, talk, room] = longer('10:30 | Opening words | A2').split(' | ');
  assert.deepEqual([time, room], ['10:30', 'A2']);
  assert.ok(talk.length >= 32 && talk.startsWith('Opening words '), talk);
  assert.match(longer('Speaker | Maya Berg | FIN'), /^Speaker .{24,} \| Maya Berg .*Berg \| FIN$/);
  assert.match(longer('12 | Yes'), /^12 \| Yes .*Yes$/, 'the only word grows');
});

test('stress keys map by id first, then by field order, and say what they could not place', () => {
  assert.deepEqual(mapStress({ f0: 'A', f9: 'Z', logo: 'bright: x', background: 'busy: y' }, ['f0', 'f1']), { values: { f0: 'A' }, unmapped: ['f9'], homeless: [], placement: { f0: { to: 'f0', by: 'id' }, f9: { to: null, by: 'unmapped' } } });
  assert.deepEqual(mapStress({ f0: 'A', f1: 'B' }, ['name', 'title']), { values: { name: 'A', title: 'B' }, unmapped: [], homeless: [], placement: { f0: { to: 'name', by: 'position' }, f1: { to: 'title', by: 'position' } } }, 'an authored package names its own fields');
});

test('a two-sided board is found from titles that differ by a side word', () => {
  assert.deepEqual(sidesOf(SCOREBOARD_FIELDS), [['f0', 'f1'], ['f2', 'f3']]);
  assert.equal(sidesOf([{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }, { field: 'f1', ftype: 'textfield', title: 'Title', value: '' }]), null);
});

test('standings test the submitted controls, distinct supported live labels and both final pictures', () => {
  const defaults = { f0: 'Group B', f1: 'Round 2', f2: 'City | +12 | 42\nVale | -3 | 19', f3: 'GD | Points' };
  const plan = (ftype, stress) => coveragePlan({
    type: 'results-board', html: 'results-board-rows results-board-columns',
    fields: Object.keys(defaults).map((field) => ({
      field, ftype: field === 'f3' ? ftype : field === 'f2' ? 'textarea' : 'textfield', value: defaults[field],
    })),
    defaults, buttons: [], stepCount: 2, stress,
  });
  const fixed = plan('hidden');
  assert.equal(fixed.headingProblem, undefined);
  const { long, editorial } = fixed.valueSets;
  assert.equal(long.f3, defaults.f3);
  assert.equal(editorial.f3, defaults.f3);
  assert.match(editorial.f2, /^Atlético de San Cristóbal \| \+12 \| 42\nUnion \| -3 \| 19$/);
  assert.notEqual(long.f2, editorial.f2);
  for (const name of ['long', 'empty']) {
    assert.deepEqual(fixed.renders.filter(r => r.name.startsWith(name + '-end') && r.standings).map(r => r.ground), ['video', 'light']);
  }
  for (const f3 of [undefined, '', defaults.f3, 'GD |', 'Goals']) {
    assert.match(plan('textfield', f3 === undefined ? undefined : { f3 }).headingProblem, /editable/);
  }
  const live = plan('textfield', { f3: 'Difference | Total points' });
  assert.equal(live.headingProblem, undefined);
  assert.equal(live.valueSets.long.f3, 'Difference | Total points');
  assert.equal(standingsProblem(defaults, { columns: ['GD', 'POINTS'] }, true), null);
  assert.match(standingsProblem(defaults, { columns: ['GD GD', 'Points'] }, true), /headings/);
});

test('a sole headline or story gets a real blank without clearing the show setting', () => {
  for (const type of ['blank', 'ticker']) {
    const fields = [
      { field: 'f0', ftype: type === 'ticker' ? 'textarea' : 'textfield', title: 'Story', value: 'Harbour opens' },
      { field: 'f1', ftype: 'hidden', title: 'Category', value: 'Local' },
    ];
    const input = { type, fields, defaults: defaultsOf(fields), buttons: [], stepCount: 2, html: '<span class="ticker-label"></span>' };
    const { valueSets, renders } = coveragePlan(input);
    assert.deepEqual(valueSets.empty, { f0: '', f1: 'Local' });
    assert.equal(valueSets.sample.f0, 'Harbour opens');
    assert.equal(valueSets.long.f1, 'Local');
    assert.equal(renders.find(r => r.name === 'long-video').tickerLabel, type === 'ticker' ? 'Local' : undefined);
    assert.equal(renders.find(r => r.name === 'empty-end').tickerLabel, undefined);
    const custom = coveragePlan({ ...input, html: '<canvas></canvas>' });
    assert.ok(custom.renders.every(r => r.tickerLabel === undefined));
    const photo = [...fields, { field: 'f2', ftype: 'filelist', title: 'Photo', value: 'photo.jpg' }];
    assert.equal(coveragePlan({ ...input, fields: photo, defaults: defaultsOf(photo) }).valueSets.empty.f0, 'Harbour opens');
  }
});

test('a sole list field gets an empty input alongside the populated sample', () => {
  const fields = [{ field: 'f0', ftype: 'textarea', title: 'Teams', value: 'Town | 3\nCity | 2' }];
  const { valueSets } = coveragePlan({ fields, defaults: defaultsOf(fields), buttons: [], stepCount: 1 });
  assert.equal(valueSets.empty.f0, '');
  assert.equal(valueSets.sample.f0, fields[0].value);
  const custom = (f0) => coveragePlan({ type: 'blank', fields, defaults: { f0 }, buttons: [], stepCount: 1 });
  assert.equal(custom('Town | 3\nCity | 2\nUnion | 1').valueSets['no-names'], undefined);
  const table = custom('A | +4 | 12\nB | 1 | 9\nC | -1 | 6\nD | -3 | 3');
  assert.equal(table.valueSets['missing-third'].f0, 'A | +4 | 12\nB | 1 | 9\n| -1 | 6\nD | -3 | 3');
  assert.equal(table.valueSets['no-names'].f0, '| +4 | 12\n| 1 | 9\n| -1 | 6\n| -3 | 3');
  assert.ok(!table.renders.some(r => r.standings), 'custom tables get pictures without assuming the standard DOM');
});

test('standings coverage removes only team names and checks the same figures on both grounds', () => {
  const fields = [
    { field: 'f0', ftype: 'textfield', title: 'Title', value: 'Division 2' },
    { field: 'f2', ftype: 'textarea', title: 'Rows', value: 'One | 7\nTwo | 4' },
    { field: 'f3', ftype: 'hidden', title: 'Columns', value: 'PTS' },
  ];
  const input = {
    type: 'results-board', html: '<div id="results-board-columns"></div><div id="results-board-rows"></div>',
    fields, defaults: defaultsOf(fields), buttons: [], stepCount: 2,
  };
  const { valueSets, renders } = coveragePlan(input);
  assert.deepEqual(valueSets.sample, input.defaults);
  const cases = ['standings-complete', 'standings-missing-third', 'standings-no-names'];
  const [full, middle, none] = cases.map(key => valueSets[key]);
  assert.ok(full && middle && none);
  const rows = full.f2.split('\n');
  assert.equal(rows.length, 5);
  assert.equal(new Set(rows.map(row => row.split('|').at(-1))).size, 5);
  const withoutNames = rows.map(row => row.slice(row.indexOf('|')));
  assert.deepEqual(middle.f2.split('\n'), rows.map((row, i) => i === 2 ? withoutNames[i] : row));
  assert.deepEqual(none.f2.split('\n'), withoutNames);
  for (const key of cases) {
    assert.equal(valueSets[key].f0, input.defaults.f0);
    assert.equal(valueSets[key].f3, full.f3);
    assert.deepEqual(renders.filter(r => r.values === key && r.standings).map(r => r.ground), ['video', 'light']);
  }
  assert.ok(renders.find(r => r.name === 'empty-end').standings);
  assert.ok(!renders.find(r => r.name === 'out').standings);
  for (const other of [{ type: 'other' }, { html: '<div id="results-board-rows"></div>' }, { fields: fields.slice(0, 2) }]) {
    assert.ok(!coveragePlan({ ...input, ...other }).renders.some(r => r.standings));
  }
});

test('sponsor strips exercise three, middle only and no logos without changing rotations', () => {
  const fields = [
    { field: 'f0', ftype: 'hidden', title: 'Heading', value: 'Our partners' },
    ...[1, 2, 3].map(i => ({ field: 'f' + i, ftype: 'filelist', title: 'Partner ' + i, value: i + '.svg' })),
  ];
  const input = { type: 'bug', html: '<div class="corner-bug-row"></div>', fields, defaults: defaultsOf(fields), buttons: [], stepCount: 1 };
  const { valueSets, renders } = coveragePlan(input);
  assert.deepEqual(valueSets.sample, input.defaults);
  assert.deepEqual(valueSets['one-sponsor'], { f0: 'Our partners', f1: '', f2: '2.svg', f3: '' });
  assert.deepEqual(valueSets.empty, { f0: 'Our partners', f1: '', f2: '', f3: '' });
  assert.deepEqual(renders.filter(r => r.sponsorStrip).map(r => r.name),
    ['sample-video', 'sample-light', 'long-video', 'long-light', 'empty-video', 'empty-light', 'one-sponsor-video', 'one-sponsor-light']);
  const reordered = coveragePlan({ ...input, defaults: { f2: '2.svg', ...input.defaults } });
  assert.deepEqual(reordered.valueSets['one-sponsor'], valueSets['one-sponsor']);
  const bare = coveragePlan({ ...input, defaults: valueSets.empty, stress: { f2: '' } });
  for (const key of ['f1', 'f2', 'f3']) assert.ok(bare.valueSets.long[key]);
  assert.equal(new Set(fields.slice(1).map(f => bare.valueSets.long[f.field])).size, 3);
  assert.ok(bare.valueSets['one-sponsor'].f2);
  for (const other of [{ html: '<div class="corner-bug-stage"></div>' }, { type: 'other' }, { fields: fields.slice(0, 3) }]) {
    const plan = coveragePlan({ ...input, ...other });
    assert.equal(plan.valueSets['one-sponsor'], undefined);
    assert.ok(!plan.renders.some(r => r.sponsorStrip));
  }
});

test('ticker coverage grows the stories but keeps the category once, including a translated replacement', () => {
  const fields = [
    { field: 'f0', ftype: 'textarea', title: 'Stories', value: 'Harbour opens\nRoad work today' },
    { field: 'f1', ftype: 'textfield', title: 'Rubrik', value: 'Local' },
    { field: 'f2', ftype: 'textfield', title: 'Source', value: 'City desk' },
  ];
  const input = { type: 'ticker', fields, defaults: defaultsOf(fields), buttons: [], stepCount: 1 };
  const { valueSets, renders } = coveragePlan(input);
  assert.equal(valueSets.long.f1, 'Local');
  assert.equal(valueSets.long.f0, longer(fields[0].value));
  assert.equal(valueSets.long.f2, longer(fields[2].value));
  assert.equal(valueSets.empty.f1, '');
  assert.equal(valueSets.empty.f0, fields[0].value);
  assert.equal(renders.find(r => r.name === 'long-video').tickerLabel, 'Local');
  assert.equal(renders.find(r => r.name === 'empty-light').tickerLabel, '');
  assert.equal(renders.find(r => r.name === 'out').tickerLabel, undefined);
  const translated = coveragePlan({ ...input, stepCount: 2, stress: { f1: 'Lokala nyheter' } });
  assert.equal(translated.valueSets.long.f1, 'Lokala nyheter');
  assert.equal(translated.valueSets.sample.f1, 'Local');
  assert.equal(translated.renders.find(r => r.name === 'long-light').tickerLabel, 'Lokala nyheter');
  assert.equal(translated.renders.find(r => r.name === 'long-end').tickerLabel, 'Lokala nyheter');
  assert.equal(translated.renders.find(r => r.name === 'empty-end').tickerLabel, '');
  assert.equal(coveragePlan({ ...input, defaults: { ...input.defaults, f1: '' } }).valueSets.long.f1, '');
  assert.equal(coveragePlan({ ...input, type: 'other' }).valueSets.long.f1, longer('Local'));
  const reversed = coveragePlan({ ...input, defaults: { f1: 'Local', f0: fields[0].value } });
  assert.equal(reversed.valueSets.empty.f1, '');
  assert.equal(reversed.valueSets.empty.f0, fields[0].value);
});

test('values for the presses reach every press, step and Out, and leave the sample alone (#769)', () => {
  const fields = [
    { field: 'f0', ftype: 'textfield', title: 'Prize', value: 'Best film' },
    { field: 'f1', ftype: 'textfield', title: 'Winner', value: '' },
  ];
  const input = { type: 'other', html: '', fields, defaults: defaultsOf(fields), buttons: [{ event: 'reveal', label: 'Reveal' }], stepCount: 2 };
  const { valueSets, renders, worked } = coveragePlan({ ...input, pressed: { f1: 'Anna' } });
  assert.deepEqual([worked, valueSets.sample.f1, valueSets.pressed.f0, valueSets.pressed.f1], ['pressed', '', 'Best film', 'Anna']);
  for (const name of ['event-reveal', 'next-2', 'update', 'out', 'out-end', 'take-2']) assert.equal(renders.find((r) => r.name === name).values, 'pressed', name);
  assert.equal(renders.find((r) => r.name === 'take').values, 'sample');
  const given = coveragePlan({ ...input, pressed: { f0: 'Best song' } }).renders.find((r) => r.name === 'update');
  assert.equal(given.ops[0].value, longer('Best song'), 'an update grows the value the graphic holds');
  const plain = coveragePlan(input);
  assert.deepEqual([plain.worked, plain.valueSets.pressed, plain.renders.find((r) => r.name === 'event-reveal').values], ['sample', undefined, 'sample']);
});

test('the plan covers every value set on both grounds, every event, step, update and Out', () => {
  const buttons = [{ event: 'goalHome', label: 'Goal home' }, { event: 'final', label: 'Final' }];
  const plan = coveragePlan({
    fields: SCOREBOARD_FIELDS,
    defaults: defaultsOf(SCOREBOARD_FIELDS),
    buttons,
    stepCount: 3,
    stress: { f0: 'Helsingin Koulujen Urheiluseura', f4: 'dark: a navy crest', background: 'busy: a crowd' },
  });
  assert.deepEqual(plan.grounds, ['video', 'light', 'busy'], 'a busy background brief adds the busy plate');
  assert.deepEqual(Object.keys(plan.valueSets), ['sample', 'long', 'empty', 'long-side-1', 'long-side-2']);
  const { long, empty } = plan.valueSets;
  assert.equal(long.f0, 'Helsingin Koulujen Urheiluseura', 'the brief\'s long value wins');
  assert.ok(long.f2.length >= Math.ceil('Tigers'.length * 1.7), 'a text the brief does not name grows 1.7x');
  assert.equal(long.f4, fixtureLogo('dark'), 'a dark: picture becomes the dark test logo');
  assert.equal(empty.f0, 'Lions', 'the first text keeps its value');
  assert.equal(empty.f2, '', 'every other text is empty');
  assert.equal(empty.f4, '', 'an image is empty too');
  assert.equal(empty.f1, '', 'a number nobody has entered is empty too (#3213)');
  assert.equal(plan.valueSets['long-side-1'].f0, long.f0);
  assert.equal(plan.valueSets['long-side-1'].f2, 'Tigers', 'one side at a time');
  const names = plan.renders.map((r) => r.name);
  for (const set of Object.keys(plan.valueSets)) for (const g of plan.grounds) assert.ok(names.includes(`${set}-${g}`), `${set} on ${g}`);
  assert.deepEqual(names.slice(15), ['take', 'event-goalhome', 'event-final', 'next-2', 'next-3', 'long-end', 'empty-end', 'update', 'update-f1', 'update-f3', 'out', 'out-end', 'take-2']);
  const take = plan.renders.find((r) => r.name === 'take');
  assert.deepEqual(take.offsets, [...STRIP_MS, LATER_MS], 'the entrance strip, settled, and a frame after time has passed');
  assert.deepEqual(plan.renders.find((r) => r.name === 'event-final').ops, [{ kind: 'event', event: 'final' }]);
  assert.deepEqual(plan.renders.find((r) => r.name === 'update').ops, [{ kind: 'set', key: 'f0', value: long.f0 }]);
  assert.deepEqual(plan.renders.find((r) => r.name === 'long-video').crops, ['f0', 'f2', 'f4'], 'every text and image field is cropped once');
  assert.equal(frameFile(take, 20, 'jpg'), 'take-00020ms.jpg');
  assert.equal(frameFile(plan.renders[0], 1500, 'jpg'), 'sample-video.jpg');
  const ownState = plan.renders.slice(15).filter(settlesOwnState).map((r) => r.name);
  assert.deepEqual(ownState, ['event-goalhome', 'event-final', 'next-2', 'next-3', 'long-end', 'empty-end', 'update', 'update-f1', 'update-f3', 'take-2'], 'a strip keeps these settled states as full frames: the Take settles in the sample frame, Out in nothing');
});

test('the brief logo goes into the first image field it gave no picture of, or is said not drawn', () => {
  const fields = [{ field: 'f0', ftype: 'textfield', title: 'Title', value: 'Mass' }, { field: 'f1', ftype: 'filelist', title: 'Emblem', value: 'images/e.png' }];
  const drawn = coveragePlan({ fields, defaults: defaultsOf(fields), buttons: [], stepCount: 1, stress: { logo: 'bright: a white star' } });
  assert.equal(drawn.valueSets.long.f1, fixtureLogo('bright'));
  assert.deepEqual(drawn.notes, []);
  const text = [fields[0]];
  const none = coveragePlan({ fields: text, defaults: defaultsOf(text), buttons: [], stepCount: 1, stress: { logo: 'dark: a crest' } });
  assert.match(none.notes.join(' '), /not drawn: this package has no image field/);
});

test('a stress picture goes to an image field, never a text field, when the package splits a brief field (#1435)', () => {
  // The brief's f0 event name, f1 day and room, f2 logo; this package splits day and room in two.
  const fields = [
    { field: 'f0', ftype: 'textfield', title: 'Event name', value: 'Youth Summit' },
    { field: 'f1', ftype: 'textfield', title: 'Day', value: 'Saturday' },
    { field: 'f2', ftype: 'textfield', title: 'Room', value: 'Hall B' },
    { field: 'f3', ftype: 'filelist', title: 'Logo', value: 'images/logo.png', extension: 'png' },
  ];
  const stress = { f0: 'The Annual Regional Youth Leadership Summit', f1: 'Saturday 14 June, Main Hall', f2: 'dark: a dark green leaf emblem on white' };
  const plan = coveragePlan({ fields, defaults: defaultsOf(fields), buttons: [], stepCount: 1, stress });
  const long = plan.valueSets.long;
  assert.equal(long.f3, fixtureLogo('dark'), 'the logo description reaches the image field');
  for (const key of ['f0', 'f1', 'f2']) assert.doesNotMatch(long[key], /leaf emblem/, `no text field (${key}) gets the picture's description`);
  assert.deepEqual([long.f0, long.f1], [stress.f0, stress.f1], 'text values keep their place');
  // With no image field, the picture is left out and the output says so.
  const text = fields.slice(0, 3);
  const none = coveragePlan({ fields: text, defaults: defaultsOf(text), buttons: [], stepCount: 1, stress });
  for (const key of ['f0', 'f1', 'f2']) assert.doesNotMatch(none.valueSets.long[key], /leaf emblem/);
  assert.match(none.notes.join(' '), /no image field free.*f2/);
  // A file field for video never takes a picture.
  const clip = [...text, { field: 'f3', ftype: 'filelist', title: 'Clip', value: 'v.mp4', extension: 'mp4' }];
  assert.equal(coveragePlan({ fields: clip, defaults: defaultsOf(clip), buttons: [], stepCount: 1, stress }).valueSets.long.f3, 'v.mp4');
  // Nor the brief's logo, once a moved picture has taken the picture field.
  const both = [...fields, clip[3]].map((f, i) => (i === 4 ? { ...f, field: 'f4' } : f));
  assert.equal(coveragePlan({ fields: both, defaults: defaultsOf(both), buttons: [], stepCount: 1, stress: { ...stress, logo: 'bright: a crest' } }).valueSets.long.f4, 'v.mp4');
  // Several pictures fill the free image fields in their brief order; one already on an image field stays.
  assert.deepEqual(mapStress({ f0: 'A', f1: 'dark: x', f2: 'bright: y' }, ['f0', 'day', 'room', 'logo', 'badge'], ['logo', 'badge']).values, { f0: 'A', logo: 'dark: x', badge: 'bright: y' });
  assert.deepEqual(mapStress({ f0: 'dark: x', f1: 'bright: y' }, ['name', 'logo', 'badge'], ['logo', 'badge']).values, { logo: 'bright: y', badge: 'dark: x' });
});

test('the plan says where each stress value went, as the long frames show it (#3573)', () => {
  // A video file field never takes a picture: the picture goes past it to the crest.
  const media = [
    { field: 'name', ftype: 'textfield', title: 'Name', value: 'Sam' },
    { field: 'clip', ftype: 'filelist', title: 'Clip', value: 'v.mp4', extension: 'mp4' },
    { field: 'crest', ftype: 'filelist', title: 'Crest', value: 'c.png', extension: 'png' },
  ];
  const moved = coveragePlan({ fields: media, defaults: defaultsOf(media), buttons: [], stepCount: 1, stress: { clip: 'dark: a leaf', f0: 'Long name', f9: 'x', logo: 'bright: star', background: 'busy: crowd' } });
  assert.deepEqual(moved.placement, { clip: { to: 'crest', by: 'picture' }, f0: { to: 'name', by: 'position' }, f9: { to: null, by: 'unmapped' }, logo: { to: null, by: 'no image field' } });
  assert.equal(moved.valueSets.long.crest, fixtureLogo('dark'));
  assert.equal(moved.valueSets.long.clip, 'v.mp4');
  // A hidden field counts in `fN` positions: f0 is the hidden id, f1 the name.
  const hidden = [{ field: 'id', ftype: 'hidden', title: 'Id', value: 'x' }, ...media.slice(0, 1), media[2]];
  const counted = coveragePlan({ fields: hidden, defaults: defaultsOf(hidden), buttons: [], stepCount: 1, stress: { f0: 'A', f1: 'B', crest: 'not a picture', logo: 'a star' } });
  assert.deepEqual(counted.placement, { f0: { to: 'id', by: 'position' }, f1: { to: 'name', by: 'position' }, crest: { to: null, by: 'not a picture' }, logo: { to: null, by: 'not a picture' } });
  assert.deepEqual([counted.valueSets.long.id, counted.valueSets.long.name], ['A', 'B']);
  assert.deepEqual(coveragePlan({ fields: media, defaults: defaultsOf(media), buttons: [], stepCount: 1, stress: { logo: 'bright: star' } }).placement, { logo: { to: 'crest', by: 'logo' } });
});

test('an image field with no picture of its own shows the test picture in the long frames (#769)', () => {
  // A guest lower third's photo field starts empty, and coverage showed it empty in every frame.
  const fields = [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Sam Reyes' }, { field: 'f1', ftype: 'filelist', title: 'Photo', value: '' }];
  const plan = coveragePlan({ fields, defaults: defaultsOf(fields), buttons: [], stepCount: 1 });
  assert.equal(plan.valueSets.long.f1, fixturePhoto('f1'));
  assert.match(plan.notes.join(' '), /photo in Photo is coverage's own test picture/, 'and says whose picture that is');
  assert.equal(plan.valueSets.sample.f1, '', 'the sample is the package as authored');
  assert.equal(plan.valueSets.empty.f1, '', 'and the empty set shows the look without a picture');
  // A filelist for video stays empty, and so does a field the brief left empty on purpose.
  const media = [{ ...fields[1], extension: 'mp4' }, { field: 'f2', ftype: 'filelist', title: 'Logo', value: '', extension: 'png' }];
  const other = coveragePlan({ fields: media, defaults: defaultsOf(media), buttons: [], stepCount: 1, stress: { f2: '' } });
  assert.equal(other.valueSets.long.f1, '');
  assert.equal(other.valueSets.long.f2, '');
  // A long extension list is read in linear time: a regex over the whole list backtracked
  // exponentially on one ending in a non-picture extension (a code-scanning alert on #3204).
  const many = [{ ...fields[1], extension: `png${'\tgif'.repeat(40)}\tmp4` }, { field: 'f2', ftype: 'filelist', title: 'Logo', value: '', extension: `png${'\tgif'.repeat(40)}, .JPG` }];
  const long = coveragePlan({ fields: many, defaults: defaultsOf(many), buttons: [], stepCount: 1 });
  assert.equal(long.valueSets.long.f1, '', 'a list holding mp4 is not a picture field');
  assert.equal(long.valueSets.long.f2, fixturePhoto('f2'), 'a list of picture extensions is');
});

test('a list is shot at its most items too, a decimal leader first (#1251)', () => {
  // A poll authored with three options; its brief allows five, and five with a decimal leader
  // cut the delivered vote's LEADING chip while every frame of three looked clean.
  const fields = [
    { field: 'f0', ftype: 'textfield', title: 'Question', value: 'How do you watch?' },
    { field: 'f1', ftype: 'textarea', title: 'Options', value: 'Live on TV | 41\nStreaming | 35\nOn demand | 24' },
  ];
  const plan = coveragePlan({ fields, defaults: defaultsOf(fields), buttons: [], stepCount: 1 });
  assert.deepEqual(Object.keys(plan.valueSets), ['sample', 'long', 'empty', 'most']);
  const options = plan.valueSets.most.f1.split('\n');
  assert.equal(options.length, MOST_ITEMS);
  assert.deepEqual(options, ['Live on TV | 33.33', 'Streaming | 25.5', 'On demand | 20.17', 'Live on TV | 12', 'Streaming | 9']);
  assert.equal(plan.valueSets.most.f0, 'How do you watch?', 'only the list changes');
  assert.deepEqual(plan.renders.find((r) => r.name === 'most-video').crops, ['f1']);
  assert.ok(plan.renders.some((r) => r.name === 'most-light'));
  // A percent sign stays; a standings row keeps its own cells; one line is no list; a full list
  // needs no frame of its own.
  assert.equal(fullest('Yes | 52%\nNo | 48%').split('\n')[0], 'Yes | 33.33%');
  assert.equal(fullest('Lions | 3 | 1\nTigers | 2 | 2').split('\n')[2], 'Lions | 3 | 1');
  assert.equal(fullest('One line only'), null);
  assert.equal(fullest('a\nb\nc\nd\ne'), null);
  const single = [{ field: 'f0', ftype: 'textarea', title: 'Body', value: 'A paragraph of body text' }];
  assert.ok(!('most' in coveragePlan({ fields: single, defaults: defaultsOf(single), buttons: [], stepCount: 1 }).valueSets));
});

test('an update is shot for each list and number the operator fills, not only the first text (#3582)', () => {
  // A poll's live values are its options' numbers, and a scoreboard's are its scores: coverage
  // updated only the first text, so the values that change on air were never shot changing.
  const poll = [
    { field: 'f0', ftype: 'textfield', title: 'Question', value: 'How do you watch?' },
    { field: 'f1', ftype: 'textarea', title: 'Options', value: 'Live on TV | 41\nStreaming | 35\nOn demand | 24' },
    { field: 'f2', ftype: 'number', title: 'Votes', value: '1840' },
    { field: 'f3', ftype: 'textarea', title: 'Note', value: 'One paragraph only' },
  ];
  const plan = coveragePlan({ fields: poll, defaults: defaultsOf(poll), buttons: [], stepCount: 1 });
  const updates = plan.renders.filter((r) => r.name.startsWith('update'));
  assert.deepEqual(updates.map((r) => r.name), ['update', 'update-f1', 'update-f2'], 'a one-line text box is no list');
  const by = (name) => updates.find((r) => r.name === name);
  assert.deepEqual(by('update').ops, [{ kind: 'set', key: 'f0', value: plan.valueSets.long.f0 }], 'the first text as before');
  assert.deepEqual(by('update-f1').ops, [{ kind: 'set', key: 'f1', value: 'Live on TV | 24\nStreaming | 41\nOn demand | 35' }], 'the numbers move a line, so every bar moves and the lead changes');
  assert.deepEqual(by('update-f2').ops, [{ kind: 'set', key: 'f2', value: '1841' }]);
  for (const r of updates) {
    assert.equal(r.values, 'sample');
    assert.deepEqual(r.offsets, [...STRIP_MS], 'each update is the same strip as the first');
    assert.ok(settlesOwnState(r), 'and keeps its settled state as a full frame');
  }
  assert.match(by('update-f1').state, /Options/);
  // A list without numbers (a ticker) goes to its long lines; an empty number gets its first value.
  const ticker = [{ field: 'f0', ftype: 'textarea', title: 'Items', value: 'Roads closed\nTrains late' }, { field: 'f1', ftype: 'number', title: 'Score', value: '' }];
  const t = coveragePlan({ fields: ticker, defaults: defaultsOf(ticker), buttons: [], stepCount: 1 });
  assert.deepEqual(t.renders.find((r) => r.name === 'update').ops, [{ kind: 'set', key: 'f0', value: t.valueSets.long.f0 }], 'the first text box is today\'s update');
  assert.deepEqual(t.renders.find((r) => r.name === 'update-f1').ops, [{ kind: 'set', key: 'f1', value: '1' }]);
  // A poll result whose options are its first field: the first text update grows the labels, and
  // the options still get their numbers moved, or no frame shows the bars change.
  const result = [{ field: 'f0', ftype: 'textarea', title: 'Options', value: 'Streaming | 78\nBroadcast | 54' }, { field: 'f1', ftype: 'textfield', title: 'Question', value: 'How?' }];
  const r = coveragePlan({ fields: result, defaults: defaultsOf(result), buttons: [], stepCount: 1 });
  assert.deepEqual(r.renders.filter((x) => x.name.startsWith('update')).map((x) => x.name), ['update', 'update-f0']);
  assert.deepEqual(r.renders.find((x) => x.name === 'update-f0').ops, [{ kind: 'set', key: 'f0', value: 'Streaming | 54\nBroadcast | 78' }]);
  assert.equal(t.renders.filter((x) => x.name.startsWith('update')).length, 2, 'a first list with no numbers is not updated twice to the same long lines');
  // The budget: at most MAX_UPDATES update strips, the rest named in the notes.
  const many = [{ field: 'f0', ftype: 'textfield', title: 'Title', value: 'Judges' }, ...[1, 2, 3, 4, 5].map((i) => ({ field: `f${i}`, ftype: 'number', title: `Judge ${i}`, value: String(i) }))];
  const m = coveragePlan({ fields: many, defaults: defaultsOf(many), buttons: [], stepCount: 1 });
  assert.deepEqual(m.renders.filter((r) => r.name.startsWith('update')).map((r) => r.name), ['update', 'update-f1', 'update-f2', 'update-f3'].slice(0, MAX_UPDATES));
  assert.match(m.notes.join(' '), /no update shot of Judge 4, Judge 5/);
  // A vote that shows its bars only after Next is updated there, where the bars are on air.
  const stepped = coveragePlan({ fields: poll, defaults: defaultsOf(poll), buttons: [], stepCount: 2 });
  assert.deepEqual(stepped.renders.find((r) => r.name === 'update-f1').ops, [{ kind: 'next' }, { kind: 'set', key: 'f1', value: 'Live on TV | 24\nStreaming | 41\nOn demand | 35' }]);
  assert.deepEqual(stepped.renders.find((r) => r.name === 'update').ops, [{ kind: 'set', key: 'f0', value: stepped.valueSets.long.f0 }], 'the first text is updated from the Take, as before');
});

test('a reveal graphic is shot at the end of its path: long and empty values, Out from there and a second Take (#3213)', () => {
  const plan = coveragePlan({ fields: SCOREBOARD_FIELDS, defaults: defaultsOf(SCOREBOARD_FIELDS), buttons: [], stepCount: 4 });
  const by = (name) => plan.renders.find((r) => r.name === name);
  const path = [{ kind: 'next' }, { kind: 'next' }, { kind: 'next' }];
  assert.deepEqual(by('long-end').ops, path, 'the long values after the last reveal');
  assert.equal(by('long-end').values, 'long');
  assert.deepEqual(by('long-end').offsets, [SETTLED_MS]);
  assert.deepEqual(by('empty-end').ops, path, 'the empty values, numbers included, after the last reveal');
  assert.equal(plan.valueSets[by('empty-end').values].f3, '');
  assert.deepEqual(by('out-end').ops, [...path, { kind: 'out' }], 'Out from the last state the operator reaches');
  assert.deepEqual(by('take-2').ops, [...path, { kind: 'out' }, { kind: 'take' }], 'a second Take after that Out');
  assert.deepEqual(by('take-2').offsets, [...STRIP_MS]);
  assert.equal(SETTLED_MS, STRIP_MS[STRIP_MS.length - 1]);
});

test('a graphic with no events, no steps and no busy brief still gets both grounds and every lifecycle strip', () => {
  const fields = [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Anna' }];
  const plan = coveragePlan({ fields, defaults: defaultsOf(fields), buttons: [], stepCount: 1 });
  assert.deepEqual(plan.grounds, ['video', 'light']);
  assert.deepEqual(plan.renders.map((r) => r.name), ['sample-video', 'sample-light', 'long-video', 'long-light', 'empty-video', 'empty-light', 'take', 'update', 'out', 'take-2']);
  assert.deepEqual(coveragePlan({ fields, defaults: defaultsOf(fields), buttons: [], stepCount: -1 }).renders.filter((r) => r.name.startsWith('next-')).length, 2, 'dynamic steps walk two Nexts');
});

test('record names its zip beside the record file', () => {
  assert.equal(zipPathFor('/out/record.json'), '/out/record.zip');
  assert.equal(zipPathFor('C:\\out\\Interim.JSON'), 'C:\\out\\Interim.zip');
});

test('coverage and record refuse without --out, before any browser starts', async () => {
  for (const verb of ['coverage', 'record']) {
    const r = await exec(process.execPath, [cli, verb, '.', '--json'], { env: { ...process.env, NOACG_URL: 'http://127.0.0.1:1' } }).then(() => ({ code: 0 }), (e) => ({ code: e.code, stdout: e.stdout }));
    assert.equal(r.code, 2, `${verb} without --out is a usage error`);
    assert.match(JSON.parse(r.stdout).error, /--out/);
  }
});

const DIGEST = `sha256:${'a'.repeat(64)}`;
const NEWER = `sha256:${'b'.repeat(64)}`;
const COVERAGE = { digest: DIGEST, frames: ['off.png', 'take-sample-video-600ms.png', 'event-goal-1500ms.png'].map((file) => ({ file })) };
const reviewed = (verdicts, digest = DIGEST) => ({ ...reviewFor(digest, COVERAGE.frames), frames: COVERAGE.frames.map((f, i) => ({ file: f.file, verdict: verdicts[i] ?? '' })) });

test('a completed review cannot override a missing, wrong, repeated or uncleared ticker label', () => {
  assert.equal(tickerLabelProblem('City desk', ['CITY\nDESK']), null);
  assert.equal(tickerLabelProblem('Go Go', ['Go Go']), null);
  assert.equal(tickerLabelProblem('', []), null);
  const review = reviewed(['ok', 'ok', 'ok']);
  for (const [expected, slots] of [['City', []], ['City', ['Town']], ['City', ['City City']], ['City', ['City', 'City']], ['', ['']], ['', ['City']]]) {
    const problem = tickerLabelProblem(expected, slots);
    assert.ok(problem);
    const coverage = { ...COVERAGE, tickerLabelProblems: [problem] };
    assert.deepEqual(reviewProblems({ review, coverage }), [problem]);
  }
});

test('coverage\'s review lists every frame with an empty verdict, and only ok or fixed closes one', () => {
  const fresh = reviewFor(DIGEST, COVERAGE.frames);
  assert.equal(fresh.format, REVIEW_FORMAT);
  assert.equal(fresh.digest, DIGEST);
  assert.deepEqual(fresh.frames, COVERAGE.frames.map((f) => ({ file: f.file, verdict: '' })));
  assert.match(fresh.how, /ok.*fixed: <what>/);
  assert.equal(verdictState('ok'), 'ok');
  assert.equal(verdictState(' OK. '), 'ok');
  assert.equal(verdictState('fixed: the title no longer clips'), 'fixed');
  for (const open of ['', '   ', 'fixed:', 'fixed later', 'title clips', 'okay but tight', null, undefined, 3]) assert.equal(verdictState(open), 'open', JSON.stringify(open));
});

// Coverage run again after a fix: a frame drawn byte for byte as the one the last review closed
// keeps its verdict, so the look after a fix is the frames that changed.
test('a frame the last review closed and that looks the same keeps its verdict, marked carried', () => {
  const [a, b, c] = COVERAGE.frames.map((f) => f.file);
  const [ha, hb] = ['a', 'b'].map((x) => x.repeat(64));
  const fix = 'fixed: the score no longer overlaps the crest';
  const last = { ...reviewed([]), frames: [{ file: a, verdict: 'ok', sha256: ha }, { file: b, verdict: ` ${fix} `, sha256: hb, sameSince: 2 }, { file: c, verdict: 'the title clips', sha256: 'not a hash' }] };
  assert.deepEqual(earlierFrames(last), [{ file: a, sha256: ha, verdict: 'ok', sameSince: 0, seenAs: [{ file: a, ago: 1 }] }, { file: b, sha256: hb, verdict: fix, sameSince: 2, seenAs: [{ file: b, ago: 1 }] }, { file: c, sha256: null, verdict: '', sameSince: 0, seenAs: [{ file: c, ago: 1 }] }], 'an open verdict closes nothing, and only a real hash is a picture');
  assert.deepEqual(earlierFrames({ format: 'other', frames: [] }), []);
  assert.deepEqual(earlierFrames(null), []);
  // b is drawn as before and was closed then: carried, with the verdict that closed it, so a fix
  // stays a fix. c is drawn as before but was left open: empty, still said to be the same picture.
  const next = reviewFor(DIGEST, COVERAGE.frames.map((f) => (f.file === a ? { ...f, sha256: ha } : f)), new Map([[b, { verdict: fix, sameSince: 3 }], [c, { verdict: '', sameSince: 1 }]]));
  assert.deepEqual(next.frames, [{ file: a, sha256: ha, verdict: '' }, { file: b, verdict: fix, carried: true, sameSince: 3 }, { file: c, verdict: '', sameSince: 1 }], 'each frame keeps the hash it was drawn with, for the next run');
  assert.match(next.how, /carried/);
  const handed = { ...next, frames: next.frames.map((f) => (f.carried ? f : { ...f, verdict: 'ok' })) };
  assert.deepEqual(reviewProblems({ review: handed, coverage: COVERAGE, digest: DIGEST }), [], 'a carried verdict closes its frame');
  assert.equal(reviewSummary(handed).fixed, 1, 'a carried fix is still counted as a fix');
  assert.deepEqual(reviewSummary(handed).verdicts.map((v) => [v.carried ?? false, v.sameSince ?? 0]), [[false, 0], [true, 3], [false, 1]], 'the record says which verdicts were carried and how long each picture had been the same');
});

// One picture drawn for several states (a press that leaves the frame as it was) cost a look for
// each of them, and agents stopped before the end (#4053).
test('a picture drawn twice byte for byte is listed once, with every state it stands for', () => {
  const [ha, hb] = ['a', 'b'].map((x) => x.repeat(64));
  const drawn = (hashes) => Object.entries(hashes).map(([file, sha256]) => ({ file, sha256, shows: `state of ${file}` }));
  const frames = drawn({ 'sample.jpg': ha, 'goal.jpg': hb, 'pause.jpg': ha });
  assert.deepEqual([...copies(frames)], [['pause.jpg', 'sample.jpg']]);
  assert.deepEqual([...copies([{ file: 'x' }, { file: 'y' }])], [], 'a frame with no hash is never a copy');
  const review = reviewFor(DIGEST, frames);
  assert.deepEqual(review.frames, [
    { file: 'sample.jpg', sha256: ha, standsFor: [{ file: 'sample.jpg', shows: 'state of sample.jpg' }, { file: 'pause.jpg', shows: 'state of pause.jpg' }], verdict: '' },
    { file: 'goal.jpg', sha256: hb, verdict: '' },
  ]);
  const coverage = { digest: DIGEST, frames: [{ file: 'sample.jpg' }, { file: 'goal.jpg' }, { file: 'pause.jpg', sameAs: 'sample.jpg' }] };
  const closed = (r) => ({ ...r, frames: r.frames.map((f) => ({ ...f, verdict: 'ok' })) });
  assert.deepEqual(reviewProblems({ review: closed(review), coverage, digest: DIGEST }), [], 'one verdict closes both states');
  assert.match(reviewProblems({ review, coverage }).join(), /2 frame\(s\) left open: sample\.jpg, goal\.jpg/);
  // Only coverage says what is a copy: a frame the review drops by itself is still missing, and so
  // is a copy of a frame that is no listed one.
  assert.match(reviewProblems({ review: closed(review), coverage: { ...coverage, frames: coverage.frames.map(({ file }) => ({ file })) } }).join(), /no verdict for 1 frame\(s\): pause\.jpg/);
  assert.match(reviewProblems({ review: closed(review), coverage: { ...coverage, frames: [...coverage.frames, { file: 'late.jpg', sameAs: 'gone.jpg' }, { file: 'loop.jpg', sameAs: 'loop.jpg' }] } }).join(), /no verdict for 2 frame\(s\): late\.jpg, loop\.jpg/);
  assert.deepEqual(reviewSummary(closed(review)).verdicts[0], { file: 'sample.jpg', verdict: 'ok', standsFor: ['sample.jpg', 'pause.jpg'] });

  // The next coverage. Every state drawn as it was closed: carried, also under another name.
  const same = (hashes, last) => new Map(earlierFrames(last).filter((e) => hashes[e.file] === e.sha256).map((e) => [e.file, { verdict: e.verdict, sameSince: e.sameSince + 1, seenAs: e.seenAs }]));
  const apart = { 'sample.jpg': 'c'.repeat(64), 'goal.jpg': hb, 'pause.jpg': ha };
  const next = reviewFor(DIGEST, drawn(apart), same(apart, closed(review))).frames;
  assert.deepEqual(next.map((f) => [f.file, f.verdict, f.seenAs]), [['sample.jpg', '', undefined], ['goal.jpg', 'ok', undefined], ['pause.jpg', 'ok', [{ file: 'sample.jpg', ago: 1 }]]]);
  // A goal that stopped drawing now looks like the sample. Nobody judged that, so it is open.
  const dead = { 'sample.jpg': ha, 'goal.jpg': ha, 'pause.jpg': ha };
  const [only, ...rest] = reviewFor(DIGEST, drawn(dead), same(dead, closed(review))).frames;
  assert.equal(rest.length, 0);
  assert.equal(only.verdict, '', 'a state that only now looks like this has no verdict to keep');
  assert.equal(only.carried, undefined);
});

test('a stand-in picture that covers a text or pushes it out of the frame is a problem (#4054)', () => {
  const read = (text, more = {}) => ({ text, outside: 0, covered: {}, hidden: 0, slots: [], x: 10, y: 10, opacity: 1, ...more });
  const title = 'Best Nordic Short';
  const values = [title, 'Salt Road | Ida\nLow Tide | Emil'];
  const judge = (reads, ...without) => pictureTextProblems(reads, without, values);
  const covered = read(title, { covered: { f4: 0.62, f5: 0.2 }, hidden: 0.62 });
  assert.deepEqual(judge([covered], [read(title)]), [{ text: title, key: 'f4', share: 0.62 }]);
  assert.deepEqual(judge([read(title, { covered: { f4: LOST_SHARE / 2 } })], [read(title)]), [], 'a graze is not a loss');
  // What the slot shows until its picture comes is replaced on purpose; the operator's words are not.
  const inSlot = (text) => read(text, { covered: { f4: 1 }, hidden: 1, slots: ['f4'] });
  assert.deepEqual(judge([inSlot('PHOTO'), inSlot('SR')], [read('PHOTO'), read('SR')]), []);
  assert.deepEqual(judge([inSlot('SALT ROAD')], [read('SALT ROAD')]).map((p) => p.text), ['SALT ROAD'], 'a caption the picture lies over');
  // A photo that fills the box of the whole layout: the operator's title lies above it, the label under it.
  assert.deepEqual(judge([inSlot('LIVE'), read(title, { slots: ['f4'] })], [read('LIVE'), read(title)]).map((p) => p.text), ['LIVE']);
  assert.deepEqual(judge([read('2', { covered: { f4: 1 } })], [read('2')]).length, 1, 'a score is short and still a loss');
  // A card laid over the title hides it with or without a photo in it.
  assert.deepEqual(judge([covered], [read(title, { hidden: 1 })]), []);
  assert.equal(judge([covered], [read(title)], [read(title, { hidden: 1 })]).length, 1, 'but not if it was readable at some moment without');
  const out = read(title, { outside: 0.5 });
  assert.deepEqual(judge([out], [read(title)]), [{ text: title, share: 0.5 }]);
  assert.deepEqual(judge([out], [out]), [], 'a text that is outside without a picture too is not the picture\'s doing');
  assert.deepEqual(judge([read(title), out], [read(title), out]), [], 'the same words twice are told apart');
  const names = (before, after) => settledTexts(before, after).map((t) => t.text);
  assert.deepEqual(names([read('News'), read(title)], [read('News', { x: 4 }), read(title)]), [title], 'a crawl passes behind a logo by design');
  assert.deepEqual(names([read('LIVE'), read(title)], [read(title)]), [title], 'a text that blinks off does not take the others with it');
  assert.deepEqual(names([read(title)], [read(title, { opacity: 0.6 })]), [], 'a line on its way out is not settled');
});

test('record --review accepts a complete review of the current digest and refuses a missing, open, stale or foreign one', () => {
  const complete = reviewed(['ok', 'fixed: the score no longer overlaps the crest', 'ok']);
  assert.deepEqual(reviewProblems({ review: complete, coverage: COVERAGE, digest: DIGEST }), []);
  assert.deepEqual(reviewSummary(complete), { digest: DIGEST, frames: 3, ok: 2, fixed: 1, verdicts: complete.frames.map((f) => ({ file: f.file, verdict: f.verdict })) });

  const missing = { ...complete, frames: complete.frames.slice(0, 2) };
  assert.match(reviewProblems({ review: missing, coverage: COVERAGE, digest: DIGEST }).join('\n'), /no verdict for 1 frame\(s\): event-goal-1500ms\.png/);

  const open = reviewed(['ok', '', 'the title clips']);
  assert.match(reviewProblems({ review: open, coverage: COVERAGE, digest: DIGEST }).join('\n'), /2 frame\(s\) left open: take-sample-video-600ms\.png, event-goal-1500ms\.png/);

  // The graphic changed after its coverage: the verdicts are of frames that no longer stand.
  assert.match(reviewProblems({ review: complete, coverage: COVERAGE, digest: NEWER }).join('\n'), /stale: the review is of aaaaaaaaaaaa, the graphic is now bbbbbbbbbbbb/);
  // A review carried over from an earlier coverage does not pass for the new one.
  assert.match(reviewProblems({ review: reviewed(['ok', 'ok', 'ok'], NEWER), coverage: COVERAGE, digest: NEWER }).join('\n'), /not of the coverage beside it/);
  const foreign = { ...complete, frames: [...complete.frames, { file: 'invented.png', verdict: 'ok' }] };
  assert.match(reviewProblems({ review: foreign, coverage: COVERAGE, digest: DIGEST }).join('\n'), /1 verdict\(s\) for frames the coverage did not make: invented\.png/);
  assert.match(reviewProblems({ review: { format: 'x' }, coverage: COVERAGE }).join('\n'), /not a noacg-review-v1 file/);
  assert.match(reviewProblems({ review: complete, coverage: null }).join('\n'), /no coverage\.json beside the review/);
  // A coverage that could not shoot a render left frames nobody can look at.
  assert.match(reviewProblems({ review: complete, coverage: { ...COVERAGE, failures: ['event-goal: the page crashed'] }, digest: DIGEST }).join('\n'), /could not shoot 1 render\(s\) \(event-goal\)/);
  // A coverage stripped of its frames leaves nothing to look at, so it is no review.
  assert.match(reviewProblems({ review: { ...complete, frames: [] }, coverage: { ...COVERAGE, frames: [] }, digest: DIGEST }).join('\n'), /holds no frame/);
});

test('record --review refuses an incomplete review before any browser starts, and writes nothing', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'noacg-review-'));
  try {
    writeFileSync(path.join(dir, 'coverage.json'), JSON.stringify(COVERAGE));
    writeFileSync(path.join(dir, 'review.json'), JSON.stringify(reviewed(['ok', '', 'ok'])));
    const out = path.join(dir, 'outputs', 'record.json');
    const run = (review) => exec(process.execPath, [cli, 'record', dir, '--out', out, '--review', review, '--json'], { env: { ...process.env, NOACG_URL: 'http://127.0.0.1:1' } }).then((r) => ({ code: 0, stdout: r.stdout }), (e) => ({ code: e.code, stdout: e.stdout }));
    const open = await run(path.join(dir, 'review.json'));
    assert.equal(open.code, 1, 'an open verdict is a finding');
    assert.equal(JSON.parse(open.stdout).reason, 'review');
    assert.match(JSON.parse(open.stdout).problems.join('\n'), /1 frame\(s\) left open: take-sample-video-600ms\.png/);
    assert.equal(existsSync(out), false, 'nothing recorded');
    const sponsor = 'empty-video: Hide the entire sponsor strip when no logos are supplied.';
    writeFileSync(path.join(dir, 'coverage.json'), JSON.stringify({ ...COVERAGE, sponsorStripProblems: [sponsor] }));
    writeFileSync(path.join(dir, 'review.json'), JSON.stringify(reviewed(['ok', 'ok', 'ok'])));
    const blocked = await run(path.join(dir, 'review.json'));
    assert.equal(blocked.code, 1);
    assert.deepEqual(JSON.parse(blocked.stdout).problems, [sponsor]);
    assert.equal(existsSync(out), false);
    const standings = 'standings-missing-third-video: keep the original position of each team.';
    writeFileSync(path.join(dir, 'coverage.json'), JSON.stringify({ ...COVERAGE, standingsProblems: [standings] }));
    const wrongRank = await run(path.join(dir, 'review.json'));
    assert.equal(wrongRank.code, 1);
    assert.deepEqual(JSON.parse(wrongRank.stdout).problems, [standings]);
    assert.equal(existsSync(out), false);
    const none = await run(path.join(dir, 'nothing.json'));
    assert.equal(none.code, 2, 'a review that is not there is a usage error');
    assert.match(JSON.parse(none.stdout).error, /--review: no file/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
