// guards: src/components/home/ownClick.ts
//
// The browser's own click after a press that was heard is no second press, however busy the page is (#5401).

import assert from 'node:assert/strict';
import test from 'node:test';

const { createOwnClick, pointerMade } = await import('../src/components/home/ownClick.ts');

/** A page whose timers run late while it is busy: one that came due runs once, and what it sets counts from then. */
function clock(t) {
  const timers = new Map();
  let at = 0, next = 1;
  const real = [globalThis.setTimeout, globalThis.clearTimeout];
  globalThis.setTimeout = (run, ms) => { timers.set(next, { run, due: at + ms }); return next++; };
  globalThis.clearTimeout = (id) => timers.delete(id);
  t.after(() => { [globalThis.setTimeout, globalThis.clearTimeout] = real; });
  const busy = (ms) => { at += ms; for (const [id, { run, due }] of [...timers]) if (due <= at) { timers.delete(id); run(); } };
  return { busy, free: (ms) => { for (let n = 0; n < ms; n += 10) busy(10); }, timers };
}

test('a press waits for its click through any busy time, and half a free second', (t) => {
  const { busy, free, timers } = clock(t);
  let ended = 0;
  const own = createOwnClick(() => { ended += 1; });
  assert.equal(own.waits(), false, 'a click with no press before it is a press');
  own.heard();
  busy(700); busy(5000); busy(900);
  assert.equal(own.waits(), true);
  free(600);
  assert.deepEqual([own.waits(), ended, timers.size], [false, 1, 0]);
});

test('the next press starts the wait again, and it can be ended', (t) => {
  const { free, timers } = clock(t);
  let ended = 0;
  const own = createOwnClick(() => { ended += 1; });
  own.heard(); free(400); own.heard(); free(400);
  assert.deepEqual([own.waits(), timers.size], [true, 1]);
  own.over(); free(600);
  assert.deepEqual([own.waits(), ended, timers.size], [false, 0, 0]);
});

test('what made the click says whose it is', () => {
  for (const pointerType of ['mouse', 'touch', 'pen']) assert.equal(pointerMade({ pointerType }), true);
  for (const click of [{ pointerType: '' }, {}]) assert.equal(pointerMade(click), false, 'a key, a screen reader, a program, an older Safari');
});
