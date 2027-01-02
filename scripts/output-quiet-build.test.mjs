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

for (const air of [true, false]) test(`three new graphics with ${air ? 'something' : 'nothing'} on air`, async () => {
  const started = [];
  const loaded = new Set();
  const stage = { add: (spec) => { started.push(spec.key); stage.graphics.push(spec.key); }, released: (key) => loaded.has(key), graphics: ['Strap'] };
  const swapper = createSwapper({ stage, held: { Strap: 's1' }, onAir: (graphic) => air && graphic === 'Strap', onAdded() {}, changed() {} });
  const graphics = ['Strap', 'A', 'B', 'C'].map((key) => ({ key }));
  const payload = { ver: { n: 2, h: 'h2', g: { Strap: 's1', A: 'a', B: 'b', C: 'c' } }, graphics };
  const done = swapper.apply(payload, () => {});
  await new Promise((r) => setTimeout(r, 120));
  if (!air) { assert.deepEqual(started, ['A', 'B', 'C']); return; }
  assert.deepEqual(started, ['A']);
  // A held Take asks for the last one: at once, and it is not started again in its turn.
  swapper.addNow(graphics[3], payload);
  assert.deepEqual(started, ['A', 'C']);
  loaded.add('A');
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(started, ['A', 'C', 'B']);
  loaded.add('B');
  await done;
  assert.deepEqual(started, ['A', 'C', 'B']);
  assert.ok(swapper.holds(payload.ver.g, graphics.map((g) => g.key)));
});
