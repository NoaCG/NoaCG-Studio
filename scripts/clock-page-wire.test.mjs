// guards: src/control/matchClockPageJs.ts, src/control/matchClockWire.ts
//
// THE EXPORTED PAGES' CLOCK IS THE WIRE'S CLOCK (#1887). The standalone control panel and the
// production controller cannot import the wire, so they carry a vanilla copy of its decision
// (`clockAfterUpdate`, `clockRowStep`, `clockHeldBefore` in MATCH_CLOCK_PAGE_JS). This runs that copy
// against the TS (`clockValueAfterUpdate`, `clockRowEffect`, `clockHeldBeforeRow`) over every clock kind, every row kind and every held
// shape, so the two cannot drift: an operator switching between the hosted dashboard and an
// exported page must get the same clock.
//
//   node --test scripts/clock-page-wire.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATCH_CLOCK_PAGE_JS } from '../src/control/matchClockPageJs.ts';
import { clockHeldBeforeRow, clockRowEffect, clockValueAfterRow, clockValueAfterUpdate, declaredClocksEffect, noClockValue, pressBeside } from '../src/control/matchClockWire.ts';

const page = new Function(`${MATCH_CLOCK_PAGE_JS}\nreturn { clockAfterUpdate, clockRowStep, clockHeldBefore, clockVerbRows, clockOwnTime, noClockValue };`)();

const IMPORTED = { start: 'clock_start', stop: 'clock_pause', reset: 'clock_reset' };
const CLOCKS = {
  native: { field: 'f5', countsDown: false, seed: '0:00', resetTo: '0:00' },
  // A scorebug whose Interval and Full time stop the clock too (#4114).
  nativeHolds: { field: 'f5', countsDown: false, seed: '0:00', resetTo: '0:00', holds: ['final', 'interval'] },
  // A scoreboard whose Next period takes the clock back to its start (#4346).
  nativeResets: { field: 'f5', countsDown: true, seed: '10:00', resetTo: '10:00', resets: ['nextPeriod'] },
  // A clock that declares its own events (#769), one of them shared with the match clock.
  declared: { field: 'f7', countsDown: true, seed: '0:24', resetTo: '0:24', on: { start: ['shotStart', 'shotNew'], stop: ['shotStop', 'clockStop'], reset: ['shotReset', 'shotNew'] } },
  nativeDown: { field: 'f5', countsDown: true, seed: '45:00', resetTo: '45:00' },
  // Clocks that count up and stop by themselves (#4737), the match clock and a further one.
  nativeStops: { field: 'f5', countsDown: false, stopsAt: 1200, seed: '0:00', resetTo: '0:00', holds: ['final', 'interval'] },
  declaredStops: { field: 'f7', countsDown: false, stopsAt: 27, seed: '0:00', resetTo: '0:00', on: { start: ['shotStart', 'shotNew'], stop: ['shotStop', 'clockStop'], reset: ['shotReset', 'shotNew'] } },
  importedUp: { field: 'f2', countsDown: false, seed: '0:00', resetTo: '0:00', events: IMPORTED, startsOnTake: false },
  duration: { field: 'f2', countsDown: true, seed: '0:30', resetTo: '0:30', events: IMPORTED, startsOnTake: true },
  target: { field: 'f2', countsDown: true, seed: '5:00@1800000000000', resetTo: '5:00@1800000000000', events: IMPORTED, fixedInstant: true },
};
const T = 1_800_000_000_000;
const HELD = [
  undefined, '0:30', '0:25', '1:10', '45:00@1799999000000',
  '0:30@1799990000000/0:30/0:30', '0:30@1799999990500/0:30/0:30', '0:00@1799999990500/0:00/0:00', '0:18@/0:30/0:25', '0:18@p700/0:30/0:25', '0:18@out/0:30/0:30', '0:25@0/0:30/0:25',
  `0:25@0z${T + 1}/0:30/0:25`, `0:25@0z${T}/0:30/0:25`,
  '0:30@/0:30', '5:00@1800000000000', 'junk@x/y/z/w',
];
const ROWS = [
  { t: 'play' }, { t: 'stop' }, { t: 'next' },
  ...['clockStart', 'clockStop', 'clockReset', 'clock_start', 'clock_pause', 'clock_reset', 'goal', 'interval', 'final', 'nextPeriod', 'shotStart', 'shotStop', 'shotReset', 'shotNew'].map((event) => ({ t: 'event', event })),
  { t: 'event', event: 'nextPeriod', payload: { f5: '5:00' } }, { t: 'event', event: 'nextPeriod', payload: { f6: '2' } },
];
const INCOMING = ['0:00', '20:00', '25:00', '0:30', '0:25', '0:18', '1:10', '0:30@1800000005000', '0:20@/0:30/0:20'];

