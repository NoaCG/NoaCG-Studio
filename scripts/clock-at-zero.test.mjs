// guards: src/control/matchClockWire.ts, src/control/airState.ts, src/control/matchClockPageJs.ts
//
// A MATCH CLOCK THAT RUNS OUT STOPS THE CLOCKS THAT STOP WITH IT (#4535). A countdown reaching 0:00
// writes no row, so the wire counted a hockey penalty on through the break and the next press put
// that time on air. Each case runs on an output's fold (rows stamped by the server), on the operator's
// own PROGRAM monitor (no server time) or on an exported page; e2e/output-debate-clock.spec.ts has one
// of them on a real output.
//
//   node --test scripts/clock-at-zero.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { programItems, restoreItems } from '../src/control/airState.ts';
import { NO_AIR } from '../src/control/playoutSession.ts';
import { MATCH_CLOCK_PAGE_JS } from '../src/control/matchClockPageJs.ts';
import { needsServerInstantAtZero } from '../src/control/matchClockWire.ts';

const page = new Function(`${MATCH_CLOCK_PAGE_JS}\nreturn { clockVerbRows };`)();

const T = 1_800_000_000_000;
const G = 'bug';
const MATCH = { field: 'f5', countsDown: true, seed: '20:00', resetTo: '20:00', resets: ['nextPeriod'] };
const PEN = { field: 'f6', countsDown: true, seed: '0:00', resetTo: '0:00', on: { start: ['clockStart'], stop: ['clockStop', 'clockReset', 'nextPeriod'], reset: [] } };
const SHOT = { field: 'f7', countsDown: true, seed: '0:24', resetTo: '0:24', on: { start: ['shotStart', 'clockStart'], stop: ['shotStop', 'clockStop'], reset: [] } };
const CUE = { f1: '0', f5: '0:12', f6: '0:20', f7: '0:24' };

const event = (name, payload) => ({ t: 'event', event: name, ...(payload ? { payload } : {}) });
const update = (data) => ({ t: 'update', data });

/** One graphic's clocks through commands, at seconds from the clock's start. The zero is at 12 s. */
function board({ match = MATCH, declared = [PEN, SHOT], cue = CUE } = {}) {
  const specs = { clocks: new Map([[G, match]]), pairs: new Map(), declared: new Map([[G, declared]]) };
  let air = NO_AIR;
  const run = (msg, now, created_at) => {
    const done = programItems(air, [{ graphic: G, msg, ...(created_at ? { created_at } : {}) }], specs, now);
    air = done.air;
    return done.out.map((i) => i.msg.event ?? i.msg.data ?? i.msg.t);
  };
  const b = {
    specs,
    /** A row an output reads: stamped at `s`, handled `late` ms after. */
    row: (msg, s, late = 200) => run(msg, T + s * 1000 + late, new Date(T + s * 1000).toISOString()),
    /** A command with no server time: a fast Update, or a press on the operator's own monitor. */
    own: (msg, s) => run(msg, T + s * 1000),
    held: (field) => (field === match.field ? air.clocks[G] : air.speaking[G]?.[field]),
    air: () => air,
  };
  b.row(update(cue), -1);
  b.row(event('clockStart'), 0);
  return b;
}
const AT_ZERO = '0:08@/0:00/0:20';

test('Next period, Stop and Reset after the zero keep the time at the zero, however late', () => {
  for (const name of ['nextPeriod', 'clockStop', 'clockReset']) {
    for (const after of [0, 0.4, 10, 600]) {
      const b = board();
      b.row(event(name), 12 + after);
      assert.equal(b.held('f6'), AT_ZERO, `${name} ${after} s after`);
    }
  }
  const b = board();
  const sent = b.row(event('nextPeriod'), 40);
  assert.deepEqual(sent[0], { f6: AT_ZERO, f7: '0:12@/0:24/0:24' }, 'the graphic gets the held times before the press');
  assert.equal(sent[1], 'nextPeriod');
  assert.equal(b.held('f5'), '20:00@/20:00/0:12', 'the match clock is reset as before');
});

