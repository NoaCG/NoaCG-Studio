// guards: src/model/deliveryPlan.ts
// What a save with a production says before it saves (docs/AGENT_SAVE.md §13). Pure: no storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { planDelivery, pooledGraphicIds } = await import('../src/model/deliveryPlan.ts');
const { addedToProduction } = await import('../src/model/productionDelivery.ts');

const ITEM = (c) => c.repeat(64);
const strap = { name: 'Strap', type: 'lower-third', item: ITEM('a') };
const clock = { name: 'Clock', type: 'bug', item: ITEM('b') };
const delivered = (over = {}) => ({ id: 'lib-1', name: 'Strap', type: 'lower-third', origin: { tool: 'noacg-cli', item: ITEM('a') }, edited: false, ...over });
const show = (over = {}) => ({
  name: 'News',
  graphics: [{ name: 'Strap', layer: 21, graphicId: 'lib-1' }, { name: 'Bug', layer: 20, graphicId: 'lib-2' }],
  cues: [{ id: 'c1', label: 'Anna' }, { id: 'c2', label: 'Goodbye' }],
  ...over,
});
const plan = (over = {}) => planDelivery({ show: show(), request: { name: 'News' }, graphics: [strap, clock], records: [delivered({ origin: null })], ...over });
const actions = (p) => p.graphics.map((g) => g.action);

test('a new production is planned whole: its layers, its cues in order, its folders and pins', () => {
  const p = plan({
    show: null,
    request: { name: 'News', layers: [30], cues: [{ graphic: 'Clock', label: 'Start' }, { graphic: 'Strap', label: 'Anna' }], folders: [{ name: 'Opening', cues: ['Start'] }], pins: [{ cue: 'Anna' }] },
  });
  assert.deepEqual(p.graphics.map((g) => [g.action, g.poolName, g.layer]), [['add', 'Strap', 30], ['add', 'Clock', 20]]);
  assert.deepEqual(p.cues, [{ graphic: 'Clock', label: 'Start' }, { graphic: 'Strap', label: 'Anna' }]);
  assert.deepEqual([p.folders, p.pins, p.position, p.refused], [[{ name: 'Opening', cues: ['Start'] }], [{ cue: 'Anna' }], undefined, undefined]);
});

test('an add is planned by the add itself: the same names, layers and refusals', () => {
  const p = plan();
  const real = addedToProduction({ show: show(), at: '2026-12-01T10:00:00.000Z', request: { name: 'News' }, mintId: () => Math.random().toString(), graphics: [strap, clock].map((g) => ({ id: g.name, name: g.name, template: { ...g, fields: [] } })) });
  assert.deepEqual(p.graphics.map((g) => [g.poolName, g.layer]), real.graphics.map((g) => [g.name, g.layer]));
  assert.deepEqual(p.graphics.map((g) => g.poolName), ['Strap 2', 'Clock'], 'a name somebody else\'s graphic holds is not an earlier delivery');
  assert.deepEqual(p.position, { place: 'last', beside: 'Goodbye' });
  assert.deepEqual(plan({ request: { name: 'News', first: true } }).position, { place: 'first', beside: 'Anna' });
  assert.deepEqual(plan({ show: show({ cues: [] }) }).position, { place: 'last', beside: null });
  assert.match(plan({ request: { name: 'News', layers: [21] } }).refused, /Layer 21 is already taken/);
  assert.match(plan({ show: show({ cues: [{ id: 'c', label: 'Bye', auto: { after: 5, then: 'next' } }] }) }).refused, /takes the next cue by itself/);
  const timed = [{ graphic: 'Strap', label: 'Anna', duration: 7.5 }];
  for (const over of [{ request: { name: 'News', cues: timed } }, { show: show(), request: { name: 'News', cues: timed } }]) {
    assert.deepEqual(plan(over).cues.map((c) => [c.label, c.duration]).filter(([, d]) => d), [['Anna', 7.5]], 'a timed cue is said');
  }
  const pinned = plan({ request: { name: 'News', pins: [{ cue: 'Strap' }], cues: [{ graphic: 'Strap', label: 'Strap' }] } });
  assert.match(pinned.refused, /folders and pins come with a new production/);
  assert.deepEqual(pinned.onlyForNew, ['pins'], 'named, never dropped in silence');
});

test('a graphic an earlier delivery put there is asked about, whether its design changed or not', () => {
  const same = plan({ records: [delivered()] });
  assert.deepEqual(actions(same), ['ask', 'add']);
  assert.deepEqual([same.graphics[0].graphicId, same.graphics[0].same, same.graphics[0].layer], ['lib-1', true, 21]);
  assert.match(same.refused, /"Strap" is in this production already from an earlier delivery, with the same design\./);
  const changed = plan({ records: [delivered({ origin: { tool: 'noacg-cli', item: ITEM('c') } })] });
  assert.deepEqual([changed.graphics[0].action, changed.graphics[0].same], ['ask', false]);
  assert.deepEqual(actions(plan({ records: [delivered({ origin: null })] })), ['add', 'add'], 'one made in the studio is not a delivery');
  assert.deepEqual(actions(plan({ show: show({ graphics: [] }), records: [delivered()] })), ['add', 'add'], 'in the library but not in this production');
});