test('an off-air duration Take counts the field even after the same value was an on-air correction (#1884)', () => {
  const held = '0:24@out/0:05/0:30';
  const updated = clockValueAfterUpdate(held, '0:30');
  assert.equal(updated, '0:30@out/0:30/0:30', 'off air a resend is the field length too');
  assert.equal(page.clockAfterUpdate(held, '0:30'), updated);
  const reset = { value: '0:30@out/0:30/0:30', when: 'after' };
  assert.deepEqual(clockRowEffect({ msg: { t: 'event', event: 'clock_reset' } }, CLOCKS.duration, updated, T), reset);
  assert.deepEqual(page.clockRowStep(CLOCKS.duration, { t: 'event', event: 'clock_reset' }, updated, T), reset);
  const expected = { value: `0:30@${T}/0:30/0:30`, when: 'before' };
  assert.deepEqual(clockRowEffect({ msg: { t: 'play' } }, CLOCKS.duration, held, T), expected);
  assert.deepEqual(page.clockRowStep(CLOCKS.duration, { t: 'play' }, held, T), expected);
  for (const slot of ['', String(T - 5000)]) {
    const onAir = `0:24@${slot}/0:05/0:30`;
    assert.equal(clockRowEffect({ msg: { t: 'event', event: 'clock_reset' } }, CLOCKS.duration, onAir, T).value, '0:05@/0:05/0:30');
    assert.equal(clockRowEffect({ msg: { t: 'play' } }, CLOCKS.duration, onAir, T).value, `0:05@${T}/0:05/0:30`, 'a re-Take on air retains the current take length');
  }
});

test('a box that sets a clock is empty for the exported pages exactly when it is in Studio (#4579)', () => {
  for (const [typed, none] of [['', true], [' ', true], [':', true], ['-', true], ['0', false], ['45:00', false], [':30', false], ['-5', false]]) {
    assert.equal(noClockValue(typed), none, typed);
    assert.equal(page.noClockValue(typed), none, typed);
  }
});

test('the exported pages fold an Update into the clock exactly as the wire does', () => {
  let cases = 0;
  for (const held of HELD) {
    for (const incoming of INCOMING) {
      for (const stopsAt of [undefined, 27, 1200]) {
        assert.equal(page.clockAfterUpdate(held, incoming, stopsAt), clockValueAfterUpdate(held, incoming, stopsAt), `${held} <- ${incoming}, stop ${stopsAt}`);
        cases += 1;
      }
    }
  }
  assert.equal(cases, HELD.length * INCOMING.length * 3);
});

test('the exported pages read every row as the same clock move as the wire', () => {
  let moved = 0;
  for (const [name, clock] of Object.entries(CLOCKS)) {
    for (const held of HELD) {
      const rows = [...ROWS, ...INCOMING.map((v) => ({ t: 'update', data: { [clock.field]: clockValueAfterUpdate(held, v, clock.stopsAt) } }))];
      for (const msg of rows) {
        // An update's effect reads the value it has just written, as the renderer's does.
        const wireHeld = msg.t === 'update' ? msg.data[clock.field] : held;
        const want = clockRowEffect({ msg }, clock, wireHeld, T);
        assert.deepEqual(page.clockRowStep(clock, msg, wireHeld, T), want, `${name}: ${JSON.stringify(msg)} over ${held}`);
        if (want) moved += 1;
      }
    }
  }
  // The table reaches the moves, not only the nulls: every clock kind moves somewhere.
  assert.ok(moved > 100, `only ${moved} rows moved a clock`);
});