test('an event that resets the match clock and is not named by the clock keeps its time too, a match time in its payload or not', () => {
  for (const payload of [undefined, { f4: '2' }, { f5: '20:00' }]) {
    const b = board();
    b.row(event('nextPeriod', payload), 40);
    assert.equal(b.held('f7'), '0:12@/0:24/0:24');
    b.row(event('clockStart'), 100);
    assert.equal(b.held('f7'), `0:12@${T + 100_000}/0:24/0:24`, 'and runs on from it in the next period');
  }
});

test('a penalty given as the first press after the zero keeps its own time', () => {
  const b = board();
  b.row(event('pen1', { f6: '2:00' }), 14);
  b.row(event('nextPeriod'), 60);
  assert.equal(b.held('f6'), '2:00@/0:00/2:00');
});

test('a Start that carries a new match time starts the clocks that start with it', () => {
  const b = board();
  b.row(event('clockStart', { f5: '20:00' }), 60);
  assert.equal(b.held('f6'), `0:08@${T + 60_000}/0:00/0:20`);
});

test('the part of a second is kept', () => {
  const b = board();
  b.row(event('clockStop'), 5.3);
  b.row(event('clockStart'), 10);
  b.row(event('nextPeriod'), 90);
  assert.equal(b.held('f6'), AT_ZERO, 'both ran the same twelve seconds');
  const c = board();
  c.row(event('shotStop'), 3);
  c.row(event('shotStart'), 4.3);
  c.row(event('nextPeriod'), 90);
  assert.equal(c.held('f7'), '0:14@p700/0:24/0:24');
});

test('a score press and a whole-cue Update after the zero neither restart nor shorten it', () => {
  const b = board();
  b.row(event('goal1'), 15);
  assert.equal(b.held('f6'), AT_ZERO);
  for (const s of [30, 31, 300]) {
    const sent = b.own(update({ ...CUE, f1: String(s) }), s);
    assert.deepEqual(sent, [{ ...CUE, f1: String(s), f5: `0:12@${T}/20:00/0:12`, f6: AT_ZERO, f7: '0:12@/0:24/0:24' }]);
  }
  // An Update alone, with nothing before it.
  const c = board();
  c.own(update({ f1: '1' }), 30);
  assert.equal(c.held('f6'), AT_ZERO);
});

test('a time typed after the zero waits for the next start, close to it or not', () => {
  for (const s of [12.05, 14, 40]) {
    for (const send of ['row', 'own']) {
      const b = board();
      b[send](update({ ...CUE, f6: '2:00' }), s);
      assert.equal(b.held('f6'), '2:00@/0:00/2:00', `${send} ${s}`);
      b.row(event('nextPeriod'), 60);
      b.row(event('clockStart'), 100);
      assert.equal(b.held('f6'), `2:00@${T + 100_000}/0:00/2:00`);
    }
  }
});

test('a new match time typed after the zero without a row time does not lose it', () => {
  for (const s of [12, 15, 40]) {
    const b = board();
    b.own(update({ ...CUE, f5: '20:00' }), s);
    assert.equal(b.held('f5'), '20:00@/20:00/20:00', 'it waits for Start (#4175)');
    b.own(event('nextPeriod'), 75);
    assert.equal(b.held('f6'), AT_ZERO, `typed at ${s}`);
  }
});

test('Start at 0:00 starts nothing, once or twice, and leaves a clock running on its own alone', () => {
  const b = board();
  b.row(event('goal1'), 14);
  b.row(event('shotStart'), 17);
  for (const s of [22, 25]) {
    const sent = b.row(event('clockStart'), s);
    assert.equal(b.held('f6'), AT_ZERO);
    assert.deepEqual(sent.at(-1), { f6: AT_ZERO }, 'told to the graphic after the press');
    assert.equal(b.held('f7'), `0:12@${T + 17_000}/0:24/0:24`);
  }
  b.row(event('goal1'), 27);
  assert.equal(b.held('f7'), `0:12@${T + 17_000}/0:24/0:24`, 'a Start at 0:00 made no new zero');
  b.row(event('nextPeriod'), 60);
  b.row(event('clockStart'), 100);
  assert.equal(b.held('f6'), `0:08@${T + 100_000}/0:00/0:20`);
});

