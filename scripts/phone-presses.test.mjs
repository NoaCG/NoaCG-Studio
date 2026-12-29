// guards: src/control/phonePresses.ts, src/control/beforeAttempt.ts, src/control/cueArmWire.ts
//
// THE PHONE PAGE'S PRESSES (docs/work-specs/phone-page/spec.md D5, D7, D8, D10): the lock, one command
// per tap, the ten seconds a press may still leave, and what a phone that was asleep may still send.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { ASLEEP_MS, DOCK_CARDS, HOLD_MS, PHONE_PRESS_MS, PHONE_TAP_MS, createHold, createPhonePresses, phonePressLine, takesHold } = await import('../src/control/phonePresses.ts');
const { onBeforeAttempt } = await import('../src/control/beforeAttempt.ts');
const { sendWithResend, unansweredError } = await import('../src/control/failedSends.ts');
const { createCueArmWire } = await import('../src/control/cueArmWire.ts');

/** Time by hand. `tick` runs what is due in order; `sleep` moves the clock and runs nothing, as a phone does. */
function clock() {
  let t = 1_000_000;
  let n = 0;
  const due = new Map();
  const settle = async () => { for (let i = 0; i < 20; i += 1) await null; };
  return {
    now: () => t,
    setTimeout: (run, ms) => { due.set((n += 1), { at: t + ms, run }); return n; },
    clearTimeout: (id) => due.delete(id),
    sleep: (ms) => { t += ms; },
    async tick(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...due].filter(([, d]) => d.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]);
        t = Math.max(t, next[1].at);
        next[1].run();
        await settle();
      }
      t = end;
      await settle();
    },
  };
}

function page(place) {
  const time = clock();
  const stops = [];
  const phone = createPhonePresses({ ...time, stopSending: () => stops.push(time.now()) }, place);
  const open = () => {
    let done;
    const answer = new Promise((resolve) => { done = resolve; });
    return { answer, done };
  };
  return { time, stops, phone, open };
}
const play = { kind: 'play', graphic: 'Bug', cueId: 'c1', label: 'Bug' };
const goal = { kind: 'card', graphic: 'Bug', label: 'Goal' };
const out = { kind: 'out', graphic: 'Bug', up: { Bug: 'c1' }, label: 'Bug' };
const strapOut = { ...out, graphic: 'Strap', up: { Strap: 'c2' } };
const all = { kind: 'all', graphic: null, up: { Bug: 'c1', Strap: 'c2' }, label: '' };
const states = (phone) => phone.get().marks.map((m) => `${m.kind} ${m.state}`);

test('it opens locked, and locked nothing runs', async () => {
  const { phone } = page();
  const ran = [];
  const press = () => { ran.push(1); return Promise.resolve('settled'); };
  assert.equal(phone.get().locked, true);
  assert.equal(phone.start(play, '', press), false);
  assert.equal(phone.start(goal, 'goal', press), false);
  assert.equal(phone.stop(out, press), false);
  assert.equal(phone.stop(all, press), false);
  assert.deepEqual(ran, []);
  phone.unlock();
  assert.equal(phone.start(goal, 'goal', press), true);
  assert.equal(ran.length, 1);
});

test('a double tap sends one command; two goals one after the other are two', async () => {
  const { phone, time, open } = page();
  phone.unlock();
  let ran = 0;
  const waiting = open();
  assert.equal(phone.start(play, '', () => { ran += 1; return waiting.answer; }), true);
  await time.tick(PHONE_TAP_MS * 5);
  assert.equal(phone.start(play, '', () => { ran += 1; return waiting.answer; }), false, 'a Play waits for its own answer');
  assert.equal(ran, 1);
  const count = () => { ran += 1; return Promise.resolve('settled'); };
  assert.equal(phone.start(goal, 'goal', count), true);
  await time.tick(PHONE_TAP_MS - 1);
  assert.equal(phone.start(goal, 'goal', count), false);
  assert.equal(phone.start(goal, 'minus', count), true, 'another button is another tap');
  await time.tick(1);
  assert.equal(phone.start(goal, 'goal', count), true);
  const off = open();
  assert.equal(phone.stop(out, () => off.answer), true);
  assert.equal(phone.stop(out, () => off.answer), false);
});