test('Interval and Full time hold a running clock that they stop, and move no other (#4114)', () => {
  const running = `0:00@${T - 60_000}/0:00/0:00`;
  const step = (clock, event, held) => {
    const want = clockRowEffect({ msg: { t: 'event', event } }, clock, held, T);
    assert.deepEqual(page.clockRowStep(clock, { t: 'event', event }, held, T), want);
    return want;
  };
  for (const event of ['interval', 'final']) {
    assert.deepEqual(step(CLOCKS.nativeHolds, event, running), { value: '1:00@/0:00/0:00', when: 'after', press: 'clockStop' });
    assert.equal(step(CLOCKS.nativeHolds, event, '1:00@/0:00/0:00'), null, 'already held');
    assert.equal(step(CLOCKS.native, event, running), null, 'a graphic whose clock runs through it');
  }
});

test('a declared clock answers to its own events, alone or beside the match clock (#769)', () => {
  const { declared: shot, nativeHolds: match } = CLOCKS;
  const held = { f5: `0:00@${T - 60_000}/0:00/0:00`, f7: `0:24@${T - 5_000}/0:24/0:24` };
  // Both sides give the same rows: the page its list, the wire the values around the row.
  const press = (event, values = held) => {
    const msg = { t: 'event', event };
    const page1 = page.clockVerbRows([match, shot], msg, (field) => values[field], T);
    const own = clockRowEffect({ msg }, match, values.f5, T);
    const more = declaredClocksEffect({ msg }, [shot], values, T, own?.press);
    const want = { ...(own ? { f5: own.value } : {}), ...more?.before, ...more?.after };
    assert.deepEqual(page1.values, want, event);
    return { values: want, sent: page1.rows };
  };
  assert.deepEqual(press('shotStop').values, { f7: '0:19@/0:24/0:24' }, 'its own Stop leaves the match clock running');
  assert.deepEqual(press('clockStop').values, { f5: '1:00@/0:00/0:00', f7: '0:19@/0:24/0:24' });
  assert.deepEqual(press('shotReset').values, { f7: '0:24@/0:24/0:24' });
  assert.deepEqual(press('shotNew').values, { f7: `0:24@${T}/0:24/0:24` }, 'back to its start, and running');
  assert.deepEqual(press('shotNew').sent.map((m) => m.t), ['update', 'event'], 'the origin goes before the press');
  assert.deepEqual(press('clockStart', { ...held, f7: '0:19@/0:24/0:24' }).values, { f5: `1:00@${T}/0:00/0:00` }, 'a start it does not name');
  // Interval has the match clock's own Stop sent with it, which the shot clock hears.
  const interval = press('interval');
  assert.deepEqual(interval.values, { f5: '1:00@/0:00/0:00', f7: '0:19@/0:24/0:24' });
  assert.deepEqual(interval.sent.map((m) => m.event ?? m.data), ['interval', 'clockStop', interval.values]);
  assert.deepEqual(press('goal'), { values: {}, sent: [{ t: 'event', event: 'goal' }] });
});

