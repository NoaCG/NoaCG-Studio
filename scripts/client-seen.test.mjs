// guards: src/control/clientSeen.ts
//
// An operator page's report of its build: on time, never twice at once, never throwing, and a
// Bridge is told soon after it answers and in every report after that.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { ABSENT_SKIPS, REPORT_EVERY_MS, SOON_MS, noteBridge, reportWithin, startClientReport } = await import('../src/control/clientSeen.ts');

/** A page whose clock runs only when told: `next` fires the one armed timer. */
function page(answers) {
  const sent = [];
  const waits = [];
  let armed = null;
  const stop = startClientReport({
    send: async (bridges) => {
      sent.push(bridges);
      const answer = answers.shift() ?? 'ok';
      if (answer === 'throw') throw new Error('offline');
      return answer;
    },
    setTimer: (ms, run) => {
      assert.equal(armed, null, 'one timer at a time');
      waits.push(ms);
      armed = run;
      return () => { armed = null; };
    },
  });
  return {
    sent, waits, stop,
    armed: () => armed !== null,
    next: async () => {
      const run = armed;
      armed = null;
      run();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test('it reports soon after the page opens, then every five minutes, and stops with the page', async () => {
  const p = page([]);
  await p.next();
  await p.next();
  assert.deepEqual(p.waits, [SOON_MS, REPORT_EVERY_MS, REPORT_EVERY_MS]);
  assert.deepEqual(p.sent, [[], []]);
  p.stop();
  assert.equal(p.armed(), false);
});

test('a page closed while its report is out arms nothing more', async () => {
  let answer;
  let armed = 0;
  const stop = startClientReport({
    send: () => new Promise((resolve) => { answer = resolve; }),
    setTimer: (_ms, run) => { armed += 1; if (armed === 1) setImmediate(run); return () => {}; },
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  stop();
  answer('ok');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(armed, 1);
});

test('a Bridge is told soon after it answers, then in every report, by its address\'s last version', async () => {
  const p = page([]);
  await p.next();
  noteBridge('http://127.0.0.1:1', '0.14.0');
  assert.equal(p.waits.at(-1), SOON_MS);
  await p.next();
  // The same answer again hurries nothing.
  const armed = p.waits.length;
  noteBridge('http://127.0.0.1:1', '0.14.0');
  assert.equal(p.waits.length, armed);
  await p.next();
  // That Bridge was updated, and a second one is too old to name its version.
  noteBridge('http://127.0.0.1:1', '0.15.0');
  noteBridge('http://127.0.0.1:2', undefined);
  await p.next();
  p.stop();
  noteBridge('http://127.0.0.1:3', '0.15.0');
  assert.equal(p.armed(), false);
  assert.deepEqual(p.sent, [[], ['0.14.0'], ['0.14.0'], ['0.15.0', 'unknown']]);
});

test('a Bridge heard while a report is out is told right after it, and a failed report changes nothing', async () => {
  let release;
  const waits = [];
  let run;
  let calls = 0;
  const stop = startClientReport({
    send: () => { calls += 1; return calls === 1 ? new Promise((resolve, reject) => { release = reject; }) : Promise.resolve('ok'); },
    setTimer: (ms, next) => { waits.push(ms); run = next; return () => {}; },
  });
  run();
  noteBridge('http://127.0.0.1:4', '0.13.0');
  assert.deepEqual(waits, [SOON_MS]);
  release(new Error('offline'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(waits, [SOON_MS, SOON_MS]);
  stop();
});

test('a server without the function is asked again after an hour', async () => {
  const p = page(['absent', 'ok']);
  for (let i = 0; i < 1 + ABSENT_SKIPS; i++) await p.next();
  assert.equal(p.sent.length, 1);
  await p.next();
  assert.equal(p.sent.length, 2);
  p.stop();
});

test('a send that never settles is given up and cancelled, so the next report still comes', async () => {
  let signal;
  assert.equal(await reportWithin(5, (s) => { signal = s; return new Promise(() => {}); }), 'failed');
  assert.equal(signal.aborted, true);
  assert.equal(await reportWithin(1_000, async () => 'absent'), 'absent');
  await assert.rejects(reportWithin(1_000, async () => { throw new Error('offline'); }), /offline/);
});
