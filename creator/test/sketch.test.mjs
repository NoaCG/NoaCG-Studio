import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sketch } from '../app/ui/sketch.mjs';

/** A canvas that takes every call and draws nothing. */
const nothing = new Proxy(() => nothing, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : nothing), set: () => true });
globalThis.devicePixelRatio ??= 1;
globalThis.Path2D ??= class { arc() {} moveTo() {} rect() {} };
const parts = [{ k: 'box', x: 100, y: 800, w: 700, h: 150, c: 1 }, { k: 'text', x: 120, y: 820, w: 500, h: 60, c: 0 }];

for (const look of ['dots', 'blocks', 'draft']) {
  // `shown` is whether the graphic has begun to show when the choice comes.
  for (const steps of [5, 100]) {
    test(`${look}: less motion after ${steps} steps of the reveal still ends with the graphic in sight`, () => {
      const sketch = new Sketch({ clientWidth: 960, getContext: () => nothing }, { look, kind: 'strap', seed: 7, still: false });
      let shown = 0;
      let gone = 0;
      sketch.onGone = () => { gone += 1; };
      for (let i = 0; i < 30; i += 1) sketch.step(0.016);
      sketch.to('check');
      sketch.reveal(parts, () => { shown += 1; });
      for (let i = 0; i < steps && sketch.alive; i += 1) sketch.step(0.01);
      sketch.calm(true);
      for (let i = 0; i < 60; i += 1) sketch.step(0.016);
      assert.ok(shown > 0);
      assert.equal(gone, 1);
      assert.equal(sketch.alive, false);
    });
  }
}
