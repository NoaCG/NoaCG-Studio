// guards: src/templates/shared/matchClock.ts
//
// THE MATCH CLOCK WITH NOTHING BUT ITS OWN CODE (#4112): a package on another playout server has no
// wire to stamp its starts, so the seconds it keeps through a stoppage are the runtime's alone. The
// wire's half, on two outputs, is scripts/imported-clock-wire.test.mjs.
//
//   node --test scripts/match-clock-runtime.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { matchClockJs } = await import('../src/templates/shared/matchClock.ts');

/** An on-air board's clock group, as the graphic's own machine holds it. */
const MACHINE = `var noacgMachine = { groups: [{ id: 'main', initial: 'off' }, { id: 'clock', states: [
    { id: 'running', timeline: { calls: [{ call: 'startMatchClock' }] } }, { id: 'stopped', timeline: { calls: [{ call: 'stopMatchClock' }] } }] }] };
  var noacgCurrent = { main: 'on', clock: 'armed' }, noacgGroupTl = {};
  function noacgMachinePlay() {} function noacgMachineStop() {} function noacgEnterTimeline() {} function noacgArmTimer() {}`;

/** One clock on a driven page: its element, its wall clock and its timers. */
function clock({ down = false, start = '0:00', stopAt = null } = {}) {
  let now = 1_800_000_000_000;
  let id = 0;
  const timers = new Map();
  const el = { id: 'f5', textContent: start, getAttribute: (name) => (name === 'data-count' ? (down ? 'down' : 'up') : name === 'data-stop-at' ? stopAt : start) };
  const root = { classList: { add() {}, remove() {} } };
  const document = { readyState: 'complete', querySelector: (q) => (q === '.scoreboard-clock' ? el : root) };
  const setTimeout = (run, ms) => { timers.set(++id, { run, at: now + ms }); return id; };
  const clearTimeout = (key) => timers.delete(key);
  const api = new Function('document', 'Date', 'setTimeout', 'clearTimeout',
    `${MACHINE}\n${matchClockJs('scoreboard')}\nreturn { current: noacgCurrent, start: startMatchClock, stop: stopMatchClock, reset: resetMatchClock, update: function (v) { matchClockUpdate('f5', v); } };`,
  )(document, { now: () => now }, setTimeout, clearTimeout);
  return {
    ...api,
    el,
    /** What update() does: the raw text lands in the element first. */
    send(value) { el.textContent = value; api.update(value); },
    now: () => now,
    timers: () => timers.size,
    /** Time passes and no timer runs: a hidden page, or several rows played at once. */
    late(ms) { now += ms; },
    wait(ms) {
      const until = now + ms;
      for (;;) {
        const [key, next] = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (!next) break;
        timers.delete(key);
        now = next.at;
        next.run();
      }
      now = until;
    },
  };
}
const reads = (c, text, why) => assert.equal(c.el.textContent, text, why);

test('sixty stoppages part-way into a second cost no time, either way, and a stop never moves what is shown', () => {
  for (const [down, start, end] of [[false, '0:00', '5:30'], [true, '12:00', '6:30']]) {
    const c = clock({ down, start });
    for (let i = 0; i < 60; i += 1) {
      c.start(); c.wait(5500);
      const shown = c.el.textContent;
      c.stop(); c.wait(700);
      reads(c, shown, `stop ${i}`);
    }
    reads(c, end);
    assert.equal(c.timers(), 0, 'a held clock repaints nothing');
  }
});

test('a clock started again paints each second as it changes', () => {
  const c = clock();
  c.start(); c.wait(1700); c.stop(); c.wait(5000);
  c.start(); c.wait(299); reads(c, '0:01');
  c.wait(1); reads(c, '0:02');
  c.wait(1000); reads(c, '0:03');
});

test('Reset and a typed time start on a whole second', () => {
  const c = clock();
  c.start(); c.wait(1700); c.reset();
  c.start(); c.wait(999); reads(c, '0:00');
  c.wait(1); reads(c, '0:01');
  c.wait(700); c.stop();
  c.send('4:30'); c.start(); c.wait(999); reads(c, '4:30');
  c.wait(1); reads(c, '4:31');
});

test('a held value from the wire brings the part of its second, and a new origin moves the repaint', () => {
  const c = clock();
  c.send('1:05@p700/0:00/0:00'); reads(c, '1:05');
  c.start(); c.wait(300); reads(c, '1:06');
  c.send(`2:00@${c.now() - 900}/0:00/0:00`); reads(c, '2:00');
  c.wait(100); reads(c, '2:01');
});