test('a time typed into a running clock runs on from its press on the exported pages, as the wire says (#4406)', () => {
  const match = CLOCKS.nativeDown;
  const shot = { ...CLOCKS.declared, on: { ...CLOCKS.declared.on, start: ['shotStart', 'clockStart'] } };
  const held = { f5: `10:00@${T - 10_000}/45:00/10:00`, f7: '0:19@/0:24/0:24' };
  const update = (clocks, data, stands = held) => {
    const msg = { t: 'update', data };
    const got = page.clockVerbRows(clocks, msg, (field) => stands[field], T);
    // The wire's own decision: the Update folded into what it holds, then what the row does.
    const folded = { ...stands, ...data };
    for (const { field } of clocks) if (data[field] !== undefined) folded[field] = clockValueAfterUpdate(stands[field], data[field]);
    const own = clockRowEffect({ msg }, clocks[0], folded.f5, T);
    const press = pressBeside(msg, own, clocks.slice(1));
    const more = clocks.length > 1 ? declaredClocksEffect({ msg }, clocks.slice(1), folded, T, press) : null;
    const want = { ...folded, ...(own ? { f5: own.value } : {}), ...more?.before, ...more?.after };
    assert.deepEqual({ ...stands, ...data, ...got.values }, { ...data, ...want });
    assert.equal(got.rows.find((m) => m.t === 'event')?.event, press);
    assert.deepEqual(msg.data, data, 'the row handed in is left as it was');
    return got;
  };
  const typed = update([match], { f1: '2', f5: '5:00' });
  assert.equal(typed.values.f5, `5:00@${T}/45:00/5:00`);
  assert.deepEqual(typed.rows.map((m) => m.event ?? m.data), [{ f1: '2', f5: `5:00@0z${T + 590_000}/45:00/5:00` }, 'clockStart', typed.values]);
  assert.equal(typed.row, typed.rows[0]);
  // The Stop a minute later banks the time on screen, not the time typed.
  const stop = page.clockVerbRows([match], { t: 'event', event: 'clockStop' }, () => typed.values.f5, T + 60_000);
  assert.equal(stop.values.f5, '4:00@/45:00/5:00');
  // The same time once more, with a score, moves nothing.
  assert.deepEqual(update([match], { f1: '3', f5: '5:00' }, typed.values).rows, [{ t: 'update', data: { f1: '3', f5: typed.values.f5 } }]);
  // Typed into the box, which shows the time a Stop banked, the time last sent is an edit.
  const byHand = (stands, time) => page.clockVerbRows([match], { t: 'update', data: { f5: time } }, () => stands, T).values.f5;
  assert.equal(byHand('9:32@p200/45:00/10:00', '10:00'), '10:00@/45:00/10:00');
  assert.equal(byHand(`9:32@${T - 5_000}/45:00/10:00`, '10:00'), `10:00@${T}/45:00/10:00`);
  assert.equal(byHand('9:32@p200/45:00/10:00', '9:32'), '9:32@p200/45:00/10:00', 'the time in the box moves nothing');
  // Beside a held shot clock that starts with the match clock, no Start is sent; its own time takes a correction.
  assert.deepEqual(update([match, shot], { f5: '5:00' }).values, { f5: `5:00@${T}/45:00/5:00` });
  assert.deepEqual(update([match, shot], { f7: '0:14' }, { ...held, f7: `0:24@${T - 5_000}/0:24/0:24` }).values, { f7: `0:14@${T}/0:24/0:14` });
  // Nothing sent yet, or an Update with no clock in it: the row goes as it is.
  assert.deepEqual(update([match], { f5: '10:00' }, {}).values, {});
  assert.deepEqual(update([match], { f1: '4' }).rows, [{ t: 'update', data: { f1: '4' } }]);
});

