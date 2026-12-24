// guards: src/model/deliveredData.ts, src/model/productionState.ts
// The shared data a delivery hands over (docs/AGENT_SAVE.md §13): refused by name before anything is
// written, or on the new production's record exactly as the studio keeps it. Pure, with a fake store.
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { deliveredDataProblem, readDeliveredData } = await import('../src/model/deliveredData.ts');
const { addedToProduction, deliveredProduction } = await import('../src/model/productionDelivery.ts');
const { resolveBindings } = await import('../src/model/productionData.ts');

const graphics = [
  { name: 'Scorebug', fields: ['f0', 'f1'], ownReader: false },
  { name: 'Result', fields: ['f0'], ownReader: false },
  { name: 'Table', fields: ['f0'], ownReader: true },
];
const data = { match: { home: { name: 'KuPS', score: 0 } }, lines: ['One', 'Two'] };
const problem = (bindings, d = data) => deliveredDataProblem({ data: d, bindings }, graphics);

test('a binding that would find nothing is refused by name', () => {
  assert.equal(problem({ Scorebug: { f1: 'match.home.score', f0: 'match.home.name' }, Result: { f0: 'lines' } }), null);
  assert.match(problem({ Clock: { f0: 'match' } }), /"Clock", which is not one of: "Scorebug", "Result", "Table"/);
  assert.match(problem({ Scorebug: { f9: 'match.home.score' } }), /no field "f9"\. Its fields: f0, f1\./);
  for (const path of ['match.away.score', 'match.home', '', 'match..home']) assert.match(problem({ Scorebug: { f1: path } }), /has no value there/, path);
  assert.match(problem({ Scorebug: { f1: 'match.home.score' } }, {}), /has no value there/);
  assert.match(problem({ Table: { f0: 'match.home.name' } }), /reads a Sheet in its own code/);
});

test('the two fields are read by shape, and what holds nothing is left out', () => {
  assert.deepEqual(readDeliveredData({ data: {}, bindings: { Scorebug: {} } }), {}, 'so the request hashes as one without them');
  assert.deepEqual(readDeliveredData({ data, bindings: { Scorebug: { f1: ' match.home.score ' } } }), { data, bindings: { Scorebug: { f1: 'match.home.score' } } });
  for (const bad of [{ data: [] }, { data: 'x' }, { bindings: [] }, { bindings: { a: 'x' } }, { bindings: { a: { f0: 1 } } }, { data: { x: 'y'.repeat(100_001) } }]) {
    assert.equal(typeof readDeliveredData(bad), 'string', JSON.stringify(bad).slice(0, 40));
  }
  let deep = {};
  for (let i = 0; i < 30; i += 1) deep = { deep };
  assert.match(readDeliveredData({ data: deep }), /nested deeper/);
});

const delivering = [{ id: 'lib-0', name: 'Scorebug', template: { name: 'Scorebug', type: 'scoreboard', fields: [{ field: 'f1', value: '9' }] } }];
const request = { name: 'Match', data, bindings: { Scorebug: { f1: 'match.home.score' } } };

test('a new production starts from the data, and its fields follow it; an existing one refuses it', () => {
  let n = 0;
  const show = deliveredProduction({ id: 'p', at: '2026-12-01T10:00:00.000Z', request, graphics: delivering, mintId: () => `id-${++n}` });
  assert.deepEqual([show.data, show.bindings], [data, request.bindings]);
  assert.deepEqual(resolveBindings(show.data, show.bindings), { Scorebug: { f1: '0' } });
  const bare = deliveredProduction({ id: 'p', at: '2026-12-01T10:00:00.000Z', request: { name: 'Match' }, graphics: delivering, mintId: () => 'x' });
  assert.ok(!('data' in bare) && !('bindings' in bare));
  const added = addedToProduction({ show: {}, at: '2026-12-01T10:00:00.000Z', request, graphics: delivering, mintId: () => 'x' });
  assert.match(added.reason, /existing production, and shared data comes with a new production/);
});

test('a browser that never ran the production starts it from its seed; a cleared tree stays clear', async () => {
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const { clearLiveData, loadLiveData, saveLiveData } = await import('../src/model/productionState.ts');
  assert.deepEqual(loadLiveData('p', data), data);
  assert.deepEqual(loadLiveData('p'), {});
  saveLiveData('p', {});
  assert.deepEqual(loadLiveData('p', data), {});
  clearLiveData('p');
  assert.deepEqual(loadLiveData('p', data), data);
});
