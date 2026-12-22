// guards: src/control/clientSeen.ts
//
// An operator page's report of its build: on time, never twice at once, never throwing, and a
// Bridge heard while the server was away is still told.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { ABSENT_SKIPS, FIRST_REPORT_MS, REPORT_EVERY_MS, noteBridge, startClientReport } = await import('../src/control/clientSeen.ts');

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
  assert.deepEqual(p.waits, [FIRST_REPORT_MS, REPORT_EVERY_MS, REPORT_EVERY_MS]);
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

test('a Bridge is told once, and kept through reports that did not land', async () => {
  noteBridge('0.15.0');
  noteBridge('0.15.0');
  noteBridge(undefined);
  const p = page(['failed', 'throw', 'ok', 'ok']);
  for (let i = 0; i < 4; i++) await p.next();
  p.stop();
  assert.deepEqual(p.sent, [['0.15.0', 'unknown'], ['0.15.0', 'unknown'], ['0.15.0', 'unknown'], []]);
});

test('a server without the function is asked again after an hour', async () => {
  const p = page(['absent', 'ok']);
  for (let i = 0; i < 1 + ABSENT_SKIPS; i++) await p.next();
  assert.equal(p.sent.length, 1);
  await p.next();
  assert.equal(p.sent.length, 2);
  p.stop();
});