// ── A CLOCK FOR ONE COMPETITOR AFTER ANOTHER (`newRun`, #4861, #5123): the page's Take names its cue. ──
const RUNS = {
  up: { field: 'f1', countsDown: false, seed: '0:00', resetTo: '0:00', newRun: true },
  upStops: { field: 'f1', countsDown: false, stopsAt: 10, seed: '0:00', resetTo: '0:00', newRun: true },
  down: { field: 'f1', countsDown: true, seed: '0:30', resetTo: '0:30', newRun: true },
};
/** One clock on the page: what it sends, folded into what it holds, as fieldClocked keeps it. */
const pageClock = (clock, held) => {
  const p = {
    held, sent: [],
    send(msg, at, run) {
      const step = page.clockVerbRows([clock], msg, () => p.held, at, () => p.held, run);
      p.sent = step.rows;
      for (const row of step.rows) p.held = (row.data ?? {})[clock.field] ?? p.held;
      return p.held;
    },
    take: (run, at, time = clock.seed) => p.send({ t: 'update', data: { [clock.field]: time } }, at, run),
    press: (event, at) => p.send({ t: 'event', event }, at),
  };
  return p;
};
const MARKED = (time) => [
  undefined, `${time}@/${time}/${time}~a`, `${time}@p400/${time}/${time}~a`, `${time}@${T - 5_000}/${time}/${time}~a`,
  `${time}@${T - 30_000}/${time}/${time}~a`, `${time}@${T - 90_000}/${time}/${time}~a`, `0:00@${T - 90_000}/${time}/0:00~a`,
];

test('a Take on an exported page starts such a clock over exactly when the wire does (#5123)', () => {
  let over = 0;
  for (const [name, clock] of Object.entries(RUNS)) {
    for (const held of MARKED(clock.seed)) {
      for (const run of ['a', 'b']) {
        for (const time of [clock.seed, '0:45']) {
          const msg = { t: 'update', data: { f1: time }, run };
          const folded = clockValueAfterRow(clock, held, time, { msg, created_at: new Date(T).toISOString() }, T);
          const effect = clockRowEffect({ msg: { ...msg, data: { f1: folded } } }, clock, folded, T);
          const p = pageClock(clock, held);
          assert.equal(p.take(run, T, time), effect?.value ?? folded, `${name}: ${held} <- ${time} for ${run}`);
          assert.equal(p.sent.find((m) => m.t === 'event')?.event, effect?.press);
          if (run === 'b' && held?.includes(String(T - 90_000)) && clock !== RUNS.up) over += 1;
        }
      }
    }
  }
  assert.equal(over, 8);
});

test('the next cue after an end waits at its own time, and the same cue keeps the end (#5123)', () => {
  const p = pageClock(RUNS.down);
  assert.equal(p.take('a', T), '0:30@/0:30/0:30~a');
  p.press('clockStart', T);
  const ended = p.held;
  assert.equal(p.take('a', T + 40_000), ended, 'the same cue again');
  assert.equal(p.send({ t: 'update', data: { f1: '0:30' } }, T + 41_000), ended, 'an Update never starts it over');
  assert.equal(p.take('b', T + 42_000), '0:30@/0:30/0:30~b');
  assert.deepEqual(p.sent.map((m) => m.event ?? m.data.f1), [`0:30@0z${T + 30_000}/0:30/0:30~b`, 'clockStop', '0:30@/0:30/0:30~b']);
  p.press('clockStart', T + 50_000);
  assert.equal(p.take('a', T + 79_999), `0:30@${T + 50_000}/0:30/0:30~a`, 'just before the end it runs on, under the cue taken');
  assert.equal(p.take('a', T + 81_000), `0:30@${T + 50_000}/0:30/0:30~a`);
  // Start again at 0:00 has nothing left to run.
  p.press('clockStart', T + 85_000);
  assert.equal(p.held, `0:00@${T + 85_000}/0:30/0:30~a`);
  assert.equal(p.take('b', T + 86_000), '0:30@/0:30/0:30~b');
});

test('Reset and an equal time move the clock to the next cue, whose end is then its own (#5123)', () => {
  const p = pageClock(RUNS.down);
  p.take('a', T);
  p.press('clockStart', T);
  p.press('clockReset', T + 5_000);
  assert.equal(p.take('b', T + 6_000), '0:30@/0:30/0:30~b');
  p.press('clockStart', T + 7_000);
  const ended = p.held;
  assert.equal(p.take('b', T + 60_000), ended);
  // Stopped and started again: its own time is the one its box shows.
  p.take('a', T + 61_000);
  p.press('clockStart', T + 62_000);
  p.press('clockStop', T + 74_000);
  assert.equal(p.held, '0:18@/0:30/0:30~a');
  p.press('clockStart', T + 75_000);
  assert.equal(p.take('a', T + 95_000, '0:18'), `0:18@${T + 75_000}/0:30/0:30~a`);
  assert.equal(p.take('b', T + 96_000), '0:30@/0:30/0:30~b');
});

