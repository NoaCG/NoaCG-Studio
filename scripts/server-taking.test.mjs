// guards: src/control/serverTaking.ts
//
// A SERVER CUE'S TAKE STILL OUT (issue #2384): marked at the press, let go one draw gap after the
// Take settles, and after a bound when it never does.

import test from 'node:test';
import assert from 'node:assert/strict';

const { serverTaking, SERVER_TAKE_GUARD_MAX_MS } = await import('../src/control/serverTaking.ts');
const { PRESS_DRAW_MS } = await import('../src/control/panelFeedback.ts');

/** A timer the test runs by hand: `run(ms)` fires what was set for that many ms and not cancelled. */
function timers() {
  const set = [];
  const after = (ms, fn) => {
    const t = { ms, fn, live: true };
    set.push(t);
    return () => { t.live = false; };
  };
  const run = (ms) => {
    for (const t of set.filter((x) => x.live && x.ms === ms)) {
      t.live = false;
      t.fn();
    }
  };
  return { after, run };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('a Take is out from the press until a draw gap after it settles, whichever way it settles', async () => {
  for (const settle of ['resolve', 'reject']) {
    const t = timers();
    const taking = serverTaking(t.after);
    const take = deferred();
    let heard = 0;
    taking.part.subscribe(() => { heard += 1; });
    taking.mark('v1', take.promise);
    assert.equal(taking.has('v1'), true, 'marked at the press, before anything is awaited');
    assert.equal(taking.has('v2'), false);
    take[settle](new Error('refused'));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(taking.has('v1'), true, 'still out until the page has drawn the answer');
    t.run(PRESS_DRAW_MS);
    assert.equal(taking.has('v1'), false);
    assert.equal(heard, 2, 'the page hears the mark and its release');
  }
});

test('a Take that never settles lets go after the bound; a newer Take of the same cue keeps its own mark', async () => {
  const t = timers();
  const taking = serverTaking(t.after);
  taking.mark('v1', new Promise(() => {}));
  t.run(SERVER_TAKE_GUARD_MAX_MS);
  assert.equal(taking.has('v1'), false);

  const first = deferred();
  const second = deferred();
  taking.mark('v1', first.promise);
  taking.mark('v1', second.promise);
  first.resolve();
  await Promise.resolve();
  await Promise.resolve();
  t.run(PRESS_DRAW_MS);
  assert.equal(taking.has('v1'), true, 'the older Take settling does not release the newer one');
  second.resolve();
  await Promise.resolve();
  await Promise.resolve();
  t.run(PRESS_DRAW_MS);
  assert.equal(taking.has('v1'), false);
});

test('All out lets a cue go at once, and its old Take settling later takes no newer mark', async () => {
  const t = timers();
  const taking = serverTaking(t.after);
  const old = deferred();
  taking.mark('v1', old.promise);
  taking.release('v1');
  assert.equal(taking.has('v1'), false);
  taking.mark('v1', new Promise(() => {}));
  old.resolve();
  await Promise.resolve();
  await Promise.resolve();
  t.run(PRESS_DRAW_MS);
  assert.equal(taking.has('v1'), true);
});

test('a Take waits until its answer, and is held one draw gap longer (#4924)', async () => {
  const t = timers();
  const taking = serverTaking(t.after);
  assert.equal(taking.waits('v1'), false);
  const take = deferred();
  taking.mark('v1', take.promise);
  assert.equal(taking.waits('v1'), true);
  take.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual([taking.waits('v1'), taking.has('v1')], [false, true]);
  t.run(PRESS_DRAW_MS);
  assert.deepEqual([taking.waits('v1'), taking.has('v1')], [false, false]);
});