test('a press that starts something ends ten seconds after the tap, and ends no other press', async () => {
  const { phone, time, stops, open } = page();
  phone.unlock();
  let limit;
  const waiting = open();
  phone.start(goal, 'goal', (l) => { limit = l; return waiting.answer; });
  await time.tick(1_000);
  phone.stop(strapOut, () => open().answer);
  await time.tick(PHONE_PRESS_MS - 1_001);
  assert.equal(limit.aborted, false);
  await time.tick(1_001);
  assert.equal(limit.aborted, true);
  assert.deepEqual(states(phone).sort(), ['card unconfirmed', 'out sending'], 'the Out goes on');
  assert.deepEqual(stops, [], 'never the stop that ends every press');
  assert.equal(phonePressLine(phone.get().marks), 'Not confirmed: Goal. Look at the output.');
  waiting.done('settled');
  await time.tick(0);
  assert.deepEqual(states(phone), ['out sending'], 'an answer that came after all takes the words down');
  await time.tick(60_000);
  assert.deepEqual(states(phone), ['out sending'], 'an Out has no limit while the page runs');
});

test('locking ends what was started at once, and leaves an Out going', async () => {
  const { phone, open } = page();
  phone.unlock();
  let limit;
  phone.start(play, '', (l) => { limit = l; return open().answer; });
  phone.stop(strapOut, () => open().answer);
  phone.lock();
  assert.equal(limit.aborted, true);
  assert.equal(phone.get().locked, true);
  assert.equal(phonePressLine(phone.get().marks, () => false), `Not confirmed: ${play.label}. Look at the output.`);
  assert.equal(phonePressLine(phone.get().marks, (graphic) => graphic === play.graphic), `Not confirmed: ${play.label}. Look at the output. Play is back within 30 seconds.`);
  assert.deepEqual(states(phone).sort(), ['out sending', 'play unconfirmed']);
});

test('Out replaces a Play that has no answer yet', async () => {
  const { phone, open } = page();
  phone.unlock();
  let limit;
  phone.start(play, '', (l) => { limit = l; return open().answer; });
  assert.equal(phone.stop(out, () => open().answer), true);
  assert.equal(limit.aborted, true);
  assert.deepEqual(states(phone), ['out sending']);
});

test('a phone that slept sends nothing it was still sending, an Out included', async () => {
  const { phone, time, stops, open } = page();
  phone.unlock();
  let limit;
  phone.start(goal, 'goal', (l) => { limit = l; return open().answer; });
  phone.stop(strapOut, () => open().answer);
  time.sleep(ASLEEP_MS + 1_001);
  phone.check();
  assert.equal(limit.aborted, true);
  assert.equal(stops.length, 1);
  assert.deepEqual(states(phone).sort(), ['card unconfirmed', 'out unconfirmed']);
  phone.reconcile({ Bug: 'c1', Strap: 'c2' });
  assert.deepEqual(states(phone).sort(), ['card unconfirmed', 'out unconfirmed'], 'still up, so still not confirmed');
  phone.reconcile({ Bug: 'c1', Strap: null });
  assert.deepEqual(states(phone), ['card unconfirmed']);
  phone.reconcile({ Bug: null, Strap: null });
  assert.deepEqual(states(phone), [], 'a card press is over with its graphic');
});

test('a Play waits for the Out on its layer, which it would replace and then leave unsent', async () => {
  const { phone, time, open } = page();
  phone.unlock();
  const first = open();
  phone.stop(strapOut, () => first.answer);
  const name2 = { ...play, graphic: 'Strap', cueId: 'c3', layer: ['Strap', 'Lower'] };
  assert.equal(phone.start(name2, '', () => open().answer), false);
  assert.equal(phone.start({ ...name2, graphic: 'Lower' }, '', () => open().answer), false, 'another graphic of the layer too');
  assert.equal(phone.start({ ...play, layer: ['Bug'] }, '', () => open().answer), true, 'another layer does not wait');
  first.done('settled');
  await time.tick(0);
  assert.equal(phone.start(name2, '', () => open().answer), true);
});

test('an All out that slept stays not confirmed when its ended sending comes back, until air shows it', async () => {
  const { phone, time, open } = page();
  phone.unlock();
  const run = open();
  let slept;
  phone.stop(all, (s) => { slept = s; return run.answer; });
  assert.equal(slept(), false);
  time.sleep(ASLEEP_MS + 1_001);
  phone.check();
  assert.equal(slept(), true);
  run.done('settled');
  await time.tick(0);
  assert.deepEqual(states(phone), ['all unconfirmed']);
  phone.reconcile({ Bug: 'c1', Strap: 'c9' });
  assert.deepEqual(phone.get().marks[0].up, { Bug: 'c1' }, 'another cue on the strap is not what it was taking off');
  phone.reconcile({ Bug: 'c7', Strap: 'c9' });
  assert.deepEqual(states(phone), []);
});