test('a value with no cue in it, and a clock without the attribute, move as before (#5123)', () => {
  const old = pageClock(RUNS.down, `0:30@${T - 60_000}/0:30/0:30`);
  assert.equal(old.take('b', T), `0:30@${T - 60_000}/0:30/0:30~b`, 'the end stays, and is this cue\'s from now on');
  assert.equal(old.take('a', T + 1), '0:30@/0:30/0:30~a');
  const match = { ...RUNS.down, newRun: undefined };
  for (const held of [undefined, '0:18@p700/0:30/0:30', `0:30@${T - 5_000}/0:30/0:30`, `0:30@${T - 60_000}/0:30/0:30`]) {
    for (const time of ['0:30', '0:45', '0:18']) {
      const as = (run) => page.clockVerbRows([match], { t: 'update', data: { f1: time } }, () => held, T, undefined, run);
      assert.deepEqual(as('b'), as(undefined), `${held} <- ${time}`);
    }
  }
});

test('beside a match clock that ended, only the clock that carries the attribute starts over (#5123)', () => {
  const match = { field: 'f5', countsDown: true, seed: '0:10', resetTo: '0:10' };
  const on = { start: ['go'], stop: ['clockStop'], reset: [] };
  const [pen, plain] = [{ field: 'f6', countsDown: true, seed: '2:00', resetTo: '2:00', newRun: true, on }, { field: 'f7', countsDown: true, seed: '2:00', resetTo: '2:00', on }];
  const held = { f5: `0:10@${T}/0:10/0:10`, f6: `2:00@${T}/2:00/2:00~a`, f7: `2:00@${T}/2:00/2:00` };
  const take = (run) => {
    const step = page.clockVerbRows([match, pen, plain], { t: 'update', data: { f5: '0:10', f6: '2:00', f7: '2:00' } }, (f) => held[f], T + 20_000, undefined, run);
    return { ...held, ...step.values };
  };
  assert.deepEqual(take('b'), { ...held, f6: '2:00@/2:00/2:00~b', f7: '1:50@/2:00/2:00' });
  assert.deepEqual(take('a'), { ...held, f6: '1:50@/2:00/2:00~a', f7: '1:50@/2:00/2:00' });
  const own = (at, run) => page.clockOwnTime(pen, [match, pen, plain], (f) => held[f], '2:00', run, at);
  assert.equal(own(T + 20_000, 'b'), '2:00@/2:00/2:00~b', 'PREVIEW of another cue');
  assert.equal(own(T + 9_000, 'b'), null, 'still running');
  assert.equal(own(T + 20_000, 'a'), null, 'its own cue');
});

test('an event that resets the clock takes the next Update with it (#4346)', () => {
  const clock = CLOCKS.nativeResets;
  const step = (msg, held) => {
    const want = clockRowEffect({ msg }, clock, held, T);
    assert.deepEqual(page.clockRowStep(clock, msg, held, T), want);
    return want;
  };
  const next = { t: 'event', event: 'nextPeriod', payload: { f6: '2' } };
  for (const held of ['9:57@p300/10:00/10:00', `9:57@${T - 60_000}/10:00/10:00`]) {
    const after = step(next, held);
    assert.deepEqual(after, { value: '10:00@/10:00/10:00', when: 'after' });
    assert.equal(clockValueAfterUpdate(after.value, '10:00'), after.value, 'a team name sent with the old time in the cue moves nothing');
  }
  assert.equal(step({ t: 'event', event: 'nextPeriod', payload: { f5: '5:00' } }, '5:00').value, '10:00@/10:00/5:00', 'the graphic resets over a time the event carries');
});

