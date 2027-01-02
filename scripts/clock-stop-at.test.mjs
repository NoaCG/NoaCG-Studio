// guards: src/control/matchClockWire.ts, src/control/airState.ts, src/control/matchClockPageJs.ts, src/control/controlPanelHtml.ts, src/templates/shared/matchClock.ts
// needs: browser
//
// A CLOCK THAT COUNTS UP AND STOPS BY ITSELF (#4737). A 20-minute period stood at 20:00 in the picture
// while the controls counted on, and the next Stop put 20:14 on air. The element now says where its
// clock stops (data-stop-at), and every reader follows it. Each case runs on an output's fold (rows
// stamped by the server) and on an exported page, or on a real graphic beside the controls.
//
//   node --test scripts/clock-stop-at.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';
import { programItems } from '../src/control/airState.ts';
import { NO_AIR } from '../src/control/playoutSession.ts';
import { MATCH_CLOCK_PAGE_JS } from '../src/control/matchClockPageJs.ts';
import { clockOriginOf, clockRowEffect, clockValueAfterUpdate, clockValueAt, needsServerInstant, needsServerInstantAtZero } from '../src/control/matchClockWire.ts';

const page = new Function(`${MATCH_CLOCK_PAGE_JS}\nreturn { clockVerbRows, clocksTypedAfterEnd, clockRanOut };`)();

const T = 1_800_000_000_000;
const G = 'bug';
const STOPS = { field: 'f5', countsDown: false, stopsAt: 1200, seed: '0:00', resetTo: '0:00', resets: ['nextPeriod'], holds: ['final'] };
const RUNS_ON = { ...STOPS, stopsAt: undefined };
const PEN = { field: 'f6', countsDown: true, seed: '0:00', resetTo: '0:00', on: { start: ['clockStart'], stop: ['clockStop', 'nextPeriod'], reset: [] } };
const SHOT = { field: 'f7', countsDown: false, stopsAt: 27, seed: '0:00', resetTo: '0:00', on: { start: ['shotStart'], stop: ['shotStop'], reset: ['shotReset'] } };
const CUE = { f1: '0', f5: '19:50', f6: '1:00', f7: '0:00' };

const clockOf = (value) => (clockOriginOf(value) === null ? 'held' : 'runs');
const event = (name, payload) => ({ t: 'event', event: name, ...(payload ? { payload } : {}) });
const update = (data) => ({ t: 'update', data });

/** One graphic's clocks as an output and as an exported page keep them, through the same commands at
 *  seconds from Start. The clock starts at 19:50, so it stops at 10 s. */
function board({ match = STOPS, declared = [PEN, SHOT], cue = CUE } = {}) {
  const specs = { clocks: new Map([[G, match]]), pairs: new Map(), declared: new Map([[G, declared]]) };
  let air = NO_AIR;
  const state = { ...cue };
  let sent = { ...cue };
  const b = {
    send(msg, s) {
      const now = T + s * 1000;
      const done = programItems(air, [{ graphic: G, msg, created_at: new Date(now).toISOString() }], specs, now + 200);
      air = done.air;
      // A page's boxes hold the wire's values, so an Update carries those with what was typed, and a
      // time a button carries is in its box before the press.
      const typed = msg.t === 'update' ? Object.fromEntries(Object.entries(msg.data).map(([k, v]) => [k, v === cue[k] && s > 0 ? state[k] : v])) : null;
      if (msg.payload) Object.assign(state, msg.payload);
      const step = page.clockVerbRows([match, ...declared], typed ? update(typed) : msg, (field) => state[field], now, (field) => sent[field]);
      Object.assign(state, typed, step.values);
      sent = { ...state };
      for (const { field } of [match, ...declared]) assert.equal(state[field], b.held(field), `the exported page's ${field} after ${JSON.stringify(msg)} at ${s}`);
      return done.out.map((i) => i.msg.event ?? i.msg.data ?? i.msg.t);
    },
    held: (field) => (field === match.field ? air.clocks[G] : air.speaking[G]?.[field]),
    reads: (s) => clockValueAt(b.held('f5'), false, T + s * 1000, match.stopsAt),
  };
  b.send(update(cue), -1);
  b.send(event('clockStart'), 0);
  return b;
}

