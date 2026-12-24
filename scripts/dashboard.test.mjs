// guards: src/control/dashboard.ts, src/model/dashboardView.ts
//
// WHAT AN OPERATOR DASHBOARD DRAWS (docs/work-specs/operator-dashboards/spec.md): one key per cue or
// folder with the press it takes now, the choice over several cues' live candidates, and what can be
// put on a dashboard. The presses are the page's own paths, proved in e2e/dashboard-operator-walk.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { tileKey, choiceTile, matchRecords, addOptions, pickedDashboard, tileId, CHOICE_MIXED, CHOICE_NOT_SET } = await import('../src/control/dashboard.ts');
const { readDashboardLook } = await import('../src/model/dashboardView.ts');

const cues = [
  { id: 'name', sourceId: 'g', label: 'Host', values: {} },
  { id: 'light', sourceId: '', label: 'Lights', values: {}, source: 'osc' },
];
const folders = [{ id: 'f', name: 'Results', mode: 'together' }, { id: 'steps', name: 'Straps', mode: 'manual' }];
const input = (over = {}) => ({
  cues, folders, isGraphic: (c) => !c.source, cueOnAir: () => false, folderOnAir: () => false, folderOwesOut: () => false, playRefusal: () => null, folderRefusal: () => null, ...over,
});
const sends = (c) => c.source === 'osc';
const face = (k) => `${k.word}|${k.action}|${k.note}`;
const key = (pin, over, row) => face(tileKey(pin, input(over), { sends, row }));

test('a key is Take while its cue is off and Out while it is on', () => {
  assert.equal(key({ kind: 'cue', id: 'name' }), 'Take|take|null');
  assert.equal(key({ kind: 'cue', id: 'name' }, { cueOnAir: () => true }), 'Out|out|null');
  assert.equal(key({ kind: 'folder', id: 'f' }), 'Take|take|null');
  assert.equal(key({ kind: 'folder', id: 'f' }, { folderOnAir: () => true }), 'Out|out|null');
  assert.equal(key({ kind: 'folder', id: 'steps' }), 'Out|null|null', 'a One-by-one folder has no Take of its own');
});

test('a cue that is only sent never offers Out, and a refused one offers nothing and says why', () => {
  assert.equal(key({ kind: 'cue', id: 'light' }), 'Send|take|null');
  assert.equal(key({ kind: 'cue', id: 'light' }, { playRefusal: () => 'No device.' }), 'Send|null|No device.');
  assert.equal(key({ kind: 'cue', id: 'name' }, { playRefusal: () => 'Not published.' }), 'Take|null|Not published.');
});

test('a gone target is greyed and never stands for another', () => {
  assert.equal(key({ kind: 'cue', id: 'deleted' }), '|null|This cue was deleted');
  assert.equal(key({ kind: 'folder', id: 'deleted' }), '|null|This folder was removed');
});

test('while a press is out, or got no answer, the key takes none', () => {
  assert.equal(key({ kind: 'cue', id: 'name' }, {}, { state: 'sending', action: null, note: null }), 'Sending|null|null');
  assert.equal(key({ kind: 'cue', id: 'name' }, {}, { state: 'unconfirmed', action: null, note: 'No answer.' }), 'Not confirmed|null|No answer.');
  assert.equal(key({ kind: 'cue', id: 'name' }, {}, { state: 'refused', action: 'take', note: 'Failed.' }), 'Take|take|Failed.');
});

const recipe = (graphic, from = 'districts') => ({ v: 1, id: `r-${graphic}`, sourceId: 's', schemaRevision: 1, graphic, from, key: ['district'], fields: {} });
const row = (id, staged, aired = null, from) => ({ cue: { id, sourceId: id, label: id, values: {} }, gate: { status: 'ok', recipe: recipe(id, from), selection: { v: 1, recipe: `r-${id}`, key: [staged] } }, aired: aired === null ? null : [aired] });
const list = () => ({ entities: [{ key: ['01'], label: 'North' }, { key: ['02'], label: 'South' }, { key: ['03'], label: 'South' }] });

test('a choice stages for every cue it names, and only a cue on air with another record waits for Update all', () => {
  const tile = choiceTile(3, [row('map', '02', '01'), row('bars', '02', '02'), row('strap', '02')], list);
  assert.deepEqual(tile.waiting.map((c) => c.id), ['map']);
  assert.deepEqual(tile.records.map((r) => [r.label, r.staged, r.aired]), [['North', false, true], ['South · 02', true, true], ['South · 03', false, false]]);
  assert.ok(choiceTile(2, [row('map', '01'), row('bars', '02')], list).records.every((r) => !r.staged), 'cues that differ have no common pick');
});

test('a choice over cues that share no list offers nothing and says why', () => {
  assert.equal(choiceTile(2, [row('map', '01'), row('bars', '01', null, 'parties')], list).problem, CHOICE_MIXED);
  assert.equal(choiceTile(1, [{ ...row('map', '01'), gate: { status: 'none' } }], list).problem, CHOICE_NOT_SET);
  assert.equal(choiceTile(1, [{ ...row('map', '01'), gate: { status: 'invalid', reason: 'Broken.' } }], list).problem, 'Broken.');
  assert.equal(choiceTile(2, [], list).problem, 'Its cues were deleted.');
  assert.equal(choiceTile(2, [row('map', '01')], list).missing, 1);
});

test('find ignores accents and word order', () => {
  const records = [{ id: '1', key: ['01', 7], label: 'Päivi Åkerlund' }, { id: '2', key: ['02', 8], label: 'Leo Virta' }];
  assert.deepEqual(matchRecords(records, 'aker paiv').map((r) => r.id), ['1']);
  assert.deepEqual(matchRecords(records, '02').map((r) => r.id), ['2']);
  assert.equal(matchRecords(records, ' ').length, 2);
});

test('everything of the production can be added, and cues of one list as one choice', () => {
  const options = addOptions({ cues: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], folders, live: [{ id: 'g', name: 'Score' }], listOf: () => ({ id: 'l', name: 'Districts' }) });
  assert.deepEqual(options.map((o) => tileId(o.tile)), ['cue:a', 'cue:b', 'folder:f', 'folder:steps', 'live:g', 'choice:a,b']);
});

test('the look is this device’s: a missing dashboard falls back to the first, a damaged look to the rundown', () => {
  assert.equal(pickedDashboard([{ id: 'a' }, { id: 'b' }], 'gone').id, 'a');
  assert.equal(pickedDashboard([{ id: 'a' }, { id: 'b' }], 'b').id, 'b');
  assert.equal(pickedDashboard([], 'b'), null);
  assert.deepEqual(readDashboardLook('{"view":"dashboard","rundown":false,"dashboard":"b"}'), { view: 'dashboard', rundown: false, dashboard: 'b' });
  for (const raw of [null, 'x', '{"view":"grid"}']) assert.deepEqual(readDashboardLook(raw), { view: 'rundown', rundown: true, dashboard: null });
});
