// guards: src/control/takesOut.ts
//
// THE TAKES A LIVE CARD'S PLAY IS HELD BY (#4685): held from the press until the answer, for a Take
// never answered until its cue is up or its command can no longer land, and never by another graphic's.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createTakesOut } = await import('../src/control/takesOut.ts');
const { UNCONFIRMED_MS } = await import('../src/control/dockPress.ts');

function bench() {
  const timers = new Map();
  let n = 0;
  const takes = createTakesOut({ setTimeout: (run, ms) => (timers.set(++n, { run, ms }), n), clearTimeout: (id) => timers.delete(id) });
  const take = (graphic, cue) => {
    let answer, fail;
    takes.follow(graphic, cue, new Promise((ok, no) => { answer = ok; fail = no; }));
    const settle = async (press) => { press(); await new Promise((r) => setImmediate(r)); };
    return { answer: (a) => settle(() => answer(a)), fail: () => settle(() => fail(new Error('x'))) };
  };
  return { takes, take, timers, now: () => Object.fromEntries(takes.get()) };
}

test('a Take holds its own graphic until it is answered, landed or not', async () => {
  const { takes, take, now } = bench();
  const a = take('Score', 'c1');
  const b = take('Strap', 'c2');
  assert.deepEqual(now(), { Score: 'sending', Strap: 'sending' });
  assert.deepEqual([takes.of('c1'), takes.of('c3')], ['sending', undefined], 'the cue it is of, not another of its graphic');
  await a.answer({ ok: true });
  assert.deepEqual(now(), { Strap: 'sending' });
  await b.answer({ ok: false });
  assert.deepEqual(now(), {});
  await take('Score', 'c1').answer(null);
  await take('Score', 'c1').fail();
  assert.deepEqual(now(), {});
});

test('one never answered holds until its cue is up, or its command can no longer land', async () => {
  const { takes, take, now, timers } = bench();
  await take('Score', 'c1').answer({ ok: false, uncertain: true });
  assert.deepEqual(now(), { Score: 'unanswered' });
  takes.reconcile({ Score: 'c9' });
  assert.deepEqual(now(), { Score: 'unanswered' });
  takes.reconcile({ Score: 'c1' });
  assert.deepEqual(now(), {});
  assert.equal(timers.size, 0);
  await take('Score', 'c1').answer({ ok: false, uncertain: true });
  const [timer] = timers.values();
  assert.equal(timer.ms, UNCONFIRMED_MS);
  timer.run();
  assert.deepEqual(now(), {});
});

test('one that landed is over, also when Outs sent after it were not answered (#4830)', async () => {
  const { take, now, timers } = bench();
  await take('Score', 'c1').answer({ ok: true, uncertain: true });
  assert.deepEqual(now(), {});
  assert.equal(timers.size, 0);
});

test('a newer Take still being sent is what is said, and a listener hears only changes', async () => {
  const { takes, take, now } = bench();
  let heard = 0;
  takes.subscribe(() => { heard += 1; });
  await take('Score', 'c1').answer({ ok: false, uncertain: true });
  const second = take('Score', 'c2');
  assert.deepEqual(now(), { Score: 'sending' });
  const was = heard;
  takes.reconcile({});
  assert.equal(heard, was);
  await second.answer({ ok: true });
  assert.deepEqual(now(), { Score: 'unanswered' });
  takes.dispose();
  assert.deepEqual(now(), {});
});

test('an Out that landed ends the unanswered Takes pressed before it, and none pressed after it (#4924)', async () => {
  const { takes, take, now, timers } = bench();
  const early = take('Score', 'c1');
  const landed = takes.before('Score');
  // Answered as lost only while the Out is on its way: the Out is still after it.
  await early.answer({ ok: false, uncertain: true });
  const later = take('Score', 'c2');
  await take('Strap', 'c3').answer({ ok: false, uncertain: true });
  landed();
  assert.deepEqual(now(), { Score: 'sending', Strap: 'unanswered' });
  await later.answer({ ok: false, uncertain: true });
  landed();
  assert.deepEqual(now(), { Score: 'unanswered', Strap: 'unanswered' });
  assert.equal(timers.size, 2, 'the older Take\'s timer is gone');
});

test('the newest Take of a graphic is the one that may hold it, until a later one landed (#5007)', async () => {
  const { takes, take } = bench();
  await take('Score', 'c1').answer({ ok: false, uncertain: true });
  assert.equal(takes.newest('Score'), 'c1');
  const failing = take('Score', 'c2');
  assert.equal(takes.newest('Score'), 'c2');
  assert.equal(takes.newest('Strap'), undefined);
  await failing.answer({ ok: false });
  assert.equal(takes.newest('Score'), 'c1', 'the one after it failed');
  await take('Score', 'c2').answer({ ok: true });
  assert.equal(takes.newest('Score'), undefined, 'the one after it is up');
  assert.equal(takes.of('c1'), 'unanswered', 'and Play is still held by it');
});