test('the clock reads its stop from then on, and every press keeps it', () => {
  const b = board();
  assert.deepEqual([9, 9.9, 10, 24, 6000].map(b.reads), ['19:59', '19:59', '20:00', '20:00', '20:00']);
  for (const name of ['clockStop', 'final']) {
    for (const s of [10, 10.4, 24.3, 6000]) {
      const c = board();
      c.send(event(name), s);
      assert.equal(c.held('f5'), '20:00@/0:00/19:50', `${name} at ${s}`);
    }
  }
  const start = board();
  start.send(event('clockStart'), 24.3);
  assert.equal(start.reads(90), '20:00');
  start.send(event('clockStop'), 90.7);
  assert.equal(start.held('f5'), '20:00@/0:00/19:50');
});

test('before its stop the clock is the clock it was, stoppages and all', () => {
  const [b, free] = [board(), board({ match: RUNS_ON })];
  for (const [msg, s] of [[event('clockStop'), 3.7], [event('clockStart'), 8], [update({ ...CUE, f1: '1' }), 9], [event('clockStop'), 11.1]]) {
    assert.deepEqual(b.send(msg, s), free.send(msg, s));
    assert.equal(b.held('f5'), free.held('f5'));
  }
  assert.equal(b.held('f5'), '19:56@p800/0:00/19:50');
});

test('without a stop the clock runs on, as added time in soccer does', () => {
  const b = board({ match: RUNS_ON });
  assert.equal(b.reads(24.3), '20:14');
  b.send(event('clockStop'), 24.3);
  assert.equal(b.held('f5'), '20:14@p300/0:00/19:50');
});

test('a score after the stop moves nothing, and the next period starts from its start', () => {
  const b = board();
  b.send(update({ ...CUE, f1: '1' }), 24);
  assert.equal(b.reads(30), '20:00');
  b.send(event('nextPeriod'), 60);
  assert.equal(b.held('f5'), '0:00@/0:00/19:50');
  b.send(event('clockStart'), 100);
  assert.equal(b.reads(107), '0:07');
  const carried = board();
  carried.send(event('clockStart', { f5: '0:00' }), 60);
  assert.equal(carried.reads(65), '0:05', 'a Start that carries the new time runs from it');
});

test('a time typed before the stop runs on, after it waits for Start, at or past it stands', () => {
  const before = board();
  assert.deepEqual(before.send(update({ ...CUE, f5: '19:40' }), 5).filter((x) => typeof x === 'string'), [], 'its Start would move the penalty, so none is sent');
  assert.equal(before.held('f5'), `19:40@${T + 5000}/0:00/19:40`);
  const alone = board({ declared: [] });
  assert.ok(alone.send(update({ f5: '19:40' }), 5).includes('clockStart'), 'the graphic may have seen its stop before the row came');
  const after = board();
  after.send(update({ ...CUE, f5: '5:00' }), 24);
  assert.equal(after.held('f5'), '5:00@/0:00/5:00');
  after.send(event('clockStart'), 30);
  assert.equal(after.reads(33), '5:03');
  for (const typed of ['20:00', '25:00']) {
    for (const s of [5, 24]) {
      const b = board();
      b.send(update({ ...CUE, f5: typed }), s);
      assert.equal(b.held('f5'), `${typed}@/0:00/${typed}`);
      b.send(event('clockStart'), 60);
      assert.equal(b.reads(90), typed);
    }
  }
});