test('the clock is read before an attempt leaves: a resend that wakes first is not sent', async () => {
  const { phone, time } = page();
  phone.unlock();
  const sent = [];
  const forget = onBeforeAttempt(phone.check);
  try {
    phone.start(goal, 'goal', (limit) =>
      sendWithResend(async () => { sent.push(time.now()); throw unansweredError(); }, {
        deadline: 0, stillNewest: () => true, held: true, stop: limit, now: time.now,
        timer: (ms, fire) => { const id = time.setTimeout(fire, ms); return () => time.clearTimeout(id); },
      }).then(() => 'settled', () => 'unknown'),
    );
    await time.tick(0);
    assert.equal(sent.length, 1);
    // Every timer is overdue on waking, and the resend was due before the timer that ends the press.
    time.sleep(60_000);
    await time.tick(0);
    assert.equal(sent.length, 1);
    await time.tick(120_000);
    assert.equal(sent.length, 1);
    assert.deepEqual(states(phone), ['card unconfirmed']);
  } finally {
    forget();
  }
});

test('a hold takes its second with the finger down, and a timer that woke late is no hold', async () => {
  const time = clock();
  let done = 0;
  const hold = createHold(time, () => { done += 1; });
  hold.down();
  await time.tick(HOLD_MS - 1);
  hold.up();
  await time.tick(HOLD_MS * 3);
  assert.equal(done, 0);
  hold.down();
  await time.tick(HOLD_MS);
  assert.equal(done, 1);
  await time.tick(HOLD_MS * 3);
  assert.equal(done, 1);
  hold.down();
  time.sleep(30_000);
  await time.tick(0);
  assert.equal(done, 1);
});

test('a hold is asked for what a graphic declares destructive, and for the built-in match clock\'s reset, which declares nothing', () => {
  const declared = readFileSync(new URL('../src/templates/types/sportsBugs.ts', import.meta.url), 'utf8');
  const [reset] = declared.match(/\{ event: '\w+', label: 'Reset clock'[^}]*\}/) ?? [];
  assert.ok(reset, 'the sports bugs have a Reset clock');
  assert.ok(!reset.includes('destructive'));
  assert.equal(takesHold({ event: reset.match(/event: '(\w+)'/)[1] }), true);
  assert.equal(takesHold({ event: 'final', destructive: true }), true);
  for (const event of ['goalA', 'clockStart', 'clockStop', 'reset']) assert.equal(takesHold({ event, destructive: false }), false);
});

test('a page that only follows timed cues asks the server for no anchor and no end', async () => {
  for (const followOnly of [false, true]) {
    const time = clock();
    const asked = [];
    let arms = {};
    const wire = createCueArmWire({
      slug: 's', get: () => arms, set: (next) => { arms = next; }, fire: () => { asked.push('fired'); }, followOnly, now: time.now,
      setTimer: time.setTimeout, clearTimer: time.clearTimeout, random: () => 0,
      rpc: { arm: async (_s, _l, _c, op) => { asked.push(op); return null; }, armsFor: async () => ({ ok: true, at: time.now(), rev: 0, arms: {} }) },
    });
    await wire.boot();
    const at = new Date(time.now()).toISOString();
    wire.row({ seq: 1, graphic: 'Bug', created_at: at, msg: { t: 'cue', cue: 'c1', auto: { ms: 5_000, then: 'out' } } });
    wire.row({ seq: 2, graphic: 'Bug', created_at: at, msg: { t: 'live' } });
    assert.ok(arms.Bug, 'the arm is followed either way');
    await time.tick(20_000);
    wire.stop();
    assert.equal(asked.length > 0, !followOnly);
  }
});

test('the Live dock is never locked, and slowed timers end only a press over its own time, never the page', async () => {
  const { time, stops, phone, open } = page(DOCK_CARDS);
  const old = open();
  const young = open();
  const limits = [];
  assert.ok(phone.start(goal, 'goal', (limit) => { limits.push(limit); return old.answer; }));
  assert.equal(phone.start(goal, 'goal', () => old.answer), false, 'a double press is one press');
  // OBS hides the dock: its next look at the clock is seconds late.
  time.sleep(ASLEEP_MS + 1_000);
  assert.ok(phone.start({ ...goal, label: 'Minus' }, 'minus', (limit) => { limits.push(limit); return young.answer; }));
  assert.deepEqual(states(phone), ['card sending', 'card sending']);
  time.sleep(PHONE_PRESS_MS - ASLEEP_MS);
  phone.check();
  assert.deepEqual(limits.map((l) => l.aborted), [true, false]);
  assert.deepEqual(stops, [], 'the Takes and Outs of the dock go on');
  assert.equal(phonePressLine(phone.get().marks), 'Not confirmed: Goal. Look at the output.');
});
