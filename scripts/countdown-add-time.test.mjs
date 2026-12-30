// guards: src/templates/shared/clock.ts, src/model/countRecovery.ts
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
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = await rolldown({ input: path.join(root, 'src/templates/shared/clock.ts'), platform: 'neutral', logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const { clockRuntimeJs } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code, 'utf8').toString('base64')}`);

await import('./lib/tsResolve.mjs');
const { pressSend } = await import('../src/control/controlModel.ts');
const { countdownField } = await import('../src/control/countdownField.ts');
const { COUNT_RECOVERY_JS, countState } = await import('../src/model/countRecovery.ts');

/** A page holding one clock: its fields, its readout and its root, on a clock moved by `advance`. */
function page({ minutes = '4', target, at = Date.UTC(2026, 11, 13, 12, 0, 0), runtime } = {}) {
  const el = (text = '') => {
    const classes = new Set();
    return { textContent: text, classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } };
  };
  const nodes = { f1: el(minutes), ...(target !== undefined ? { f2: el(target) } : {}) };
  const readout = el();
  const rootEl = el();
  let now = at;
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
      querySelector: (sel) => (/^\.(game-timer|imported-design)-clock$/.test(sel) ? readout : /^\.(game-timer|imported-design)$/.test(sel) ? rootEl : null),
    },
    setInterval: (cb, ms) => { timers.push({ id: ++seq, cb, every: ms, at: now + ms }); return seq; },
    clearInterval: (id) => { timers = timers.filter((t) => t.id !== id); },
  };
  vm.createContext(context);
  vm.runInContext(runtime ?? clockRuntimeJs('game-timer', 'f1', target !== undefined ? 'f2' : undefined), context);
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
    press(id, text, call) { nodes[id].textContent = text; vm.runInContext(call, context); },
    get now() { return now; },
    get shows() { return readout.textContent; },
    get done() { return rootEl.classList.contains('game-timer-done') || rootEl.classList.contains('imported-design-done'); },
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
  // A bare press leaves the field alone: the next Take counts the length the operator set.
  p.run('startClock()');
  assert.equal(p.shows, '4:00');
});

/** A press as a panel sends it: the new length in the event's payload, written without update(),
 *  then the event's own call (templates/shared/animRuntime.ts noacgProcessOne). */
const press = (p, call, minutes) => p.press('f1', minutes, call);

test('a press that carries the new length counts the minute once, now and at the next Update', () => {
  const p = page();
  at210(p);
  press(p, 'addClockMinute()', '5');
  assert.equal(p.shows, '3:10');
  assert.equal(p.run('clockTotalSeconds()'), 300, 'the whole is the new length, not the minute twice');
  p.run('clockDataUpdated()');       // the next Update, or the output's own copy of the press
  assert.equal(p.shows, '3:10');
  p.update('f1', '6');
  assert.equal(p.shows, '4:10', 'the box beside it moves on from the same figure');
  press(p, 'removeClockMinute()', '5');
  assert.equal(p.shows, '3:10');
  p.run('stopClock(); clockDataUpdated(); startClock()');
  assert.equal(p.shows, '5:00', 'the next Take counts what the box says');
});

test('a carried length: held, run out, on its last minute, before the count starts and from an empty box', () => {
  const held = page();
  at210(held);
  held.run('pauseClock()');
  press(held, 'addClockMinute()', '5');
  held.advance(2000);
  held.run('clockDataUpdated()');
  assert.equal(held.shows, '3:10', 'held, and still held');

  const out = page({ minutes: '1' });
  out.run('startClock()');
  out.advance(30_000);
  press(out, 'removeClockMinute()', '1');       // the box stops at 1; the count goes to zero
  assert.equal(out.shows, '0:00');
  press(out, 'removeClockMinute()', '1');
  assert.equal(out.shows, '0:00');
  press(out, 'addClockMinute()', '2');
  out.advance(1000);
  out.run('clockDataUpdated()');
  assert.equal(out.shows, '0:59', 'it counts the minute, and an Update does not put 2:00 back');

  const over = page({ minutes: '3' });
  over.run('startClock()');
  over.advance(200_000);
  press(over, 'removeClockMinute()', '2');
  over.run('clockDataUpdated()');
  assert.equal(over.shows, '0:00', '- on a finished count leaves it at zero, at the next Update too');
  assert.ok(over.done);

  const waiting = page();
  press(waiting, 'addClockMinute()', '5');
  assert.equal(waiting.shows, '5:00', 'before the count starts the clock shows the new length');
  waiting.run('startClock()');
  assert.equal(waiting.shows, '5:00');

  const empty = page({ minutes: '' });          // counts the five-minute fallback
  empty.run('startClock()');
  empty.advance(60_000);
  press(empty, 'addClockMinute()', '1');
  empty.run('clockDataUpdated()');
  assert.equal(empty.shows, '5:00');
});

test('a length held in production data goes by its own row, as any shared figure', () => {
  const button = { event: 'addMinute', label: '+1 min', payload: [], adjust: { f1: 1 }, countLength: 'f1' };
  const sent = pressSend(button, { f1: 'show.break' }, () => '4');
  assert.equal(sent.payload, undefined);
  assert.equal(sent.tree.length, 1);
  assert.deepEqual(pressSend(button, {}, () => '4').payload, { f1: '5' }, 'and with the press where nothing else brings it');
  assert.equal(countdownField(clockRuntimeJs('x', 'f1')), 'f1', 'the graphic says which field that is');
});

test('a shared length: every press is its minute at once, and the rows that follow move nothing, wherever they land', () => {
  let seed = 5;
  const pick = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >> 8) % n; };
  for (let round = 0; round < 4000; round++) {
    const start = [1, 1.5, 2, 2.5, 3, 5, 20][pick(7)];
    const p = page({ minutes: String(start) });
    p.run('startClock()');
    let tree = start, left = start * 60, counted = 0;
    const rows = [];
    const trail = [start];
    const shown = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    const check = (what) => { trail.push(what); assert.equal(p.shows, shown(left), `round ${round}: ${trail.join(' ')}`); };
    // One press's length, or several presses' that went to the server together.
    const row = () => {
      const together = rows.splice(0, round % 2 ? 1 + pick(3) : 1);
      p.update('f1', String(together.at(-1)));
      check(`row of ${together.length}`);
    };
    for (let i = 0; i < 14; i++) {
      const what = pick(5);
      if (what < 2) {
        const by = what ? 1 : -1;
        p.run(by > 0 ? 'addClockMinute()' : 'removeClockMinute()');
        tree = Math.max(1, tree + by);          // the shared value's own rule, -1 stops at 1
        rows.push(tree);
        left = Math.max(0, left + by * 60);
        check(by > 0 ? '+' : '-');
      } else if (what === 2) {
        const run = Math.min(left, 10);
        p.advance(10_000);
        left -= run; counted += run;
        check('wait');
      } else if (rows.length) row();
    }
    while (rows.length) row();
    if (!left) continue;                          // at 0:00 a length is shown, not counted
    p.update('f1', String(tree + 7));
    left = (tree + 7) * 60 - counted;
    check(`typed ${tree + 7}`);
  }
});

test('two pages press from the same length, each sending it: both minutes count', () => {
  const p = page();
  at210(p);
  press(p, 'addClockMinute()', '5');
  press(p, 'addClockMinute()', '5');
  assert.equal(p.shows, '4:10');
  p.update('f1', '7');
  assert.equal(p.shows, '5:10', 'and the next length puts the box and the count together');
});

test('presses that find nothing left to take off are not owed to the next length', () => {
  for (const presses of [1, 2, 5]) {
    const p = page({ minutes: '1' });
    p.run('startClock()');
    p.advance(30_000);
    for (let i = 0; i < presses; i++) press(p, 'removeClockMinute()', '1');
    assert.equal(p.shows, '0:00');
    press(p, 'addClockMinute()', '2');
    assert.equal(p.shows, '1:00');
    p.update('f1', '3');
    assert.equal(p.shows, '2:30', `three minutes less the half counted (${presses})`);
  }
});

test('three bare presses, then a length typed later: the count is what the box says', () => {
  const p = page();
  at210(p);
  p.run('addClockMinute(); addClockMinute(); addClockMinute()');
  p.update('f1', '9');
  assert.equal(p.shows, '7:10');
});

test('a press from a page that is behind never moves the count against the button', () => {
  const p = page();
  at210(p);
  p.update('f1', '10');
  assert.equal(p.shows, '8:10');
  press(p, 'addClockMinute()', '5');
  assert.equal(p.shows, '9:10');
  press(p, 'addClockMinute()', '20');
  assert.equal(p.shows, '10:10', 'nor further than its own minute');
  const q = page();
  at210(q);
  press(q, 'removeClockMinute()', '9');
  assert.equal(q.shows, '1:10');
  q.run('clockDataUpdated()');
  assert.equal(q.shows, '1:10', 'another field changed: the length the count has stays');
  q.update('f1', '9');
  assert.equal(q.shows, '7:10', 'its own Update then counts what its box says');
});

test('-1 min takes a whole minute off a length with part minutes, and the next length agrees again', () => {
  const p = page({ minutes: '1.5' });
  p.run('startClock()');
  press(p, 'removeClockMinute()', '1');
  assert.equal(p.shows, '0:30');
  p.update('f1', '3');
  assert.equal(p.shows, '3:00');
});

test('random presses, lengths, holds and rows: once the last length is in, the count is the box less the time counted', () => {
  let seed = 7;
  const pick = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 400; round++) {
    const p = page({ minutes: '20' });
    p.run('startClock()');
    let box = 20, counted = 0, held = false, late = [];
    for (let i = 0; i < 12; i++) {
      const what = pick(5);
      if (what < 2) {
        const by = what ? 1 : -1;
        const from = pick(2) || !late.length ? box : late[0] - by;   // now and then a stale page
        const carried = from + by;
        press(p, by > 0 ? 'addClockMinute()' : 'removeClockMinute()', String(carried));
        box += by;
        late.push(box);
      } else if (what === 2) { box = 15 + pick(10); late = [box]; p.update('f1', String(box)); }
      else if (what === 3) { p.run(held ? 'resumeClock()' : 'pauseClock()'); held = !held; }
      else { p.advance(20_000); if (!held) counted += 20; }
    }
    p.update('f1', String(box + 3));
    p.update('f1', String(box));
    const left = box * 60 - counted;
    assert.equal(p.shows, `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, `round ${round}`);
  }
});

