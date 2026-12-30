// guards: src/control/dockPress.ts
//
// A DOCK PRESS IS BOUND TO ITS CUE AND ITS ACTION (docs/work-specs/obs-scene-operations/spec.md
// AC-2): the judgement, the four states a row shows, and the race of two presses on one cue. Each
// case is written so the toggle it replaces fails it: a Take pressed on a cue that went on air in
// the meantime is refused, never run as an Out.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { judgeDockPress, dockRow, createDockPresses, REFUSED_SHOW_MS, LANDED_DRAW_MS, UNCONFIRMED_MS } = await import('../src/control/dockPress.ts');

function held() {
  let resolve;
  const promise = new Promise((res) => (resolve = res));
  return { promise, resolve };
}

/** A clock and timers the test moves by hand. */
function clock() {
  let now = 1000;
  const timers = new Map();
  let ids = 0;
  return {
    io: {
      now: () => now,
      setTimeout: (run, ms) => {
        ids += 1;
        timers.set(ids, { run, at: now + ms });
        return ids;
      },
      clearTimeout: (id) => timers.delete(id),
    },
    now: () => now,
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers]) if (t.at <= now) {
        timers.delete(id);
        t.run();
      }
    },
  };
}

const OFF = { onAir: false, takeRefusal: null };
const ON = { onAir: true, takeRefusal: null };

test('the press runs only the action its button showed; a state that no longer matches is refused in words', () => {
  assert.deepEqual(judgeDockPress('take', OFF, undefined), { run: true });
  assert.deepEqual(judgeDockPress('out', ON, undefined), { run: true });
  // The toggle took a Take on an on-air cue off. Bound, it is refused.
  assert.match(judgeDockPress('take', ON, undefined).refused, /already on air/);
  assert.match(judgeDockPress('out', OFF, undefined).refused, /already off air/);
  // The cue's own Take refusal is said, not swallowed.
  assert.match(judgeDockPress('take', { onAir: false, takeRefusal: 'NoaCG Bridge is not connected.' }, undefined).refused, /Bridge is not connected/);
  // An Out is never held by a Take refusal.
  assert.deepEqual(judgeDockPress('out', { onAir: true, takeRefusal: 'x' }, undefined), { run: true });
  // While its earlier press is sending or not confirmed, a press arriving anyway does nothing.
  for (const phase of ['sending', 'unconfirmed']) {
    assert.deepEqual(judgeDockPress('take', OFF, { phase, action: 'take', note: null, at: 0 }), { ignored: true });
    assert.deepEqual(judgeDockPress('out', ON, { phase, action: 'take', note: null, at: 0 }), { ignored: true });
  }
  // A refusal or a landing on the row does not hold the next press.
  assert.deepEqual(judgeDockPress('take', OFF, { phase: 'refused', action: 'take', note: 'x', at: 0 }), { run: true });
  assert.deepEqual(judgeDockPress('out', ON, { phase: 'landed', action: 'take', note: null, at: 0 }), { run: true });
});

test('a row shows sending, the new state, refused with the reason, or not confirmed with no action', () => {
  assert.deepEqual(dockRow(undefined, false, 0), { state: 'idle', action: 'take', note: null });
  assert.deepEqual(dockRow(undefined, true, 0), { state: 'idle', action: 'out', note: null });
  assert.deepEqual(dockRow({ phase: 'sending', action: 'take', note: null, at: 0 }, false, 0), { state: 'sending', action: null, note: null });
  // Landed: the air state, once drawn; until then still sending, for at most LANDED_DRAW_MS.
  const landed = { phase: 'landed', action: 'take', note: null, at: 0 };
  assert.equal(dockRow(landed, true, 10).action, 'out');
  assert.equal(dockRow(landed, false, 10).state, 'sending');
  assert.deepEqual(dockRow(landed, false, LANDED_DRAW_MS), { state: 'idle', action: 'take', note: null });
  // Refused: the reason, with the cue's own action offered again, for REFUSED_SHOW_MS.
  const refused = { phase: 'refused', action: 'take', note: 'Take was not sent: it is already on air.', at: 0 };
  assert.deepEqual(dockRow(refused, true, 10), { state: 'refused', action: 'out', note: refused.note });
  assert.deepEqual(dockRow(refused, true, REFUSED_SHOW_MS), { state: 'idle', action: 'out', note: null });
  // Not confirmed: no action, until the air comes to match the press or the bound passes.
  const lost = { phase: 'unconfirmed', action: 'take', note: 'Take may have reached air; not confirmed (no answer).', at: 0 };
  assert.deepEqual(dockRow(lost, false, 10), { state: 'unconfirmed', action: null, note: lost.note });
  assert.deepEqual(dockRow(lost, true, 10), { state: 'idle', action: 'out', note: null });
  const past = dockRow(lost, false, UNCONFIRMED_MS);
  assert.equal(past.action, 'take');
  assert.match(past.note, /not heard in the log/);
});

