// guards: src/control/airSince.ts, src/control/selfClear.ts
//
// HOW LONG A GRAPHIC HAS BEEN ON AIR (#4925): which rows of the log say it, which never do, when nothing is
// said, and the server's clock as this page hears it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServerClock, sinceForgotten, sinceHeard, sinceRead, sinceUnknown, takenAt } from '../src/control/airSince.ts';
import { NO_AIR } from '../src/control/playoutSession.ts';
import { withLiveCue } from '../src/control/liveCue.ts';
import { markerKnown, markersFailed, monitorSaid, outputsPresent, rowSeen } from '../src/control/selfClear.ts';

const NONE = new Map();
const T = Date.parse('2026-12-28T20:00:00.000Z');
const cue = (name, at, extra = {}) => ({ graphic: 'Strap', msg: { t: 'cue', cue: name, ...extra }, created_at: new Date(T + at * 1000).toISOString() });
const up = (air, name) => ({ ...air, liveCue: withLiveCue(air.liveCue, 'Strap', name) });
/** Seconds after T the graphic was taken, or null when that is not known. */
const said = (air) => {
  const at = takenAt(air.since, air.liveCue, air.selfClear?.waits).get('Strap');
  return at === undefined ? null : (at - T) / 1000;
};

test('the newest Take of the cue on air says it, in whatever order the rows are heard', () => {
  let air = up(sinceRead(NO_AIR, [cue('anna', 1), cue(null, 5), cue('anna', 9)], NONE), 'anna');
  assert.equal(said(air), 9);
  // A Re-take starts again.
  air = sinceHeard(air, cue('anna', 20));
  assert.equal(said(air), 20);
  // A read answered late changes nothing.
  assert.equal(sinceRead(air, [cue('anna', 9)], NONE), air);
  // The row names another cue than the page draws, or an Out.
  assert.equal(said(sinceHeard(air, cue('ben', 30))), null);
  assert.equal(said(sinceHeard(air, cue(null, 30))), null);
  assert.equal(said(up(sinceHeard(air, cue('ben', 30)), 'ben')), 30);
});

test('a timed cue that airs, holds, resumes or ends writes no Take', () => {
  const air = up(sinceHeard(NO_AIR, cue('anna', 1)), 'anna');
  for (const op of ['aired', 'hold', 'resume', 'cancel', 'fire', 'late']) assert.equal(sinceHeard(air, cue('anna', 50, { arm: { op } })), air, op);
  assert.equal(sinceRead(NO_AIR, [cue('anna', 50, { arm: { op: 'hold' } })], NONE), NO_AIR);
  // The Take of a timed cue is one all the same.
  assert.equal(said(sinceHeard(air, cue('anna', 60, { auto: { after: 5 } }))), 60);
});

test('nothing is said without a time, or of a row that is no marker', () => {
  const air = up(NO_AIR, 'anna');
  assert.equal(sinceHeard(air, { graphic: 'Strap', msg: { t: 'cue', cue: 'anna' } }), air);
  assert.equal(sinceHeard(air, { ...cue('anna', 1), msg: { t: 'play' } }), air);
  assert.deepEqual(sinceUnknown(air), ['Strap']);
  assert.deepEqual(sinceUnknown(sinceHeard(air, cue('anna', 1))), []);
  assert.deepEqual(sinceUnknown(up(air, null)), [], 'nothing is on air');
  assert.equal(sinceForgotten(sinceHeard(air, cue('anna', 1))).since, undefined);
});

test('Out and Take again: no time until the Take\'s own row is back, and the old one when the press failed', () => {
  const old = up(sinceHeard(NO_AIR, cue('anna', 1)), 'anna');
  const pressed = markerKnown(old, 'Strap', 'o1');
  assert.equal(said(pressed), null);
  const row = cue('anna', 40, { oid: 'o1' });
  assert.equal(said(sinceHeard(rowSeen(pressed, { ...row, seq: 9 }, new Map()), row)), 40);
  assert.equal(said(markersFailed(pressed, [{ graphic: 'Strap', oid: 'o1' }])), 1);
});

test('a graphic that took itself off has no time until its next Take, also when it is reported up again', () => {
  const specs = new Map([['Strap', { group: 'main', off: 'off' }]]);
  const at = (state) => ({ groups: { main: state } });
  let air = outputsPresent(up(sinceHeard(NO_AIR, cue('anna', 1)), 'anna'), []);
  air = monitorSaid(monitorSaid(air, 'Strap', at('on'), specs), 'Strap', at('off'), specs);
  assert.equal(air.liveCue.Strap ?? null, null);
  air = monitorSaid(air, 'Strap', at('on'), specs);
  assert.equal(air.liveCue.Strap, 'anna', 'up again');
  assert.equal(said(air), null);
  assert.equal(sinceRead(air, [cue('anna', 1)], specs), air, 'what the log said before is not since when');
  assert.deepEqual(sinceUnknown(air), []);
  assert.equal(said(sinceHeard(air, cue('anna', 70))), 70);
  // A page opened later finds that in the log: a report that had it off after its Take.
  const live = (state, s) => ({ graphic: 'Strap', msg: { t: 'live', state: at(state) }, created_at: cue('x', s).created_at });
  const opened = (rows) => up(sinceRead(NO_AIR, rows, specs), 'anna');
  const before = [live('off', 0), cue('anna', 1), live('on', 2)];
  assert.equal(said(opened(before)), 1);
  assert.equal(said(opened([...before, live('off', 9), live('on', 12)])), null);
  assert.equal(said(opened([...before, live('off', 9), cue('anna', 20)])), 20);
  // A hand-written card with no state machine says it by itself (#4860).
  const told = (shown) => ({ graphic: 'Strap', msg: { t: 'live', state: { shown } }, created_at: new Date(T).toISOString() });
  assert.equal(said(up(sinceRead(NO_AIR, [cue('anna', 1), told(true)], NONE), 'anna')), 1);
  assert.equal(said(up(sinceRead(NO_AIR, [cue('anna', 1), told(false)], NONE), 'anna')), null);
});

test('the server\'s clock: the quickest row counts, a wrong computer clock does not matter, a clock set or a sleep ends it', () => {
  let mono = 1_000;
  let wall = T - 600_000;
  const pass = (ms) => { mono += ms; wall += ms; };
  const clock = createServerClock(() => mono, () => wall);
  assert.equal(clock.now(), null);
  clock.heard(NaN);
  assert.equal(clock.now(), null);
  clock.heard(T - 900);
  assert.equal(clock.now(), T - 900);
  pass(10_000);
  clock.heard(T + 9_950);
  assert.equal(clock.now(), T + 9_950, 'this one came quicker');
  pass(1_000);
  clock.heard(T + 8_000);
  assert.equal(clock.now(), T + 10_950, 'a slow one changes nothing');
  // The computer's clock is put right, ten minutes on.
  wall += 600_000;
  assert.equal(clock.now(), null);
  // What waited out the sleep comes in on waking, stamped long before.
  clock.heard(T - 20_000);
  assert.equal(clock.now(), null);
  pass(5_000);
  clock.heard(T + 15_900);
  assert.equal(clock.now(), T + 15_900);
  // It slept for an hour: the monotonic clock may stand still.
  wall += 3_600_000;
  clock.heard(T + 3_585_900);
  assert.equal(clock.now(), null, 'thirty seconds old, and nothing says so');
  pass(5_000);
  clock.heard(T + 3_620_900);
  assert.equal(clock.now(), T + 3_620_900);
});