test('a time typed after a countdown ran out waits for Start (#4175)', () => {
  const typed = (clock, held, at) => {
    const value = clockValueAfterUpdate(held, '5:00');
    assert.equal(page.clockAfterUpdate(held, '5:00'), value);
    const msg = { t: 'update', data: { [clock.field]: value } };
    const want = clockRowEffect({ msg }, clock, value, at);
    assert.deepEqual(page.clockRowStep(clock, msg, value, at), want);
    return want;
  };
  const held = `0:06@${T}/45:00/45:00`;
  const waits = { value: '5:00@/45:00/5:00', when: 'after', press: 'clockStop' };
  assert.deepEqual(typed(CLOCKS.nativeDown, held, T + 6000), waits, 'on the instant it reaches zero');
  assert.deepEqual(typed(CLOCKS.nativeDown, held, T + 600_000), waits);
  assert.deepEqual(typed(CLOCKS.nativeDown, held, T + 5999), { value: `5:00@${T + 5999}/45:00/5:00`, when: 'after', press: 'clockStart' }, 'before it, a correction runs on, on an output that saw it run out too');
  assert.deepEqual(typed(CLOCKS.duration, `0:06@${T}/0:30/0:30`, T + 6000), { value: '5:00@/0:30/5:00', when: 'after', press: 'clock_pause' });
  assert.deepEqual(typed(CLOCKS.native, `0:06@${T}/0:00/0:06`, T + 600_000), { value: `5:00@${T + 600_000}/0:00/5:00`, when: 'after' }, 'a clock counting up never runs out');
});

test('a stop keeps the part of a second already run, and the next start runs on from it (#4112)', () => {
  const event = (clock, name, held, now) => {
    const want = clockRowEffect({ msg: { t: 'event', event: name } }, clock, held, now);
    assert.deepEqual(page.clockRowStep(clock, { t: 'event', event: name }, held, now), want);
    return want.value;
  };
  const up = CLOCKS.native;
  const held = event(up, 'clockStop', `0:00@${T}/0:00/0:00`, T + 65_700);
  assert.equal(held, '1:05@p700/0:00/0:00');
  assert.equal(event(up, 'clockStop', held, T + 90_000), held, 'a second Stop moves nothing');
  assert.equal(clockValueAfterUpdate(held, '0:00'), held, 'a score resends the time the cue was typed with');
  assert.equal(clockValueAfterUpdate(held, '1:20'), '1:20@/0:00/1:20', 'a typed time starts on its own second');
  assert.equal(event(up, 'clockStart', held, T + 100_000), `1:05@${T + 99_300}/0:00/0:00`);
  assert.equal(event(up, 'clockStart', `0:00@${T}/0:00/0:00`, T + 65_700), `1:05@${T + 65_000}/0:00/0:00`, 'a Start while it runs moves nothing');
  assert.equal(event(up, 'clockReset', held, T), '0:00@/0:00/0:00');
  const down = CLOCKS.nativeDown;
  assert.equal(event(down, 'clockStop', `45:00@${T}/45:00/45:00`, T + 65_700), '43:55@p700/45:00/45:00');
  assert.equal(event(down, 'clockStop', `0:05@${T}/45:00/45:00`, T + 65_700), '0:00@/45:00/45:00', 'run out: nothing is left to keep');
});

test('the exported pages read a duration never taken as the wire does (#2117)', () => {
  for (const [name, clock] of Object.entries(CLOCKS)) {
    for (const held of HELD) {
      for (const onAir of [false, true]) {
        assert.equal(page.clockHeldBefore(clock, held, onAir), clockHeldBeforeRow(clock, held, onAir), `${name}: ${held} on air ${onAir}`);
      }
    }
  }
  // The issue's sequence on a page: 0:50 typed and not sent, Reset, then the Take with the field.
  const clock = CLOCKS.duration;
  let held = page.clockHeldBefore(clock, undefined, false);
  assert.equal(held, '0:30@out/0:30/0:30', 'never sent, off air: the start time, off air');
  held = page.clockRowStep(clock, { t: 'event', event: 'clock_reset' }, held, T).value;
  held = page.clockAfterUpdate(page.clockHeldBefore(clock, held, false), '0:50');
  assert.equal(page.clockRowStep(clock, { t: 'play' }, held, T).value, `0:50@${T}/0:50/0:50`, 'the Take counts the typed length');
});