test('a penalty beside the clock stops with it, also when a typed time ends the period', () => {
  const b = board();
  b.send(event('goal'), 24);
  assert.equal(b.held('f6'), '0:50@/0:00/1:00');
  b.send(event('clockStart'), 30);
  assert.equal(b.held('f6'), '0:50@/0:00/1:00', 'Start at the stop starts none of them');
  b.send(event('nextPeriod'), 60);
  b.send(event('clockStart'), 100);
  assert.equal(b.held('f6'), `0:50@${T + 100_000}/0:00/1:00`);
  for (const typed of ['20:00', '25:00']) {
    const early = board();
    assert.ok(early.send(update({ ...CUE, f5: typed }), 4.2).includes('clockStop'));
    assert.equal(early.held('f6'), '0:56@p200/0:00/1:00', typed);
  }
});

// A countdown ended by typing 0:00 (#4743): the penalty beside it ran on, and 30 s were gone from it.
const DOWN = { field: 'f5', countsDown: true, seed: '10:00', resetTo: '10:00', resets: ['nextPeriod'], holds: ['final'] };
const DOWN_CUE = { f1: '0', f5: '0:20', f6: '1:00', f7: '0:00' };
const down = (more) => board({ match: DOWN, cue: DOWN_CUE, ...more });

test('0:00 typed into a running countdown stops the clocks that stop with it, at that instant', () => {
  const b = down();
  b.send(event('shotStart'), 1);
  assert.ok(b.send(update({ ...DOWN_CUE, f5: '0:00' }), 4.2).includes('clockStop'), 'the graphic hears it as a Stop');
  assert.deepEqual([b.held('f5'), b.held('f6')], ['0:00@/10:00/0:00', '0:56@p200/0:00/1:00'], 'held where it stood, for as long as it takes');
  assert.equal(clockValueAt(b.held('f7'), false, T + 11_000), '0:10', 'a shot clock that does not name the Stop runs on');
  for (const [name, s] of [['clockStop', 40], ['clockStart', 50], ['final', 60]]) {
    const was = b.held('f6');
    b.send(event(name), s);
    assert.deepEqual([b.held('f5').split('@')[0], b.held('f6')], ['0:00', was], name);
  }
  b.send(update({ ...DOWN_CUE, f5: '5:00' }), 70);
  assert.equal(clockValueAt(b.held('f5'), true, T + 90_000), '5:00', 'a time typed after it waits for Start');
  b.send(event('clockStart'), 100);
  assert.deepEqual([clockValueAt(b.held('f5'), true, T + 103_500), clockOf(b.held('f6'))], ['4:57', 'runs']);
});

test('0:00 typed at, after or twice in a countdown moves no clock that already stopped, and other times stop none', () => {
  for (const s of [20, 24, 6000]) {
    const b = down();
    b.send(update({ ...DOWN_CUE, f5: '0:00' }), s);
    assert.equal(b.held('f6'), '0:40@/0:00/1:00', `the penalty stopped at the countdown's own zero, typed at ${s}`);
  }
  const twice = down();
  twice.send(update({ ...DOWN_CUE, f5: '0:00' }), 4);
  twice.send(update({ ...DOWN_CUE, f5: '0:00' }), 9);
  assert.equal(twice.held('f6'), '0:56@/0:00/1:00');
  const other = down();
  assert.deepEqual(other.send(update({ ...DOWN_CUE, f5: '0:01' }), 4).filter((x) => typeof x === 'string'), []);
  assert.equal(clockOf(other.held('f6')), 'runs');
  const both = down();
  both.send(update({ ...DOWN_CUE, f5: '0:00', f6: '2:00' }), 4);
  assert.equal(both.held('f6'), '2:00@/0:00/2:00', 'a new penalty typed with it stands, held');
  const own = down();
  own.send(update({ ...DOWN_CUE, f6: '0:00' }), 4);
  assert.deepEqual([own.held('f6'), clockOf(own.held('f5'))], ['0:00@/0:00/0:00', 'runs'], 'a penalty typed to 0:00 ends alone');
  const held = down();
  held.send(event('clockStop'), 3);
  held.send(event('clockStart'), 8);
  held.send(event('clockStop'), 9);
  const was = held.held('f6');
  held.send(update({ ...DOWN_CUE, f5: '0:00' }), 12);
  assert.equal(held.held('f6'), was, 'a countdown that is held');
});

