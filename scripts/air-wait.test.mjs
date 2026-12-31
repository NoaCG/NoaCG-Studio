// guards: src/control/airWait.ts
//
// HOW LONG THE PHONE PAGE AND THE LIVE DOCK WAIT TO HEAR WHAT IS ON AIR (#5261).

import test from 'node:test';
import assert from 'node:assert/strict';

const { AIR_READ_WAIT_MS, createAirWait } = await import('../src/control/airWait.ts');

function rig() {
  let now = 0;
  const timers = new Set();
  const wait = createAirWait({
    setTimeout: (run, ms) => { const t = { run, at: now + ms }; timers.add(t); return t; },
    clearTimeout: (t) => { timers.delete(t); },
  });
  return { wait, timers, pass: (ms) => { now += ms; for (const t of [...timers]) if (t.at <= now) { timers.delete(t); t.run(); } } };
}

test('the buttons wait three seconds, and then ask until air is heard', () => {
  const { wait, pass } = rig();
  wait.waiting(true);
  pass(AIR_READ_WAIT_MS - 1);
  assert.equal(wait.late.get(), null);
  // Another drawing while it still waits starts nothing anew.
  wait.waiting(true);
  pass(1);
  const first = wait.late.get();
  assert.notEqual(first, null);
  wait.waiting(true);
  assert.equal(wait.late.get(), first);
  wait.waiting(false);
  assert.equal(wait.late.get(), null);
});

test('a link that comes and goes starts a new wait each time, and a new stretch is another one', () => {
  const { wait, timers, pass } = rig();
  wait.waiting(true);
  pass(2_000);
  wait.waiting(false);
  assert.equal(timers.size, 0, 'nothing is left running');
  pass(5_000);
  assert.equal(wait.late.get(), null);
  wait.waiting(true);
  pass(2_000);
  assert.equal(wait.late.get(), null);
  pass(1_000);
  const second = wait.late.get();
  wait.waiting(false);
  wait.waiting(true);
  assert.equal(wait.late.get(), null);
  pass(AIR_READ_WAIT_MS);
  assert.notEqual(wait.late.get(), second, 'a yes said before does not count');
});
