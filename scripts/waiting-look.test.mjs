// guards: src/control/waitingLook.ts
//
// THE PHONE PAGE ASKS WHICH GRAPHICS WAIT (docs/work-specs/type-on-graphic/spec.md Part 6, rules 13 and 16).

import test from 'node:test';
import assert from 'node:assert/strict';

const { createWaitingLook, LOOK_MS } = await import('../src/control/waitingLook.ts');

const settle = async () => { for (let i = 0; i < 10; i += 1) await null; };
const card = { s1: [{ graphic: 'Card', cells: ['B4 (#N/A)'] }] };

function rig() {
  let now = 0;
  let awake = true;
  let heard = 0;
  const timers = new Map();
  const asks = [];
  const look = createWaitingLook({
    ask: (signal) => new Promise((yes, no) => {
      asks.push({ signal, answer: async (w) => { yes(w); await settle(); }, fail: async () => { no(new Error('no')); await settle(); } });
      signal.addEventListener('abort', () => no(new Error('cut')));
    }),
    awake: () => awake,
    now: () => now,
    setTimeout: (run, ms) => { const id = {}; timers.set(id, { run, at: now + ms }); return id; },
    clearTimeout: (id) => timers.delete(id),
    heard: () => { heard += 1; },
  });
  return {
    look, asks,
    heard: () => heard,
    sleep: () => { awake = false; },
    wake: () => { awake = true; look.look(); },
    skip: (ms) => { now += ms; },
    pass: async (ms) => {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await settle();
      }
      now = end;
    },
  };
}

test('it asks as it opens and every ten seconds, one question at a time', async () => {
  const r = rig();
  r.look.look();
  r.look.look();
  assert.equal(r.asks.length, 1);
  await r.asks[0].answer({});
  // Asked again meanwhile, perhaps after a press: the answer under way may be from before it.
  assert.equal(r.asks.length, 2);
  await r.asks[1].answer(card);
  assert.deepEqual(r.look.state.get(), { waiting: card, old: false });
  assert.equal(r.heard(), 2);
  await r.pass(LOOK_MS - 1);
  assert.equal(r.asks.length, 2);
  await r.pass(1);
  assert.equal(r.asks.length, 3);
});

test('an answer that says the same renders nothing', async () => {
  const r = rig();
  let moved = 0;
  r.look.state.subscribe(() => { moved += 1; });
  r.look.look();
  await r.asks[0].answer(card);
  await r.pass(LOOK_MS);
  await r.asks[1].answer(structuredClone(card));
  assert.equal(moved, 1);
});

test('without an answer the last sentence stays as last heard, and it asks after 20, 40 and 60 seconds', async () => {
  const r = rig();
  r.look.look();
  await r.asks[0].answer(card);
  await r.pass(LOOK_MS);
  await r.asks[1].fail();
  assert.deepEqual(r.look.state.get(), { waiting: card, old: true });
  for (const [i, ms] of [[2, 20_000], [3, 40_000], [4, 60_000], [5, 60_000]]) {
    await r.pass(ms - 1);
    assert.equal(r.asks.length, i);
    await r.pass(1);
    assert.equal(r.asks.length, i + 1);
    await r.asks[i].fail();
  }
  assert.equal(r.heard(), 1);
  r.look.look();
  await r.asks.at(-1).answer({});
  assert.deepEqual(r.look.state.get(), { waiting: {}, old: false });
});

test('a question that hangs is cut, and counts as one without an answer', async () => {
  const r = rig();
  r.look.look();
  await r.pass(LOOK_MS);
  assert.equal(r.asks[0].signal.aborted, true);
  await r.pass(20_000);
  assert.equal(r.asks.length, 2);
});

test('it asks nothing while the page is away, and what it knew is last heard until the first answer', async () => {
  const r = rig();
  r.look.look();
  await r.asks[0].answer(card);
  r.sleep();
  await r.pass(10 * LOOK_MS);
  assert.equal(r.asks.length, 1);
  r.wake();
  assert.equal(r.asks.length, 2);
  assert.equal(r.look.state.get().old, true);
  await r.asks[1].answer(card);
  assert.equal(r.look.state.get().old, false);
});

test('stopped, it is silent, and an answer that comes then is nothing; it can start anew', async () => {
  const r = rig();
  r.look.look();
  r.look.stop();
  await r.asks[0].answer(card);
  await r.pass(10 * LOOK_MS);
  assert.equal(r.asks.length, 1);
  assert.deepEqual(r.look.state.get().waiting, {});
  r.look.look();
  await r.asks[1].answer(card);
  assert.deepEqual(r.look.state.get().waiting, card);
});