test('0:00 is a stop only in a countdown, and a countdown alone gets its Stop too', () => {
  const alone = down({ declared: [] });
  assert.ok(alone.send(update({ f5: '0:00' }), 4).includes('clockStop'));
  assert.equal(alone.held('f5'), '0:00@/10:00/0:00');
  const up = board({ match: RUNS_ON });
  up.send(update({ ...CUE, f5: '0:00' }), 4);
  assert.deepEqual([up.held('f5'), clockOf(up.held('f6'))], [`0:00@${T + 4000}/0:00/0:00`, 'runs']);
  const wordy = down();
  wordy.send(update({ ...DOWN_CUE, f5: 'soon' }), 4);
  assert.equal(clockOf(wordy.held('f6')), 'runs', 'a word is no time');
  const running = `10:00@${T}/10:00/10:00`;
  const slow = (f5, clock = DOWN, held = running) => needsServerInstant(clock, update({ f5 }), held, T + 60_000);
  assert.deepEqual([slow('0:00'), slow('5:00'), slow('10:00'), slow('0:00', DOWN, `10:00@${T}/10:00/0:00`), slow('0:00', RUNS_ON)], [true, false, false, false, false]);
  const imported = { ...DOWN, events: { start: 'clock_start', stop: 'clock_pause', reset: 'clock_reset' } };
  const typed = clockRowEffect({ msg: update({ f5: clockValueAfterUpdate(running, '0:00') }) }, imported, clockValueAfterUpdate(running, '0:00'), T + 4000);
  assert.deepEqual(typed, { value: `0:00@${T + 4000}/10:00/0:00`, when: 'after', press: 'clock_start' }, 'an imported countdown keeps its own reading');
});

test('the 0:00 the cue was last sent with is a resend on an output, and a new time on an exported page', () => {
  // A score sent later carries the same 0:00, so an output cannot tell the two apart. Known limit.
  const held = `10:00@${T}/10:00/0:00`;
  assert.equal(clockValueAfterUpdate(held, '0:00'), held);
  const { values } = page.clockVerbRows([DOWN, PEN], update({ f5: '0:00' }), (f) => ({ f5: held, f6: `1:00@${T}/0:00/1:00` })[f], T + 4000);
  assert.deepEqual(values, { f5: '0:00@/10:00/0:00', f6: '0:56@/0:00/1:00' });
});

test('a further clock with a stop of its own holds with the match clock when that stops first', () => {
  const both = { ...SHOT, on: { ...SHOT.on, stop: ['shotStop', 'clockStop'] } };
  for (const [from, reads] of [[2, '0:08'], [-20, '0:27']]) {
    const b = board({ declared: [PEN, both] });
    b.send(event('shotStart'), from);
    b.send(event('goal'), 40);
    assert.equal(b.held('f7'), `${reads}@/0:00/0:00`);
  }
});

test('a further clock can stop by itself too, and moves no other', () => {
  const b = board();
  b.send(event('shotStart'), 1);
  b.send(event('shotStop'), 60);
  assert.equal(b.held('f7'), '0:27@/0:00/0:00');
});

test('an update whose instant decides something near the stop waits for the server, no other does', () => {
  const held = `19:50@${T}/0:00/19:50`;
  const slow = (data, s, clock = STOPS) => needsServerInstant(clock, update(data), held, T + s * 1000);
  assert.deepEqual([-1, 1, 10, 19, 21].map((s) => slow({ f5: '5:00' }, s)), [false, true, true, true, false]);
  assert.equal(slow({ f5: '25:00' }, -30), true, 'a typed end, whenever it comes');
  assert.equal(slow({ f5: '19:50' }, 10), false, 'a resend');
  assert.equal(slow({ f1: '1' }, 10), false);
  assert.equal(slow({ f5: '25:00' }, 10, RUNS_ON), false);
  // A clock the match clock starts runs by what the match clock does, so its typed time always waits
  // (#5375); one with its own start waits only near the stop.
  const timed = (match, clock) => needsServerInstantAtZero(match, clock, update({ [clock.field]: '2:00' }), held, `1:00@${T}/0:00/1:00`, T + 10_000);
  const ownStart = { ...PEN, on: { ...PEN.on, start: ['penStart'] } };
  assert.deepEqual([timed(STOPS, ownStart), timed(RUNS_ON, ownStart)], [true, false]);
  assert.deepEqual([timed(STOPS, PEN), timed(RUNS_ON, PEN)], [true, true]);
});