test('random short counts that run out: a length typed after the presses gives that length less the time counted', () => {
  let seed = 11;
  const pick = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >> 8) % n; };
  for (let round = 0; round < 2000; round++) {
    let box = 1 + pick(3);
    const p = page({ minutes: String(box) });
    p.run('startClock()');
    let left = box * 60, counted = 0;
    const trail = [box];
    for (let i = 0; i < 10; i++) {
      const what = pick(4);
      if (what === 0) { const run = Math.min(left, 20); p.advance(20_000); left -= run; counted += run; trail.push('wait'); continue; }
      const by = what === 1 ? 1 : -1;
      box = Math.max(1, box + by);
      press(p, by > 0 ? 'addClockMinute()' : 'removeClockMinute()', String(box));
      left = Math.max(0, left + by * 60);
      trail.push(by);
    }
    const shown = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    assert.equal(p.shows, shown(left), `round ${round}: ${trail}`);
    if (!left) continue;                          // at 0:00 a length is shown, not counted
    p.update('f1', String(box + 5));
    assert.equal(p.shows, shown((box + 5) * 60 - counted), `round ${round}: ${trail}, then ${box + 5}`);
  }
});

test('a carried length on a count to an end time moves the end by the minute alone', () => {
  const p = page({ target: '12:04' });
  p.run('startClock()');
  p.advance(10_000);
  press(p, 'addClockMinute()', '5');
  p.run('clockDataUpdated()');
  assert.equal(p.shows, '4:50');
});