test('a start of its own after the zero runs, and one just before it stops there, though both read the same today', () => {
  const after = board();
  after.row(event('shotStop'), 0);
  after.row(update({ ...CUE, f7: '0:20' }), 1);
  const part = (b) => { b.row(event('shotStart'), 2); b.row(event('shotStop'), 2.7); };
  part(after);
  assert.equal(after.held('f7'), '0:20@p700/0:24/0:20');
  after.row(event('shotStart'), 12.4);
  assert.equal(after.held('f7'), `0:20@${T + 12_000}/0:24/0:20`, 'stamped at the zero at the earliest');
  after.row(event('goal1'), 20);
  after.own(update({ f1: '3' }), 23);
  assert.equal(after.held('f7'), `0:20@${T + 12_000}/0:24/0:20`);
  after.row(update({ ...CUE, f7: '0:10' }), 25);
  assert.equal(after.held('f7'), `0:10@${T + 25_000}/0:24/0:10`, 'a time typed for a running clock runs on');

  const before = board();
  before.row(event('shotStop'), 0);
  before.row(event('shotStart'), 11.7);
  assert.equal(before.held('f7'), `0:24@${T + 11_700}/0:24/0:24`);
  before.row(event('goal1'), 20);
  assert.equal(before.held('f7'), '0:24@p300/0:24/0:24');
});

test('a clock that had ended, or was held, before the zero is not moved', () => {
  const b = board({ cue: { ...CUE, f6: '0:05' } });
  b.row(event('shotStop'), 4);
  b.row(event('nextPeriod'), 60);
  assert.equal(b.held('f6'), '0:00@/0:00/0:05');
  assert.equal(b.held('f7'), '0:20@/0:24/0:24');
});

test('a longer match time typed before the zero moves it, also when a fast Update overtakes it', () => {
  const plain = board();
  plain.row(update({ ...CUE, f5: '5:00' }), 11.9, 400);
  plain.row(event('goal1'), 40);
  assert.equal(plain.held('f6'), `0:20@${T}/0:00/0:20`, 'still running');
  const overtaken = board();
  overtaken.own(update({ ...CUE, f1: '1' }), 12.05);
  overtaken.row(update({ ...CUE, f5: '5:00' }), 11.9, 400);
  overtaken.row(event('clockStop'), 17);
  assert.equal(overtaken.held('f6'), '0:03@/0:00/0:20');
});

test('two outputs two seconds apart hold the same time after a score Update near the zero', () => {
  const held = [0, 2].map((ahead) => {
    const b = board();
    b.own(update({ ...CUE, f1: '1' }), 10.5 + ahead);
    b.row(event('clockStop'), 11, ahead * 1000);
    return b.held('f6');
  });
  assert.deepEqual(held, ['0:09@/0:00/0:20', '0:09@/0:00/0:20']);
});

