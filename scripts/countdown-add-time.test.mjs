// guards: src/templates/shared/clock.ts
//
// TIME ON A RUNNING COUNTDOWN (#3427, #786). The shared clock runtime, run in a bare VM with a
// clock the test moves by hand. Two rules: a length changed while a count runs or is held moves
// the time left by the difference (time left = length - time already counted), never back to the
// full length; and +1 min / -1 min move the time left without restarting it, never below zero.
// The browser half is e2e/control-panel-types.spec.ts.
//
//   node --test scripts/countdown-add-time.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = await rolldown({ input: path.join(root, 'src/templates/shared/clock.ts'), platform: 'neutral', logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const { clockRuntimeJs } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code, 'utf8').toString('base64')}`);

/** A page holding one clock: its fields, its readout and its root, on a clock moved by `advance`. */
function page({ minutes = '4', target } = {}) {
  const el = (text = '') => {
    const classes = new Set();
    return { textContent: text, classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } };
  };
  const nodes = { f1: el(minutes), ...(target !== undefined ? { f2: el(target) } : {}) };
  const readout = el();
  const rootEl = el();
  let now = Date.UTC(2026, 11, 13, 12, 0, 0);
  let timers = [];
  let seq = 0;
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = {
    Date: FakeDate,
    Math,
    parseFloat,
    parseInt,
    String,
    document: {
      readyState: 'complete',
      addEventListener() {},
      getElementById: (id) => nodes[id] ?? null,
      querySelector: (sel) => (sel === '.game-timer-clock' ? readout : sel === '.game-timer' ? rootEl : null),
    },
    setInterval: (cb, ms) => { timers.push({ id: ++seq, cb, every: ms, at: now + ms }); return seq; },
    clearInterval: (id) => { timers = timers.filter((t) => t.id !== id); },
  };
  vm.createContext(context);
  vm.runInContext(clockRuntimeJs('game-timer', 'f1', target !== undefined ? 'f2' : undefined), context);
  return {
    run: (code) => vm.runInContext(code, context),
    advance(ms) {
      const end = now + ms;
      while (now < end) {
        now = Math.min(end, now + 50);
        for (const t of [...timers]) if (timers.includes(t) && t.at <= now) { t.at += t.every; t.cb(); }
      }
    },
    /** Write a field and run the design's update() hook. */
    update(id, text) { nodes[id].textContent = text; vm.runInContext('clockDataUpdated()', context); },
    get shows() { return readout.textContent; },
    get done() { return rootEl.classList.contains('game-timer-done'); },
  };
}

const at210 = (p) => { p.run('startClock()'); p.advance(110_000); assert.equal(p.shows, '2:10'); };

test('#3427: + on Minutes while counting adds the minute to the time left, never the full length', () => {
  const p = page();
  at210(p);
  p.update('f1', '5');
  assert.equal(p.shows, '3:10');
  p.advance(1000);
  assert.equal(p.shows, '3:09', 'it keeps counting from there');
  p.update('f1', '4');
  assert.equal(p.shows, '2:09', '- takes the minute back');
});

test('a length cut below what has been counted holds at zero and finishes, never negative', () => {
  const p = page();
  at210(p);
  p.update('f1', '1');
  p.advance(300);
  assert.equal(p.shows, '0:00');
  assert.ok(p.done, 'the count has run out');
});

test('a held count moves by the difference and stays held', () => {
  const p = page();
  at210(p);
  p.run('pauseClock()');
  p.update('f1', '5');
  assert.equal(p.shows, '3:10');
  p.advance(2000);
  assert.equal(p.shows, '3:10', 'still held');
  p.run('resumeClock()');
  p.advance(1000);
  assert.equal(p.shows, '3:09');
});

test('#786: +1 min and -1 min change the time left without restarting, never below zero', () => {
  const p = page();
  at210(p);
  p.run('addClockMinute()');
  assert.equal(p.shows, '3:10');
  p.run('removeClockMinute()');
  p.run('removeClockMinute()');
  assert.equal(p.shows, '1:10');
  p.run('removeClockMinute()');
  p.run('removeClockMinute()');
  p.advance(300);
  assert.equal(p.shows, '0:00');
  assert.ok(p.done);
  // The field is untouched: the next Take counts the length the operator set.
  p.run('startClock()');
  assert.equal(p.shows, '4:00');
});