test('a press marks the row sending before anything is sent, then the new state once the answer came', async () => {
  const c = clock();
  const presses = createDockPresses(c.io);
  const seen = [];
  presses.subscribe(() => seen.push(presses.get().get('c1')?.phase ?? 'none'));
  const answer = held();
  let ran = 0;
  const pressing = presses.press('c1', 'take', OFF, () => {
    // The row already reads sending when the send starts: the paint never waits for the send.
    assert.equal(presses.get().get('c1').phase, 'sending');
    ran += 1;
    return answer.promise;
  });
  assert.equal(ran, 1);
  answer.resolve({ ok: true, note: '✓ Take: C1' });
  assert.deepEqual(await pressing, { run: true });
  assert.equal(presses.get().get('c1').phase, 'landed');
  // The page draws the cue on air: done.
  presses.reconcile((id) => (id === 'c1' ? true : false));
  assert.equal(presses.get().has('c1'), false);
  assert.deepEqual(seen, ['sending', 'landed', 'none']);
});

test('two Take presses on one cue never make an Out, whatever order they land in', async () => {
  const c = clock();
  const presses = createDockPresses(c.io);
  const runs = [];
  const answer = held();
  const run = (what) => () => {
    runs.push(what);
    return answer.promise;
  };
  // A double click: the second arrives while the first is sending, and does nothing.
  const first = presses.press('c1', 'take', OFF, run('take'));
  assert.deepEqual(await presses.press('c1', 'take', OFF, run('take again')), { ignored: true });
  answer.resolve({ ok: true, note: '' });
  await first;
  // A Take drawn before the cue went on air (another page, a Companion key) arrives after: refused.
  const late = await presses.press('c1', 'take', ON, run('late take'));
  assert.match(late.refused, /already on air/);
  assert.deepEqual(runs, ['take'], 'one action ran, and it was a Take');
  assert.equal(presses.get().get('c1').phase, 'refused');
  c.advance(REFUSED_SHOW_MS);
  assert.equal(presses.get().has('c1'), false, 'the refusal goes by itself');
});

test('refused by the server: the reason stays on the row; a failure that throws says so too', async () => {
  const c = clock();
  const presses = createDockPresses(c.io);
  await presses.press('c1', 'take', OFF, async () => ({ ok: false, note: 'Another screen changed C1. Take it again.' }));
  assert.deepEqual(presses.get().get('c1'), { phase: 'refused', action: 'take', note: 'Another screen changed C1. Take it again.', at: 1000 });
  await presses.press('c2', 'out', ON, async () => {
    throw new Error('boom');
  });
  assert.match(presses.get().get('c2').note, /Out failed: boom/);
});

test('no answer: not confirmed, no new action, until the log is heard carrying it or the bound passes', async () => {
  const c = clock();
  const presses = createDockPresses(c.io);
  await presses.press('c1', 'take', OFF, async () => ({ ok: false, note: 'Take may have reached air; not confirmed.', uncertain: true }));
  assert.equal(presses.get().get('c1').phase, 'unconfirmed');
  // A press while it is not confirmed does nothing.
  let ran = false;
  assert.deepEqual(await presses.press('c1', 'take', OFF, async () => ((ran = true), { ok: true, note: '' })), { ignored: true });
  assert.equal(ran, false);
  // The air still says off: nothing confirmed.
  presses.reconcile(() => false);
  assert.equal(presses.get().get('c1').phase, 'unconfirmed');
  // Its row is heard: the marker moves, and the row is the cue's again.
  presses.reconcile(() => true);
  assert.equal(presses.get().has('c1'), false);

  // Never heard: past the bound the row says so and offers the action again.
  await presses.press('c2', 'out', ON, async () => ({ ok: false, note: 'Out may have reached air; not confirmed.', uncertain: true }));
  c.advance(UNCONFIRMED_MS - 1);
  assert.equal(presses.get().get('c2').phase, 'unconfirmed');
  c.advance(1);
  assert.equal(presses.get().get('c2').phase, 'refused');
  assert.match(presses.get().get('c2').note, /not heard in the log/);
  assert.deepEqual(judgeDockPress('out', ON, presses.get().get('c2')), { run: true });
});

test('a cue gone from the rundown leaves nothing behind; after dispose an answer still out writes nothing, and a press still runs', async () => {
  const c = clock();
  const presses = createDockPresses(c.io);
  await presses.press('c1', 'take', OFF, async () => ({ ok: true, note: '' }));
  presses.reconcile(() => null);
  assert.equal(presses.get().size, 0);
  let answer;
  const out = presses.press('c2', 'take', OFF, () => new Promise((r) => (answer = r)));
  presses.dispose();
  assert.equal(presses.get().size, 0);
  answer({ ok: true, note: '' });
  await out;
  assert.equal(presses.get().size, 0, 'an answer to a press made before dispose marks nothing');
  // The page that stays after React's development double-run still presses.
  let ran = false;
  assert.deepEqual(await presses.press('c1', 'take', OFF, async () => ((ran = true), { ok: true, note: '' })), { run: true });
  assert.equal(ran, true);
});

test('an Out that All out ended while it waited leaves its row as the air is, not a refusal with no words', async () => {
  const c = clock();
  const presses = createDockPresses(c.io);
  await presses.press('c1', 'out', { onAir: true, takeRefusal: null }, async () => ({ ok: false, note: '' }));
  assert.equal(presses.get().get('c1'), undefined);
});

test('#4878: a press a later one took the place of leaves its row as the air is, with no words', async () => {
  const c = clock();
  const presses = createDockPresses(c.io);
  await presses.press('c1', 'take', { onAir: false, takeRefusal: null }, async () => ({ ok: false, note: 'A later press replaced it.', replaced: true }));
  assert.equal(presses.get().get('c1'), undefined);
});
