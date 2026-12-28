// guards: src/control/matchClockWire.ts, src/control/airState.ts, src/control/matchClockPageJs.ts, src/templates/shared/matchClock.ts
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
import { clockValueAt, needsServerInstant, needsServerInstantAtZero } from '../src/control/matchClockWire.ts';

const page = new Function(`${MATCH_CLOCK_PAGE_JS}\nreturn { clockVerbRows };`)();

const T = 1_800_000_000_000;
const G = 'bug';
const STOPS = { field: 'f5', countsDown: false, stopsAt: 1200, seed: '0:00', resetTo: '0:00', resets: ['nextPeriod'], holds: ['final'] };
const RUNS_ON = { ...STOPS, stopsAt: undefined };
const PEN = { field: 'f6', countsDown: true, seed: '0:00', resetTo: '0:00', on: { start: ['clockStart'], stop: ['clockStop', 'nextPeriod'], reset: [] } };
const SHOT = { field: 'f7', countsDown: false, stopsAt: 27, seed: '0:00', resetTo: '0:00', on: { start: ['shotStart'], stop: ['shotStop'], reset: ['shotReset'] } };
const CUE = { f1: '0', f5: '19:50', f6: '1:00', f7: '0:00' };

const event = (name, payload) => ({ t: 'event', event: name, ...(payload ? { payload } : {}) });
const update = (data) => ({ t: 'update', data });

/** One graphic's clocks as an output and as an exported page keep them, through the same commands at
 *  seconds from Start. The clock starts at 19:50, so it stops at 10 s. */
function board({ match = STOPS, declared = [PEN, SHOT] } = {}) {
  const specs = { clocks: new Map([[G, match]]), pairs: new Map(), declared: new Map([[G, declared]]) };
  let air = NO_AIR;
  const state = { ...CUE };
  let sent = { ...CUE };
  const b = {
    send(msg, s) {
      const now = T + s * 1000;
      const done = programItems(air, [{ graphic: G, msg, created_at: new Date(now).toISOString() }], specs, now + 200);
      air = done.air;
      // A page's boxes hold the wire's values, so an Update carries those with what was typed, and a
      // time a button carries is in its box before the press.
      const typed = msg.t === 'update' ? Object.fromEntries(Object.entries(msg.data).map(([k, v]) => [k, v === CUE[k] && s > 0 ? state[k] : v])) : null;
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
  b.send(update(CUE), -1);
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
  const pen = (match) => needsServerInstantAtZero(match, PEN, update({ f6: '2:00' }), held, `1:00@${T}/0:00/1:00`, T + 10_000);
  assert.deepEqual([pen(STOPS), pen(RUNS_ON)], [true, false]);
});

// ── A real graphic: what the picture shows against what the controls hold. ──

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const SPECS = [
  ['preview/composeDocument.ts', 'NOACG_COMPOSE'],
  ['control/airState.ts', 'NOACG_AIR'],
  ['control/matchClockWire.ts', 'NOACG_WIRE'],
  ['control/playoutSession.ts', 'NOACG_SESSION'],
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
    seen.push([w.document.getElementById(clock.field).textContent, W.clockValueAt(air.clocks.g, false, w.Date.now(), clock.stopsAt), w.noacgMachineState().groups.clock]);
  }
  return seen;
};

const { read, beside } = await withBundledPage(SPECS, async (browser) => {
  await installDrivenPage(browser);
  const graphic = { ...HOME_GROUND, html: HOME_GROUND.html.replace('data-count="up"', 'data-count="up" data-stop-at="20:00"') };
  assert.notEqual(graphic.html, HOME_GROUND.html);
  const script = [update({ f5: '19:50' }), { t: 'play' }, 2000, event('clockStart'), 5000, 19_000, event('clockStop'), 3000, event('clockStart'), 2000, { t: 'play' }, 1000,
    update({ f5: '5:00' }), 2000, event('clockStart'), 3000, update({ f5: '25:00' }), 4000, event('clockReset'), 1000];
  return { read: await browser.evaluate(READ), beside: await browser.evaluate(SIDE_BY_SIDE, { graphic, script }) };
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