test('a time typed for such a clock near the zero takes the slow road, and nothing else does', () => {
  const match = `0:12@${T}/20:00/0:12`;
  const slow = (msg, s, held = `0:20@${T}/0:00/0:20`, clock = PEN, over = MATCH) => needsServerInstantAtZero(over, clock, msg, match, held, T + s * 1000);
  const typed = update({ ...CUE, f6: '2:00' });
  // A time typed for a shot clock only near the zero; one for a penalty, which it can start, always (#5375).
  const shotTyped = update({ ...CUE, f7: '0:14' });
  assert.deepEqual([1, 3, 12, 21, 23].map((s) => slow(shotTyped, s, `0:24@${T}/0:24/0:24`, SHOT)), [false, true, true, true, false]);
  assert.deepEqual([1, 3, 12, 21, 23].map((s) => slow(typed, s)), [true, true, true, true, true]);
  assert.equal(slow(typed, 14, AT_ZERO), true, 'held here already, another output may not know yet');
  assert.equal(slow(update(CUE), 12), false, 'a resend');
  assert.equal(slow(update({ f1: '1' }), 12), false);
  assert.equal(slow({ t: 'play' }, 12), false);
  assert.equal(slow(typed, 12, undefined, { ...PEN, on: { ...PEN.on, stop: ['nextPeriod'] } }), false);
  assert.equal(slow(shotTyped, 12, `0:24@${T}/0:24/0:24`, SHOT, { ...MATCH, countsDown: false }), false, 'a match clock with no zero');
});

test('unchanged: a match clock counting up, a clock that does not name clockStop, an imported match clock', () => {
  const up = board({ match: { ...MATCH, countsDown: false, seed: '0:00', resetTo: '0:00' }, cue: { ...CUE, f5: '0:00' } });
  assert.equal(up.held('f6'), `0:20@${T}/0:00/0:20`, 'Start at 0:00 starts a clock counting up');
  up.row(event('goal1'), 500);
  assert.equal(up.held('f6'), `0:20@${T}/0:00/0:20`);
  const free = { ...SHOT, on: { ...SHOT.on, stop: ['shotStop'] } };
  const own = board({ declared: [free] });
  own.row(event('nextPeriod'), 20);
  assert.equal(own.held('f7'), `0:24@${T}/0:24/0:24`);
  const imported = { field: 'f5', countsDown: true, seed: '0:12', resetTo: '0:12', startsOnTake: true, events: { start: 'clock_start', stop: 'clock_pause', reset: 'clock_reset' } };
  const svg = board({ match: imported });
  svg.row(event('clock_start'), 0);
  svg.row(event('goal1'), 60);
  assert.equal(svg.held('f7'), `0:24@${T}/0:24/0:24`);
});

test('a monitor opened after the zero is put back without it, then its rows give what an open page has', () => {
  const report = { f1: '0', f5: `0:12@${T}/20:00/0:12`, f6: `0:20@${T}/0:00/0:20`, f7: `0:24@${T}/0:24/0:24` };
  const rowsOf = (rows) => rows.map(([msg, s]) => ({ graphic: G, msg, created_at: new Date(T + s * 1000).toISOString() }));
  const opened = (rows) => {
    const { specs } = board();
    const bootReplay = rowsOf(rows);
    const at = { ...NO_AIR, liveCue: { [G]: 'c1' }, reports: { [G]: { data: report, state: { groups: { main: 'onair' } } } }, bootReplay, aired: { [G]: CUE } };
    const restore = restoreItems(at, {}, specs);
    assert.ok(restore.items.length > rows.length, 'the report is put back first');
    return programItems(restore.air, restore.items, specs, T + 60_000).air;
  };
  const openAllAlong = (rows) => { const b = board(); for (const [msg, s] of rows) b.row(msg, s); return b.air(); };
  for (const rows of [
    [[update({ ...CUE, f5: '5:00' }), 7]],
    [[event('goal1'), 7], [event('nextPeriod'), 30]],
    [[event('goal1'), 7], [event('shotStart'), 20], [event('goal1'), 25]],
  ]) {
    const [a, b] = [opened(rows), openAllAlong(rows)];
    assert.deepEqual([a.clocks[G], a.speaking[G].f6, a.speaking[G].f7], [b.clocks[G], b.speaking[G].f6, b.speaking[G].f7]);
  }
  assert.equal(opened([[update({ ...CUE, f5: '5:00' }), 7]]).speaking[G].f6, `0:20@${T}/0:00/0:20`);
});