test('update keeps the same design, replaces a changed one and adds the rest; its rundown rows stay out', () => {
  const request = { name: 'News', layers: [21, 40], cues: [{ graphic: 'Strap', label: 'Again' }, { graphic: 'Clock', label: 'Start' }] };
  const same = plan({ records: [delivered()], repeat: 'update', request });
  assert.deepEqual(actions(same), ['keep', 'add']);
  assert.equal(same.graphics[0].askedLayer, undefined);
  assert.equal(plan({ records: [delivered()], repeat: 'update', request: { ...request, layers: [30, 40] } }).graphics[0].askedLayer, 30, 'a layer asked for a graphic that is there is said, not taken');
  assert.equal(same.refused, undefined, 'the layer of a graphic that is there already is its own, not a clash');
  assert.deepEqual([same.graphics[1].layer, same.cues, same.cuesLeftOut], [40, [{ graphic: 'Clock', label: 'Start' }], 1]);
  const changed = delivered({ origin: { tool: 'noacg-cli', item: ITEM('c') } });
  assert.deepEqual(actions(plan({ records: [changed], repeat: 'update' })), ['update', 'add']);
  assert.deepEqual(actions(plan({ records: [changed], repeat: 'add' })), ['add', 'add']);
});

test('update never replaces work done by hand, another type, a team copy, or one of several', () => {
  const changed = (over = {}) => delivered({ origin: { tool: 'noacg-cli', item: ITEM('c') }, ...over });
  const refused = (over) => {
    const p = plan({ repeat: 'update', ...over });
    assert.equal(p.graphics[0].action, 'blocked');
    return p.refused;
  };
  assert.match(refused({ records: [changed({ edited: true })] }), /edited in the studio/);
  assert.match(refused({ records: [changed({ type: 'bug' })] }), /another type/);
  assert.match(refused({ records: [changed()], team: true }), /team production/);
  const two = show({ graphics: [{ name: 'Strap', layer: 20, graphicId: 'lib-1' }, { name: 'Strap 2', layer: 21, graphicId: 'lib-3' }] });
  assert.match(refused({ show: two, records: [changed(), changed({ id: 'lib-3' })] }), /not clear which one/);
  // The same design edited by hand since: there is nothing newer to put over it, so it is left alone.
  // The answer says so, so nobody reads it as the delivered design.
  const kept = plan({ records: [delivered({ edited: true })], repeat: 'update' }).graphics[0];
  assert.deepEqual([kept.action, kept.edited], ['keep', true]);
  assert.doesNotMatch(plan({ records: [delivered({ edited: true })] }).refused, /same design/);
  // The caller's other productions get the new version too: named, and never over an edited copy.
  const also = (edited) => plan({ records: [changed({ elsewhere: [{ name: 'Late show', edited }] })], repeat: 'update' });
  assert.deepEqual(also(false).graphics[0].alsoIn, ['Late show']);
  assert.match(also(true).refused, /in "Late show" too, where it was edited/);
  assert.match(plan({ records: [delivered()], graphics: [strap], repeat: 'update', request: { name: 'News', cues: [{ graphic: 'Strap', label: 'A' }], pins: [{ cue: 'A' }] } }).refused, /existing production/);
});

test('shared data is counted for a new production, and named as something an existing one cannot take', () => {
  const request = { name: 'News', data: { a: 1 }, bindings: { Strap: { f0: 'a', f1: 'a' }, Clock: { f0: 'a' } } };
  assert.deepEqual(plan({ show: null, request }).bound, { fields: 3, graphics: 2 });
  const there = plan({ request });
  assert.deepEqual(there.onlyForNew, ['data']);
  assert.match(there.refused, /shared data comes with a new production/);
});

test('a copy whose library record cannot be read is asked about, and never updated', () => {
  const asked = plan({ records: [] });
  assert.deepEqual(actions(asked), ['ask', 'add']);
  assert.match(asked.refused, /"Strap" is in this production already\. Say whether/);
  assert.match(plan({ records: [], repeat: 'update' }).refused, /not in your library/);
  assert.deepEqual(actions(plan({ records: [], repeat: 'add' })), ['add', 'add']);
});

test('the pool\'s library links are listed once each', () => {
  assert.deepEqual(pooledGraphicIds({ graphics: [{ graphicId: 'a' }, { graphicId: 'a' }, {}, { graphicId: 'b' }] }), ['a', 'b']);
});

test('a graphic saved under the name as its title spells it in HTML is still found by its name', () => {
  const tea = { name: 'Tea & cake', type: 'lower-third', item: ITEM('d') };
  const old = 'Tea &amp; cake';
  const at = { show: show({ graphics: [{ name: old, layer: 21, graphicId: 'lib-1' }] }), graphics: [tea] };
  const update = plan({ ...at, records: [delivered({ name: old })], repeat: 'update' });
  assert.deepEqual([update.graphics[0].action, update.graphics[0].graphicId, update.graphics[0].poolName], ['update', 'lib-1', old]);
  assert.deepEqual(actions(plan({ ...at, records: [] })), ['ask'], 'and in a copy whose record cannot be read');
});