test('+1 min while held moves the held time; on a count that ran out it counts the minute', () => {
  const p = page();
  at210(p);
  p.run('pauseClock()');
  p.run('addClockMinute()');
  assert.equal(p.shows, '3:10');
  p.advance(2000);
  assert.equal(p.shows, '3:10');
  p.run('resumeClock()');
  p.advance(200_000);
  assert.equal(p.shows, '0:00');
  assert.ok(p.done);
  p.run('removeClockMinute()');
  assert.equal(p.shows, '0:00', '- on a finished count does nothing');
  p.run('addClockMinute()');
  assert.equal(p.shows, '1:00');
  assert.ok(!p.done, 'the time-up look comes off');
  p.advance(1000);
  assert.equal(p.shows, '0:59');
});

test('a count that ran out while held comes back held on +1 min; before the Take a press does nothing', () => {
  const p = page();
  p.run('addClockMinute()');
  assert.equal(p.shows, '4:00', 'nothing to move before the count starts');
  p.run('startClock()');
  assert.equal(p.shows, '4:00');
  p.advance(200_000);
  p.run('pauseClock()');
  assert.equal(p.shows, '0:40');
  p.run('removeClockMinute()');
  assert.equal(p.shows, '0:00');
  assert.ok(p.done);
  p.run('addClockMinute()');
  assert.equal(p.shows, '1:00');
  p.advance(2000);
  assert.equal(p.shows, '1:00', 'still held, as the pause group says');
  p.run('resumeClock()');
  p.advance(1000);
  assert.equal(p.shows, '0:59');
});

test('Pause and Resume after the count ran out decide whether +1 min counts', () => {
  const p = page();
  at210(p);
  p.run('pauseClock()');
  p.advance(1000);
  p.run('addClockTime(-200)');
  assert.ok(p.done);
  p.run('resumeClock()');           // the operator presses Resume on 0:00: the panel says Running
  p.run('addClockMinute()');
  p.advance(1000);
  assert.equal(p.shows, '0:59', 'it counts, as the panel says');
  p.advance(60_000);
  assert.ok(p.done);
  p.run('pauseClock()');            // and Pause on 0:00: the panel says Paused
  p.run('addClockMinute()');
  p.advance(1000);
  assert.equal(p.shows, '1:00', 'it holds, as the panel says');
});

test('a deadline that is a typo counts the length, and a length edit still moves it', () => {
  const p = page({ target: '2026-11-31T12:04:00Z' });
  at210(p);
  p.update('f1', '5');
  assert.equal(p.shows, '3:10');
});

test('Out drops the added time; a length typed into a blank field starts afresh', () => {
  const p = page();
  at210(p);
  p.run('addClockMinute()');
  p.run('stopClock()');
  p.update('f1', '4 ');
  assert.equal(p.shows, '4:00', 'the idle preview is the length again');
  const blank = page({ minutes: '' });
  blank.run('startClock()');
  blank.advance(60_000);
  assert.equal(blank.shows, '4:00');
  blank.update('f1', '3');
  assert.equal(blank.shows, '3:00', 'the five-minute fallback was not a length the operator typed');
});

test('an end-time count: a length edit changes nothing, +1 min ends it a minute later, a new end time re-anchors', () => {
  const p = page({ target: '12:04' });
  p.run('startClock()');
  p.advance(10_000);
  assert.equal(p.shows, '3:50');
  p.update('f1', '9');
  assert.equal(p.shows, '3:50', 'the length is not what this clock counts');
  p.run('addClockMinute()');
  assert.equal(p.shows, '4:50');
  p.update('f1', '10');
  assert.equal(p.shows, '4:50', 'and a length edit keeps the added minute');
  p.update('f2', '12:10');
  assert.equal(p.shows, '9:50', 'a new end time counts to it');
});
