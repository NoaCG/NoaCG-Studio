// guards: src/output/swap.ts
//
// R20 (live-publishing designs/G3.md section 5, owner decision Q1): an output starts no new frame for
// a changed or added graphic while a Take waits to run there; it starts once that Take has run.
//
// And several new graphics in one publish start one after the other while something is on air, so nothing
// that moves there stops (docs/work-specs/basics/picker-rules.md P5).

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { createSwapper } = await import('../src/output/swap.ts');

test('a changed and an added graphic wait for the waiting Take before their frames start', async () => {
  const started = [];
  let release;
  const quietAsked = [];
  const stage = {
    prepare: (spec) => {
      started.push(`build ${spec.key}`);
      return { whenLoaded: new Promise(() => {}), warm: () => new Promise(() => {}), error: () => null, discard() {}, swapIn() {} };
    },
    add: (spec) => started.push(`add ${spec.key}`),
    remove() {},
    requestState() {},
    motion: () => null,
    replies: () => null,
    graphics: ['Strap'],
  };
  const swapper = createSwapper({
    stage,
    held: { Strap: 's1' },
    onAir: () => false,
    data: () => null,
    warmData: () => null,
    onSwapped() {},
    onAdded() {},
    onRemoved() {},
    changed() {},
    quiet: (graphic) => {
      quietAsked.push(graphic);
      return release ? Promise.resolve() : new Promise((r) => { release = r; });
    },
  });
  const spec = (key) => ({ key, html: '', css: '', js: '', assets: [], resolution: { width: 1920, height: 1080 }, fps: 25 });
  void swapper.apply({ v: 1, ver: { n: 2, at: '', h: 'h2', g: { Strap: 's2', Bug: 'b1' } }, resolution: { width: 1920, height: 1080 }, graphics: [spec('Strap'), spec('Bug')], cues: [] }, () => {});
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(started, [], 'nothing starts while a Take waits');
  assert.equal(quietAsked.length, 1);
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(started, ['add Bug', 'build Strap'], 'both start once the Take has run');
});

/** An output that holds Strap and is handed A, B and C. */
function threeNew({ onAir, stageGraphics = ['Strap'] }) {
  const started = [];
  const loaded = new Set();
  const stage = { add: (spec) => { started.push(spec.key); stage.graphics.push(spec.key); }, released: (key) => loaded.has(key), graphics: [...stageGraphics] };
  const swapper = createSwapper({ stage, held: { Strap: 's1' }, onAir, onAdded() {}, changed() {} });
  const graphics = ['Strap', 'A', 'B', 'C'].map((key) => ({ key }));
  const payload = { ver: { n: 2, h: 'h2', g: { Strap: 's1', A: 'a', B: 'b', C: 'c' } }, graphics };
  return { started, loaded, swapper, payload, done: swapper.apply(payload, () => {}) };
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const strapUp = (graphic) => graphic === 'Strap';

test('new graphics start one after the other while something is on air, and a Take has its own at once', async () => {
  const { started, loaded, swapper, payload, done } = threeNew({ onAir: strapUp });
  await pause(120);
  assert.deepEqual(started, ['A']);
  // From the copy that is here: nothing is asked of the server. It is not started again in its turn.
  assert.equal(swapper.addQueued('C'), true);
  assert.equal(swapper.addQueued('Unknown'), false);
  assert.deepEqual(started, ['A', 'C']);
  loaded.add('A');
  await done;
  assert.deepEqual(started, ['A', 'C', 'B']);
  assert.ok(swapper.holds(payload.ver.g, payload.graphics.map((g) => g.key)));
  assert.equal(swapper.addQueued('B'), false);
});

test('with nothing on air they start together', async () => {
  const { started } = threeNew({ onAir: () => false });
  await pause(20);
  assert.deepEqual(started, ['A', 'B', 'C']);
});

test('an imported package alone on air, which is no frame of the stage, counts', async () => {
  const { started } = threeNew({ onAir: strapUp, stageGraphics: [] });
  await pause(120);
  assert.deepEqual(started, ['A']);
});

test('one that never loads holds up the next for two seconds, not for good', async () => {
  const { started, done } = threeNew({ onAir: strapUp });
  await pause(1500);
  assert.deepEqual(started, ['A']);
  await done;
  assert.deepEqual(started, ['A', 'B', 'C']);
});

test('a graphic that could not be added leaves none behind for a later Take', async () => {
  const stage = { add: () => { throw new Error('no frame'); }, released: () => false, graphics: [] };
  const swapper = createSwapper({ stage, held: {}, onAir: () => false, onAdded() {}, changed() {} });
  await assert.rejects(swapper.apply({ ver: { n: 2, h: 'h2', g: { A: 'a', B: 'b' } }, graphics: [{ key: 'A' }, { key: 'B' }] }, () => {}));
  assert.equal(swapper.addQueued('B'), false);
});
