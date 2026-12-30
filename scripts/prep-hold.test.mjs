// guards: src/output/prepHold.ts
//
// ONE PRESENCE CALL FOR A WHOLE PREPARATION (#5183). An output may make one call per 10 s, and a
// publish used to need three in a row. The hold keeps the first two back for at most HOLD_MS.
// The gate is the real one, so what is counted here is what the server would see.
// The roads that reach the hold are walked in e2e/output-prepare.spec.ts and
// e2e/configured/live-prepare.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { createPrepHold, HOLD_MS } = await import('../src/output/prepHold.ts');
const { createPresenceGate, PRESENCE_CALL_INTERVAL_MS } = await import('../src/control/presenceGate.ts');

/** An output: what it could say (`state`), and every call it made with what that call said. */
function output() {
  let now = 0;
  let timers = [];
  const setTimer = (run, ms) => { const t = { at: now + ms, run }; timers.push(t); return t; };
  const clearTimer = (timer) => { timers = timers.filter((t) => t !== timer); };
  const o = {
    busy: false,
    state: { v: 1 },
    calls: [],
    touch: () => gate.request('page', () => { o.calls.push({ at: now, ...o.state }); return true; }),
    say(change) { Object.assign(o.state, change); o.hold.say(); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        clearTimer(next);
        now = next.at;
        next.run();
      }
      now = end;
    },
  };
  const gate = createPresenceGate({ now: () => now, setTimer, clearTimer });
  o.hold = createPrepHold({ busy: () => o.busy, touch: () => o.touch(), setTimer, clearTimer });
  return o;
}

test('a quick preparation is one call: the new version, nothing pending, and the answer', () => {
  const o = output();
  o.busy = true;
  o.hold.start();
  o.say({ ack: 'p1' });
  o.advance(200);
  o.say({ chg: 'preparing' });
  o.advance(300);
  // Taking the version over is said a moment before the change is: neither goes out alone.
  o.say({ v: 2 });
  o.busy = false;
  o.say({ chg: undefined });
  o.hold.settle();
  o.advance(60_000);
  assert.deepEqual(o.calls, [{ at: 500, v: 2, ack: 'p1', chg: undefined }]);
});

test('a slow one says what it knows after HOLD_MS, and its end in the ordinary turn', () => {
  const o = output();
  o.busy = true;
  o.hold.start();
  o.say({ ack: 'p1', chg: 'preparing' });
  o.advance(HOLD_MS + 1_000);
  assert.deepEqual(o.calls, [{ at: HOLD_MS, v: 1, ack: 'p1', chg: 'preparing' }]);
  o.busy = false;
  o.say({ v: 2, chg: undefined });
  o.hold.settle();
  o.advance(60_000);
  assert.deepEqual(o.calls.slice(1), [{ at: HOLD_MS + PRESENCE_CALL_INTERVAL_MS, v: 2, ack: 'p1', chg: undefined }]);
});

test('a change that waits for air, or failed, is said the moment it is known', () => {
  for (const chg of ['waiting', 'failed']) {
    const o = output();
    o.busy = true;
    o.hold.start();
    o.advance(400);
    o.busy = false;
    o.say({ chg });
    o.hold.settle();
    assert.deepEqual(o.calls, [{ at: 400, v: 1, chg }]);
  }
});

test('what a command did never waits for the hold', () => {
  const o = output();
  o.busy = true;
  o.hold.start();
  o.advance(100);
  o.state.run = 7;
  o.touch();
  assert.deepEqual(o.calls, [{ at: 100, v: 1, run: 7 }]);
});

test('a hold that is running is not lengthened by another start, and settling early keeps it', () => {
  const o = output();
  o.busy = true;
  o.hold.start();
  o.advance(HOLD_MS - 1);
  o.hold.start();
  o.hold.settle();
  assert.equal(o.calls.length, 0);
  o.advance(1);
  assert.equal(o.calls.length, 1);
});

test('with no preparation, every word goes to the gate as it always did', () => {
  const o = output();
  o.say({ v: 1 });
  o.hold.settle();
  assert.equal(o.calls.length, 1);
});

test("a page's own row, written with every publish, does not take the call that says ready", () => {
  const o = output();
  o.state.p = 6;
  o.hold.soon();
  o.advance(300);
  o.busy = true;
  o.hold.start();
  o.advance(500);
  o.busy = false;
  o.say({ v: 2, ack: 'p1' });
  o.hold.settle();
  assert.deepEqual(o.calls, [{ at: 800, v: 2, p: 6, ack: 'p1' }]);
});

test('with nothing else to say, the position goes out after HOLD_MS, once for all of them', () => {
  const o = output();
  o.state.p = 6;
  o.hold.soon();
  o.advance(1_000);
  o.state.p = 7;
  o.hold.soon();
  o.advance(60_000);
  assert.deepEqual(o.calls, [{ at: HOLD_MS, v: 1, p: 7 }]);
});

test('a preparation that began before its check came waits for it: still one call', () => {
  const o = output();
  o.busy = true;
  o.hold.start(true);
  o.advance(100);
  o.busy = false;
  o.say({ v: 2 });
  o.hold.settle();
  o.advance(200);
  assert.deepEqual(o.calls, [], 'ready alone would leave the answer 10 s behind it');
  // The check reads the version once more, and then nothing is left to wait for.
  o.state.ack = 'p1';
  o.busy = true;
  o.hold.start();
  o.hold.answered();
  o.advance(100);
  assert.deepEqual(o.calls, []);
  o.busy = false;
  o.hold.settle();
  o.advance(60_000);
  assert.deepEqual(o.calls, [{ at: 400, v: 2, ack: 'p1' }]);
});

test('with no check to come, the version is said after HOLD_MS, and the next hold waits for nothing old', () => {
  const o = output();
  o.hold.start(true);
  o.say({ v: 2 });
  o.hold.settle();
  o.advance(60_000);
  assert.deepEqual(o.calls, [{ at: HOLD_MS, v: 2 }]);
  o.hold.start();
  o.say({ v: 3, ack: 'p2' });
  o.hold.settle();
  assert.deepEqual(o.calls[1], { at: 60_000, v: 3, ack: 'p2' });
});