test('a countdown ends at zero, keeps nothing and does not start again', () => {
  const c = clock({ down: true, start: '0:03' });
  c.start(); c.wait(3400); reads(c, '0:00');
  assert.equal(c.timers(), 0);
  c.start(); c.wait(5000); reads(c, '0:00');
  c.send('0:10'); c.start(); c.wait(1000); reads(c, '0:09', 'a typed time runs from its own second');
});

test('a clock that counts up ends at its stop, keeps nothing and does not start again (#4737)', () => {
  const c = clock({ stopAt: '20:00' });
  const press = () => { c.current.clock = 'running'; c.start(); };
  c.send('19:57'); press(); c.wait(2700); c.stop(); reads(c, '19:59'); c.wait(5000);
  press(); c.wait(299); reads(c, '19:59');
  c.wait(1); reads(c, '20:00');
  assert.equal(c.timers(), 0);
  assert.equal(c.current.clock, 'stopped');
  c.wait(60_000); reads(c, '20:00');
  c.stop(); reads(c, '20:00');
  press(); c.wait(5000); reads(c, '20:00');
  assert.equal(c.current.clock, 'stopped');
  c.send(`19:50@${c.now() - 24_300}/0:00/19:50`); reads(c, '20:00', 'a page that loads again after the stop');
  c.wait(1000); assert.equal(c.timers(), 0);
  c.send('5:00'); c.wait(3000); reads(c, '5:00', 'a time typed after the stop waits');
  press(); c.wait(1000); reads(c, '5:01');
  c.reset(); reads(c, '0:00');
});

test('a time typed at or past the stop stands as typed and does not run (#4737)', () => {
  for (const [typed, shows] of [['20:00', '20:00'], ['25:10', '25:10']]) {
    const c = clock({ stopAt: '20:00' });
    c.start(); c.wait(2000);
    c.send(typed); c.wait(9000); reads(c, shows);
    assert.equal(c.timers(), 0);
    c.start(); c.wait(3000); reads(c, shows);
  }
});

test('a clock runs on past a stop that is none: no time, not later than its start, or on a countdown (#4737)', () => {
  for (const stopAt of [null, '', '20', '1:00:00', '0:75', 'soon', '0:00']) {
    const c = clock({ stopAt });
    c.send('19:59'); c.start(); c.wait(3000); reads(c, '20:02', String(stopAt));
  }
  const later = clock({ start: '45:00', stopAt: '45:00' });
  later.start(); later.wait(3000); reads(later, '45:03');
  const down = clock({ down: true, start: '0:30', stopAt: '0:40' });
  down.start(); down.wait(3000); reads(down, '0:27');
});

test('Start pressed at zero leaves the clock stopped, so the next Start is not refused (#4175)', () => {
  const c = clock({ down: true, start: '0:03' });
  const press = () => { c.current.clock = 'running'; c.start(); };
  press(); c.wait(4000); assert.equal(c.current.clock, 'stopped');
  press(); c.wait(100); assert.equal(c.current.clock, 'stopped');
  reads(c, '0:00');
  assert.equal(c.timers(), 0);
});

test('a time that arrives after the end, before the last repaint, waits for Start (#4872)', () => {
  for (const [opts, next, runs] of [[{ down: true, start: '0:30' }, '0:45', '0:44'], [{ stopAt: '0:30' }, '0:10', '0:11']]) {
    for (const value of [next, `${next}@/0:30/${next}~bella`, `${next}@0z1/0:30/${next}~bella`]) {
      const c = clock(opts);
      const press = () => { c.current.clock = 'running'; c.start(); };
      press(); c.wait(500); c.late(40_000);
      c.send(value); reads(c, next, value);
      assert.equal(c.current.clock, 'stopped', 'Start is offered');
      assert.equal(c.timers(), 0);
      c.wait(5000); reads(c, next, value);
      press(); c.wait(1000); reads(c, runs);
    }
    const c = clock(opts);
    c.start(); c.late(10_000);
    c.send(next); c.wait(5000);
    reads(c, opts.down ? '0:40' : '0:15', 'one that has not ended runs on from the typed time');
  }
});

test('one paint that throws costs that repaint, not the clock', () => {
  const c = clock();
  c.start(); c.wait(1500);
  let text = c.el.textContent;
  let broken = true;
  Object.defineProperty(c.el, 'textContent', { get: () => text, set(v) { if (broken) { broken = false; throw new Error('paint'); } text = v; } });
  assert.throws(() => c.wait(1000));
  c.wait(1000);
  assert.ok(Number(text.split(':')[1]) >= 3, text);
});