// THE EXPORTED PAGES' CLOCK ON A SHARED RELAY (clockFollower, #1887). Both pages follow the relay
// log's clock rows, which every relay-driven output follows too. The rules, one per case:
//  R1 its own row coming back confirms it; R2 another page's row, with nothing of its own out, is the
//  clock; R3 a row before its own pending send is older than that press; R4 a send the relay refuses
//  goes back to the last confirmed clock; R5 ... or to the newer row another page sent meanwhile;
//  R6 two overlapping sends both refused go back to the confirmed clock, never to the first refused
//  one; R7 a send not back within 7 s counts as lost; R8 a later send coming back stands over an
//  earlier refused one; R9 an earlier send coming back after a later one was refused is the clock.
const clockTime = { now: 1_800_000_000_000 };
const follower = new Function('Date', `${MATCH_CLOCK_PAGE_JS}\nreturn clockFollower;`)({ now: () => clockTime.now });
const RUN = '0:30@1800000000000/0:30/0:30';
const A = '0:10@1800000001000/0:30/0:10';
const B = '0:05@1800000002000/0:30/0:05';
const OTHER = '0:20@1800000003000/0:30/0:20';

test('a page sharing a relay keeps the clock the relay confirms, whatever happens to its own sends', () => {
  const at = (f) => ({ held: f.held, confirmed: f.confirmed });
  let f = follower(undefined);
  f.row(RUN);
  assert.deepEqual(at(f), { held: RUN, confirmed: RUN }, 'R2');
  f.held = A; f.sent(A); f.row(A);
  assert.deepEqual(at(f), { held: A, confirmed: A }, 'R1');

  f = follower(RUN);
  f.held = A; f.sent(A); f.row(OTHER);
  assert.equal(f.held, A, 'R3: a row before its own pending send moves nothing yet');
  f.row(A);
  assert.deepEqual(at(f), { held: A, confirmed: A }, 'R3: its own row confirms it, the older row is gone');

  f = follower(RUN);
  f.held = A; const refuseA = f.sent(A);
  refuseA();
  assert.deepEqual(at(f), { held: RUN, confirmed: RUN }, 'R4');

  f = follower(RUN);
  f.held = A; const refuseA2 = f.sent(A); f.row(OTHER);
  refuseA2();
  assert.deepEqual(at(f), { held: OTHER, confirmed: OTHER }, 'R5');

  f = follower(RUN);
  f.held = A; const r1 = f.sent(A);
  f.held = B; const r2 = f.sent(B);
  r1();
  assert.equal(f.held, B, 'R6: the newer send still out stands');
  r2();
  assert.deepEqual(at(f), { held: RUN, confirmed: RUN }, 'R6: both refused, the confirmed clock');

  f = follower(RUN);
  f.held = A; f.sent(A);
  clockTime.now += 6_000; f.settle(null);
  assert.equal(f.held, A, 'R7: within its window it still stands');
  clockTime.now += 2_000; f.settle(null);
  assert.deepEqual(at(f), { held: RUN, confirmed: RUN }, 'R7: past it, the confirmed clock');

  f = follower(RUN);
  f.held = A; const r3 = f.sent(A);
  f.held = B; f.sent(B);
  r3(); f.row(B);
  assert.deepEqual(at(f), { held: B, confirmed: B }, 'R8');

  f = follower(RUN);
  f.held = A; f.sent(A);
  f.held = B; const r4 = f.sent(B);
  r4();
  assert.equal(f.held, B, 'R9: the earlier send is still out');
  f.row(A);
  assert.deepEqual(at(f), { held: A, confirmed: A }, 'R9');
});