// ── A real graphic: what the picture shows against what the controls hold. ──

// A TIME TYPED ONCE THE CLOCK HAS ENDED (#4952). The exported page read the time it had last sent as a
// resend, so 19:50 could not be put back on air after the stop, while 19:40 could.
/** What an Update puts on the wire from an exported page whose clocks were last sent `sent`. */
function pageSends(clocks, sent, typed, s, byHand = () => true) {
  const wireOf = (field) => sent[field];
  const at = T + s * 1000;
  return page.clockVerbRows(clocks, page.clocksTypedAfterEnd(clocks, update({ ...sent, ...typed }), wireOf, at, byHand), wireOf, at, wireOf);
}
const RAN = { f1: '0', f5: `19:50@${T}/0:00/19:50`, f6: `1:00@${T}/0:00/1:00`, f7: `0:20@${T}/0:00/0:20` };

test('the time last sent, typed again after the end, goes on air as any other time does', () => {
  for (const clocks of [[STOPS], [STOPS, PEN, SHOT]]) {
    const other = pageSends(clocks, RAN, { f5: '19:40' }, 24);
    assert.equal(other.values.f5, '19:40@/0:00/19:40');
    assert.deepEqual(pageSends(clocks, RAN, { f5: '19:50' }, 24), JSON.parse(JSON.stringify(other).replaceAll('19:40', '19:50')));
    for (const typed of ['20:00', '21:00']) assert.equal(pageSends(clocks, RAN, { f5: typed }, 24).values.f5, `${typed}@/0:00/${typed}`);
  }
  const falls = pageSends([DOWN], { f5: `0:20@${T}/10:00/0:20` }, { f5: '0:20' }, 24);
  assert.equal(falls.values.f5, '0:20@/10:00/0:20', 'a countdown that reached 0:00');
});

test('an untouched time, and the same time before the end, stay a resend', () => {
  assert.equal(pageSends([STOPS], RAN, {}, 24).values.f5, undefined);
  assert.equal(pageSends([STOPS], RAN, { f1: '1' }, 24).row.data.f5, RAN.f5);
  assert.equal(pageSends([STOPS], RAN, { f5: '19:50' }, 9.9).row.data.f5, RAN.f5, 'judged at the instant of the press');
  assert.equal(pageSends([STOPS], RAN, { f5: '19:50' }, 24, () => false).row.data.f5, RAN.f5, 'a time that a saved entry brought, or typed before the end');
  assert.equal(pageSends([STOPS], RAN, { f5: '19:50' }, 10).values.f5, '19:50@/0:00/19:50');
});

test('a clock the match clock held before its own end has not ended by itself', () => {
  const clocks = [STOPS, PEN, SHOT];
  const wireOf = (field) => RAN[field];
  const ended = (clock, s) => page.clockRanOut(clock, clocks, wireOf, T + s * 1000);
  assert.deepEqual([5, 120].map((s) => ended(PEN, s)), [null, null], 'the penalty stands at 0:50');
  assert.deepEqual([5, 120].map((s) => ended(SHOT, s)), [null, T + 7000], 'the shot clock got there first');
  assert.equal(pageSends(clocks, RAN, { f6: '1:00' }, 120).values.f6, '0:50@/0:00/1:00');
  assert.equal(pageSends(clocks, RAN, { f7: '0:20' }, 120).values.f7, '0:20@/0:00/0:20');
  const first = { ...RAN, f6: `0:05@${T}/0:00/0:05` };
  assert.equal(page.clockRanOut(PEN, clocks, (field) => first[field], T + 24_000), T + 5000, 'a penalty over before the period');
});

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const SPECS = [
  ['preview/composeDocument.ts', 'NOACG_COMPOSE'],
  ['control/airState.ts', 'NOACG_AIR'],
  ['control/matchClockWire.ts', 'NOACG_WIRE'],
  ['control/playoutSession.ts', 'NOACG_SESSION'],
  ['control/controlPanelHtml.ts', 'NOACG_PANEL'],
  ['model/spxDefinition.ts', 'NOACG_SPX'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));