test('the exported pages decide as an output does, and an untouched box is a resend', () => {
  const clocks = [MATCH, PEN, SHOT];
  // A page keeps what clockVerbRows gives back, and the time in its boxes with it.
  const exported = () => {
    const state = { ...CUE };
    const press = (msg, s) => {
      const step = page.clockVerbRows(clocks, msg, (field) => state[field], T + s * 1000);
      Object.assign(state, msg.t === 'update' ? msg.data : {}, step.values);
      return step;
    };
    press(event('clockStart'), 0);
    return { state, press };
  };
  const scripts = [
    [[event('nextPeriod'), 40], [event('clockStart'), 100]],
    [[event('clockStop'), 22]],
    [[event('clockReset'), 22]],
    [[event('goal1'), 13], [event('clockStart'), 20], [event('clockStart'), 21], [event('nextPeriod'), 50]],
    [[event('shotStop'), 2.7], [event('shotStart'), 12.4], [event('goal1'), 20], [event('clockStart'), 22], [event('goal1'), 30]],
    [[event('shotStop'), 2], [event('shotStart'), 11.7], [event('goal1'), 20]],
    [[update({ f6: '2:00' }), 14], [event('nextPeriod'), 60]],
    [[update({ f5: '20:00' }), 15], [event('clockStart'), 75]],
    [[update({ f5: '5:00' }), 7], [event('goal1'), 30], [event('clockStop'), 40]],
  ];
  for (const script of scripts) {
    const b = board();
    const p = exported();
    for (const [msg, s] of script) {
      b.row(msg, s, 0);
      p.press(msg, s);
    }
    assert.deepEqual(['f5', 'f6', 'f7'].map((f) => p.state[f]), ['f5', 'f6', 'f7'].map(b.held), JSON.stringify(script));
  }
  // The control panel's Update carries the wire's own values, the production controller's the plain times.
  for (const plain of [false, true]) {
    const p = exported();
    for (const s of [30, 30.2]) {
      const data = Object.fromEntries(Object.entries(p.state).map(([k, v]) => [k, plain ? v.split('@')[0] : v]));
      p.press(update({ ...data, f1: '1' }), s);
      assert.equal(p.state.f6, AT_ZERO, `${plain ? 'plain' : 'stamped'} at ${s}`);
    }
  }
  // A time typed in the break and not sent yet changes nothing on air, and stays in its box.
  const wire = { f5: `0:12@${T}/20:00/0:12`, f6: `0:20@${T}/0:00/0:20`, f7: `0:24@${T}/0:24/0:24` };
  const staged = (typed, msg) => page.clockVerbRows(clocks, msg, (f) => typed[f] ?? wire[f], T + 60_000, (f) => wire[f]);
  assert.equal(staged({ f5: '20:00' }, event('nextPeriod')).values.f6, AT_ZERO);
  assert.equal(staged({ f5: '20:00' }, event('clockStart')).values.f6, `0:08@${T + 60_000}/0:00/0:20`, 'Start runs from the typed match time, as before');
  assert.equal(staged({ f7: '0:14' }, event('nextPeriod')).values.f7, '0:12@/0:24/0:24');
  assert.equal(staged({ f7: '0:14' }, event('clockStop')).values.f7, '0:14@/0:24/0:14', 'a verb takes the typed time, as before');
  // A new penalty as the first press after the zero is the button's time.
  const given = staged({ f6: '2:00' }, event('pen1', { f6: '2:00' }));
  assert.deepEqual([given.values.f6, given.stopped], ['2:00@/0:00/2:00', { f7: '0:12@/0:24/0:24' }]);
  assert.deepEqual(exported().press(event('nextPeriod'), 40).stopped, { f6: AT_ZERO, f7: '0:12@/0:24/0:24' });
});

test('Home Ice names its penalties so that they stop with the period clock', async () => {
  const { bugs } = await import('../packs/home-ice/parts/scorebug.mjs');
  const down = bugs.find((b) => b.slug === 'scorebug');
  assert.match(down.clocks.f6, /data-stop-on="clockStop /);
});