test('a carried length through a rebuild: before the report and after it', () => {
  const p = page();
  at210(p);
  press(p, 'addClockMinute()', '5');
  assert.equal(rebuilt(p, 5000, { minutes: '5' }).shows, '3:05');
  const late = page();
  at210(late);
  const q = rebuilt(late, 5000);
  press(q, 'addClockMinute()', '5');
  q.run('clockDataUpdated()');
  assert.equal(q.shows, '3:05');
});

test('a shared length through a rebuild between the presses and their rows: the rows still move nothing', () => {
  const p = page();
  at210(p);
  p.run('addClockMinute()');
  p.run('addClockMinute()');
  const q = rebuilt(p, 5000);
  assert.equal(q.shows, '4:05');
  for (const length of ['5', '6']) q.update('f1', length);
  assert.equal(q.shows, '4:05');
  q.update('f1', '7');
  assert.equal(q.shows, '5:05');
  // Run out by the presses: the rows bring no time back.
  const out = page({ minutes: '3' });
  out.run('startClock()');
  out.advance(110_000);
  out.run('removeClockMinute()');
  out.run('removeClockMinute()');
  const back = rebuilt(out, 5000, { minutes: '3' });
  for (const length of ['2', '1']) back.update('f1', length);
  assert.equal(back.shows, '0:00');
  back.update('f1', '3'); // typed: what the clock without a rebuild counts
  for (const length of ['2', '1', '3']) out.update('f1', length);
  assert.deepEqual([back.shows, out.shows], ['3:00', '3:00']);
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

/** The same clock on a page rebuilt `later` ms after: its data, the snap's own calls, the count as
 *  the report banked it, and the data again, as an output boots a graphic (#4174). */
function rebuilt(p, later, { calls = ['startClock()'], minutes = '4', target, runtime } = {}) {
  p.run(COUNT_RECOVERY_JS);
  const count = countState(JSON.parse(JSON.stringify(p.run('noacgCountNow()'))));
  const q = page({ minutes, target, runtime, at: p.now + later });
  q.run(COUNT_RECOVERY_JS);
  for (const call of calls) q.run(call);
  q.run(`noacgCountBack(${JSON.stringify(count)})`);
  q.run('clockDataUpdated()');
  return q;
}

test('#4174: a running count goes on through a rebuild, the time in between counted', () => {
  const p = page();
  at210(p);
  p.run('addClockMinute()');
  const q = rebuilt(p, 5000);
  assert.equal(q.shows, '3:05');
  q.advance(1000);
  assert.equal(q.shows, '3:04', 'and it counts');
  q.update('f1', '5');
  assert.equal(q.shows, '3:04', 'five minutes is what it counts already: the box catches up with the bare press');
  assert.equal(q.run('clockTotalSeconds()'), 300);
  q.update('f1', '6');
  assert.equal(q.shows, '4:04', 'a new length still moves it by the difference');
  assert.equal(rebuilt(p, 5000, { calls: [] }).shows, '3:05', 'a pose whose own calls start no clock');
  assert.equal(rebuilt(p, 5000, { minutes: '6' }).shows, '4:05', 'a length newer than the count moves it');
});

test('#4174: a count that ended while the page was down holds 0:00, and one that had ended stays there', () => {
  const p = page();
  at210(p);
  const q = rebuilt(p, 200_000);
  assert.equal(q.shows, '0:00');
  assert.ok(q.done);
  p.advance(200_000);
  assert.ok(p.done);
  const r = rebuilt(p, 5000);
  assert.equal(r.shows, '0:00');
  assert.ok(r.done);
  r.run('addClockMinute()');
  r.advance(1000);
  assert.equal(r.shows, '0:59');
});

test('#4174: a held count comes back held at its time, and Resume counts from there', () => {
  const p = page();
  at210(p);
  p.run('pauseClock()');
  const q = rebuilt(p, 60_000, { calls: ['startClock()', 'pauseClock()'] });
  assert.equal(q.shows, '2:10');
  q.advance(3000);
  assert.equal(q.shows, '2:10');
  q.run('resumeClock()');
  q.advance(1000);
  assert.equal(q.shows, '2:09');
  // Run out while held: +1 min brings it back held.
  p.run('addClockTime(-130)');
  const r = rebuilt(p, 1000, { calls: ['startClock()', 'pauseClock()'] });
  assert.equal(r.shows, '0:00');
  r.run('addClockMinute()');
  r.advance(2000);
  assert.equal(r.shows, '1:00');
});

test('#4174: a count kept going past its end time comes back too, without the time-up look', () => {
  const target = '2026-12-13T12:04:00Z';
  const p = page({ target });
  p.run('startClock()');
  p.advance(10_000);
  p.run('addClockMinute()');
  const q = rebuilt(p, 250_000, { target });
  assert.equal(q.shows, '0:40');
  assert.ok(!q.done);
  q.advance(1000);
  assert.equal(q.shows, '0:39');
  p.run('pauseClock()');
  const r = rebuilt(p, 250_000, { target, calls: ['startClock()', 'pauseClock()'] });
  assert.equal(r.shows, '4:50');
  assert.ok(!r.done);
  r.advance(1000);
  assert.equal(r.shows, '4:50');
});

/** The clock of a graphic saved in November 2026: it holds 0:00, with no clockRunOut or addClockTime. */
const SAVED = (() => {
  const { js } = JSON.parse(readFileSync(path.join(root, 'scripts/fixtures/pre-tl2/countdown.json'), 'utf8'));
  const end = '} else {\n  paintIdleClock();';
  const from = js.indexOf('// ── Countdown clock');
  return js.slice(from, js.indexOf('\n}', js.indexOf(end, from) + end.length) + 2);
})();

test('#4174: a graphic saved on an older clock goes on too, running, held and finished', () => {
  const p = page({ runtime: SAVED });
  at210(p);
  assert.equal(rebuilt(p, 5000, { runtime: SAVED }).shows, '2:05');
  p.run('pauseClock()');
  assert.equal(rebuilt(p, 5000, { runtime: SAVED, calls: ['startClock()', 'pauseClock()'] }).shows, '2:10');
  p.run('resumeClock()');
  const ended = rebuilt(p, 200_000, { runtime: SAVED });
  p.advance(200_000);
  assert.ok(p.done);
  for (const q of [ended, rebuilt(p, 5000, { runtime: SAVED })]) {
    q.advance(2000);
    assert.equal(q.shows, '0:00');
    assert.ok(q.done);
  }
});

test('#4174: a count that ended while the page was down does not sound its end on the rebuild', () => {
  const p = page();
  at210(p);
  p.run(COUNT_RECOVERY_JS);
  const count = JSON.stringify(p.run('noacgCountNow()'));
  // As assets/productionSoundHooks.ts wraps it: the end sounds on the tick that reaches zero.
  const hook = 'var ends = 0, tick = tickClock; tickClock = function () { var left = clockSecondsLeft; tick(); if (left > 0 && clockSecondsLeft <= 0) ends++; };';
  for (const [later, ends] of [[600_000, 0], [129_000, 1]]) {
    const q = page({ at: p.now + later });
    q.run(COUNT_RECOVERY_JS + hook);
    q.run(`startClock(); noacgCountBack(${count})`);
    q.advance(2000);
    assert.equal(q.shows, '0:00');
    assert.equal(q.run('ends'), ends);
  }
});

test('#4174: a clock not started answers no count, and nothing but a count is put back', () => {
  const p = page();
  p.run(COUNT_RECOVERY_JS);
  assert.equal(p.run('noacgCountNow()'), null);
  p.run('startClock()');
  p.advance(5000);
  p.run('stopClock()');
  assert.equal(p.run('noacgCountNow()'), null, 'off air');
  for (const bad of [null, 'run', {}, { s: 'run' }, { s: 'run', d: 'soon', l: 0 }, { s: 'gone', d: 1, l: 1 }]) assert.equal(countState(bad), null, JSON.stringify(bad));
  const bare = vm.createContext({});
  vm.runInContext(COUNT_RECOVERY_JS, bare);
  assert.equal(vm.runInContext('noacgCountNow()', bare), null, 'a graphic without a countdown');
  vm.runInContext('noacgCountBack({ s: "run", d: 1, l: 1 })', bare);
});

test('#5185: the Election Night countdown is the shared clock, and its buttons move its length', () => {
  const part = (name) => readFileSync(path.join(root, 'packs/election-night/parts', name), 'utf8');
  assert.equal(part('clock.js').trim(), clockRuntimeJs('countdown', 'f3', 'f2').trim(), 'write clock.js again from clockRuntimeJs');
  const moves = Object.fromEntries(JSON.parse(part('machine.json')).controls.map((c) => [c.event, [c.adjust, c.min]]));
  assert.deepEqual(moves.addMinute, [{ f3: 1 }, undefined]);
  assert.deepEqual(moves.removeMinute, [{ f3: -1 }, { f3: 1 }]);
});