const HOME_GROUND = JSON.parse(readFileSync(root('public/packs/home-ground.noacgpack.json'), 'utf8')).graphics.find((g) => g.js.includes('"secondHalf"'));

/** Runs in the browser: what each reading of an element makes of its attributes. */
const READ = () => {
  const W = window.NOACG_WIRE;
  const stop = (attrs) => W.clockSpecFromHtml(`<b id="f5" class="x-clock" ${attrs}>0:00</b>`).stopsAt ?? null;
  return {
    clock: ['data-count="up" data-stop-at="20:00"', 'data-stop-at=" 5:30 "', 'data-start="45:00" data-stop-at="90:00"'].map(stop),
    none: ['', 'data-stop-at=""', 'data-stop-at="20"', 'data-stop-at="1:00:00"', 'data-stop-at="0:75"', 'data-stop-at="soon"', 'data-stop-at="0:00"',
      'data-start="45:00" data-stop-at="45:00"', 'data-count="down" data-start="10:00" data-stop-at="20:00"'].map(stop),
    declared: W.declaredClocksFromHtml('<b id="f7" data-start-on="a" data-stop-at="0:27">0:00</b>')[0].stopsAt,
    asBefore: 'stopsAt' in W.clockSpecFromHtml('<b id="f5" class="x-clock" data-count="up" data-start="0:00">0:00</b>'),
  };
};

/** Runs in the browser: the board through these commands, read after each: the picture, and the controls. */
const SIDE_BY_SIDE = async ({ graphic, script }) => {
  const { NOACG_AIR: A, NOACG_WIRE: W, NOACG_SESSION: S } = window;
  const template = { fields: [], ...graphic, html: `<head></head>${graphic.html}` };
  const specs = A.clockSpecsFrom([{ key: 'g', html: template.html, js: template.js }]);
  const clock = specs.clocks.get('g');
  const w = await window.__mountDesign(template);
  let air = S.NO_AIR;
  const seen = [];
  for (const step of script) {
    if (typeof step === 'number') w.__advance(step);
    else {
      const run = A.programItems(air, [{ graphic: 'g', msg: step }], specs, w.Date.now());
      air = { ...run.air, liveCue: { g: 'c' } };
      for (const { msg } of run.out) {
        if (msg.t === 'update') w.update(JSON.stringify(msg.data));
        else if (msg.t === 'event') w.noacgDispatch(msg.event, msg.payload);
        else w[msg.t]();
      }
      w.__advance(200);
    }
    seen.push([w.document.getElementById(clock.field).textContent, W.clockValueAt(air.clocks.g, clock.countsDown, w.Date.now(), clock.stopsAt), w.noacgMachineState().groups.clock]);
  }
  return seen;
};

/** The exported control page of a board, in a page of its own whose clock is ours: what stands in the time
 *  box after each step, and the clock values the page sent in it. A number runs the clock on. */
async function exportedPage(browser, graphic, steps, { live = false, entries = [] } = {}) {
  const html = await browser.evaluate(([g, saved]) => window.NOACG_PANEL.renderControlPanelHtml({ ...g, fields: window.NOACG_SPX.parseDefinition(g.html).fields, assets: [] }, null, { entries: saved }), [graphic, entries]);
  const context = await browser.context().browser().newContext();
  const p = await context.newPage();
  const seen = [];
  try {
    await p.clock.install({ time: T });
    await p.addInitScript(() => {
      window.sent = [];
      window.BroadcastChannel = class { postMessage(m) { if (m.t !== 'hello') window.sent.push(JSON.parse(JSON.stringify(m))); } };
    });
    await p.route('http://panel.test/', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await p.goto('http://panel.test/');
    const box = p.locator('.field[data-key="f5"] input');
    if (!live) await p.locator('#live').uncheck();
    for (const step of steps) {
      await p.evaluate(() => { window.sent.length = 0; });
      if (typeof step === 'number') await p.clock.runFor(step);
      else if (step === 'reload') await p.reload();
      else if (step.type !== undefined) { await box.fill(step.type); if (!step.stay) await box.blur(); }
      else if (step.pick) await p.locator('select').filter({ has: p.locator(`option:text-is("${step.pick}")`) }).selectOption({ label: step.pick });
      else if (step.other) await p.locator(`.field[data-key="${step.other}"] input`).first().fill('7');
      else await p.getByRole('button', { name: step.press }).first().click();
      await p.clock.runFor(600);
      seen.push([await box.inputValue(), await p.evaluate(() => window.sent.map((m) => m.event ?? m.data?.f5 ?? m.t))]);
    }
  } finally {
    await context.close();
  }
  return seen;
}

const UPDATE = { press: /Update/ };
const START = { press: /Start clock/ };
const { read, beside, typedZero, panel } = await withBundledPage(SPECS, async (browser) => {
  await installDrivenPage(browser);
  const graphic = { ...HOME_GROUND, html: HOME_GROUND.html.replace('data-count="up"', 'data-count="up" data-stop-at="20:00"') };
  assert.notEqual(graphic.html, HOME_GROUND.html);
  const script = [update({ f5: '19:50' }), { t: 'play' }, 2000, event('clockStart'), 5000, 19_000, event('clockStop'), 3000, event('clockStart'), 2000, { t: 'play' }, 1000,
    update({ f5: '5:00' }), 2000, event('clockStart'), 3000, update({ f5: '25:00' }), 4000, event('clockReset'), 1000];
  // The same board as a countdown that is ended by typing 0:00 (#4743).
  const falls = { ...HOME_GROUND, html: HOME_GROUND.html.replace('data-count="up"', 'data-count="down"') };
  const ended = [update({ f5: '10:00' }), { t: 'play' }, 2000, event('clockStart'), 5000, update({ f5: '0:00' }), 30_000, event('clockStop'), update({ f5: '5:00' }), 2000, event('clockStart'), 3000];
  return {
    read: await browser.evaluate(READ),
    beside: await browser.evaluate(SIDE_BY_SIDE, { graphic, script }),
    typedZero: await browser.evaluate(SIDE_BY_SIDE, { graphic: falls, script: ended }),
    panel: {
      ended: await exportedPage(browser, graphic, [{ type: '19:50' }, UPDATE, START, 5000, 9000, { other: 'f1' }, UPDATE, 'reload', { type: '19:50' }, 5000, UPDATE]),
      falls: await exportedPage(browser, falls, [{ type: '0:20' }, UPDATE, START, 24_000]),
      inTheBox: await exportedPage(browser, graphic, [{ type: '19:50' }, UPDATE, START, { type: '19:5', stay: true }, 14_000]),
      emptied: await exportedPage(browser, graphic, [{ type: '19:50' }, UPDATE, START, { type: '', stay: true }, 14_000]),
      typedBack: await exportedPage(browser, graphic, [{ type: '19:50' }, UPDATE, START, { type: '19:5' }, { type: '19:50' }, 14_000, UPDATE]),
      backThenStop: await exportedPage(browser, graphic, [{ type: '19:40' }, UPDATE, START, 5000, { type: '19:41' }, { type: '19:40' }, { press: /Stop clock/ }]),
      backThenStart: await exportedPage(browser, graphic, [{ type: '19:40' }, UPDATE, START, 5000, { type: '19:40' }, START]),
      entry: await exportedPage(browser, graphic, [{ type: '19:50' }, UPDATE, START, 14_000, { type: '19:30' }, { pick: 'Second' }, UPDATE],
        { entries: [{ id: 'a', label: 'First', values: { f5: '19:50' } }, { id: 'b', label: 'Second', values: { f1: '3', f5: '19:50' } }] }),
      live: await exportedPage(browser, graphic, [{ type: '19:50' }, START, 14_000, { type: '19:50' }], { live: true }),
    },
  };
});

test('a stop is a plain time later than the start, on a clock that counts up, and nothing else', () => {
  assert.deepEqual(read, { clock: [1200, 330, 5400], none: Array(9).fill(null), declared: 27, asBefore: false });
});

test('a real board and its controls read the same through the stop and everything after it', () => {
  for (const [i, [picture, controls]] of beside.entries()) assert.equal(picture, controls, `step ${i}: ${JSON.stringify(beside)}`);
  const at = (i) => [beside[i][0], beside[i][2]];
  assert.deepEqual([4, 5, 7, 9, 11].map(at), [['19:55', 'running'], ['20:00', 'stopped'], ['20:00', 'stopped'], ['20:00', 'stopped'], ['20:00', 'stopped']]);
  assert.deepEqual([13, 15, 17, 19].map((i) => at(i)[0]), ['5:00', '5:03', '25:00', '0:00']);
});

test('a real countdown ended by typing 0:00 stands there, in the picture and the controls', () => {
  for (const [i, [picture, controls]] of typedZero.entries()) assert.equal(picture, controls, `step ${i}: ${JSON.stringify(typedZero)}`);
  assert.deepEqual([4, 5, 6, 7, 9, 11].map((i) => [typedZero[i][0], typedZero[i][2]]),
    [['9:55', 'running'], ['0:00', 'stopped'], ['0:00', 'stopped'], ['0:00', 'stopped'], ['5:00', 'stopped'], ['4:57', 'running']]);
});

test('the exported control page shows where a clock that ended stands, and puts a time typed then on air', () => {
  const boxes = (run) => run.map(([box]) => box);
  const sent = (run, i) => run[i][1];
  const stamped = /^19:50@\d+\/0:00\/19:50$/;
  const { ended, falls, inTheBox, emptied, typedBack, backThenStop, backThenStart, entry, live } = panel;
  assert.deepEqual(boxes(ended), ['19:50', '19:50', '19:50', '19:50', '20:00', '20:00', '20:00', '20:00', '19:50', '19:50', '19:50']);
  for (const i of [3, 4]) assert.deepEqual(sent(ended, i), [], 'the box alone changes');
  assert.match(sent(ended, 6)[0], stamped, 'a score sent after the end carries the time as it was sent');
  assert.equal(sent(ended, 10).at(-1), '19:50@/0:00/19:50');
  assert.equal(boxes(falls).at(-1), '0:00');
  assert.equal(boxes(inTheBox).at(-1), '19:5', 'never under the hands of the operator');
  assert.equal(boxes(emptied).at(-1), '', 'nor into a box just emptied');
  assert.equal(boxes(typedBack)[5], '19:50', 'nor over a time not sent yet');
  assert.match(sent(typedBack, 6)[0], stamped, 'typed before the end, it is a resend');
  assert.equal(boxes(typedBack)[6], '20:00');
  assert.equal(sent(backThenStop, 6).at(-1), '19:40@/0:00/19:40', 'a Stop holds the time typed back');
  assert.match(sent(backThenStart, 5)[0], /^19:40@\d+\/0:00\/19:40$/, 'and a Start runs from it');
  assert.match(sent(entry, 6)[0], stamped, 'a saved entry with the same time moves nothing, also over a time typed and not sent');
  assert.equal(sent(entry, 6).includes('clockStop'), false);
  assert.equal(sent(live, 3).at(-1), '19:50@/0:00/19:50');
});
