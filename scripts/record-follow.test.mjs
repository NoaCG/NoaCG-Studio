// guards: src/backend/recordFollow.ts
//
// THE LIVE DOCK FOLLOWS ITS RECORD (#3377): when a read of the record's stored identity asks the
// page to catch up, and the loop that asks. Only on a server move this page does not hold, so a
// stuck edit of its own never turns the read into a pass on every tick; a catch-up that did not
// bring the record up is tried again, less often; a stalled request never stops the follow. Pure,
// in Node; the dock following a mark saved in another browser is e2e/configured/live-ready.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { catchUpDue, followRecord } = await import('../src/backend/recordFollow.ts');

const T1 = '2026-12-10T18:00:00.000Z';
const T2 = '2026-12-10T18:00:05.000Z';
const T3 = '2026-12-10T18:00:09.000Z';

test('a personal record: a server version this page does not hold catches up, once per move', () => {
  assert.equal(catchUpDue(undefined, T2, T1, false), true, 'the first read finds the server moved');
  assert.equal(catchUpDue(T2, T2, T1, false), false, 'the same server version is not asked twice');
  assert.equal(catchUpDue(T2, T3, T1, false), true, 'the server moved again');
  assert.equal(catchUpDue(undefined, T1, T1, false), false, 'in step');
});

test('a personal record: no client clocks are compared, so a dock whose clock runs ahead still follows', () => {
  assert.equal(catchUpDue(undefined, T1, T3, false), true);
});

test('a personal record this page does not hold is brought up', () => {
  assert.equal(catchUpDue(undefined, T1, null, false), true);
});

test('a team record: compared as instants, and nothing while this page owes an edit', () => {
  assert.equal(catchUpDue(undefined, '2026-12-10T18:00:05+00:00', T1, true), true);
  assert.equal(catchUpDue(undefined, '2026-12-10T18:00:00+00:00', T1, true), false, 'the same instant spelled otherwise');
  assert.equal(catchUpDue(undefined, T2, null, true), false, 'its own save brings the record up');
});

test('an unreadable identity asks nothing', () => {
  assert.equal(catchUpDue(undefined, null, T1, false), false);
});

/** A page and a server driven by hand: `tick()` runs the interval once and settles. */
function harness({ server = T1, local = T1, bringsUp = true } = {}) {
  const state = { server, local, bringsUp, catchUps: 0, reads: 0, hang: false };
  let run = null;
  let online = null;
  const io = {
    read: () => ({ id: 'p1', updatedAt: state.local }),
    stored: () => {
      state.reads++;
      return state.hang ? new Promise(() => {}) : Promise.resolve(state.server);
    },
    mine: (s) => s.updatedAt,
    team: () => false,
    catchUp: async () => {
      state.catchUps++;
      if (state.pushes) state.server = state.local;
      else if (state.bringsUp) state.local = state.server;
    },
    every: (r) => {
      run = r;
      return () => (run = null);
    },
    online: (r) => {
      online = r;
      return () => (online = null);
    },
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    state,
    start: async () => {
      const stop = followRecord(io, 15_000);
      await settle();
      return stop;
    },
    tick: async () => {
      run?.();
      await settle();
    },
    online: async () => {
      online?.();
      await settle();
    },
    running: () => run !== null,
  };
}

test('the loop: asks at once, catches up on a move, then reads quietly', async () => {
  const h = harness({ server: T2, local: T1 });
  await h.start();
  assert.equal(h.state.catchUps, 1, 'the first read found the server ahead');
  assert.equal(h.state.local, T2);
  await h.tick();
  await h.tick();
  assert.equal(h.state.catchUps, 1, 'nothing more while the server stays');
  h.state.server = T3;
  await h.tick();
  assert.equal(h.state.catchUps, 2, 'the next move is followed');
});

test('the loop: a catch-up that did not bring the record up is tried again, less often', async () => {
  const h = harness({ server: T2, local: T1, bringsUp: false });
  await h.start();
  assert.equal(h.state.catchUps, 1);
  await h.tick(); // skipped once
  assert.equal(h.state.catchUps, 1);
  await h.tick();
  assert.equal(h.state.catchUps, 2, 'tried again');
  await h.tick();
  await h.tick(); // skipped twice
  assert.equal(h.state.catchUps, 2);
  h.state.bringsUp = true;
  await h.tick();
  assert.equal(h.state.catchUps, 3);
  assert.equal(h.state.local, T2, 'brought up at last');
  await h.tick();
  assert.equal(h.state.catchUps, 3, 'and quiet after');
});

test('the loop: a page ahead with its own unsent edit pushes it once, and a refused push backs off', async () => {
  const pushed = harness({ server: T1, local: T2, bringsUp: false });
  pushed.state.pushes = true;
  await pushed.start();
  for (let i = 0; i < 12; i++) await pushed.tick();
  assert.equal(pushed.state.catchUps, 1, 'the pass pushed it, and the server then matches');
  const refused = harness({ server: T1, local: T2, bringsUp: false });
  await refused.start();
  for (let i = 0; i < 12; i++) await refused.tick();
  assert.ok(refused.state.catchUps <= 4, `backed off: ${refused.state.catchUps} passes in 13 reads`);
});

test('the loop: coming back online asks at once, and the stop ends it', async () => {
  const h = harness();
  const stop = await h.start();
  h.state.server = T2;
  await h.online();
  assert.equal(h.state.catchUps, 1);
  stop();
  assert.equal(h.running(), false);
});

test('the loop: a read that never answers does not stop the follow', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  h.state.hang = true;
  const stop = followRecord(
    {
      read: () => ({ updatedAt: h.state.local }),
      stored: () => (h.state.hang ? new Promise(() => {}) : Promise.resolve(h.state.server)),
      mine: (s) => s.updatedAt,
      team: () => false,
      catchUp: async () => {
        h.state.catchUps++;
        h.state.local = h.state.server;
      },
      every: (r) => {
        h.tickNow = r;
        return () => {};
      },
      online: () => () => {},
    },
    15_000,
  );
  t.mock.timers.tick(20_000);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  h.state.hang = false;
  h.state.server = T2;
  h.tickNow(); // skipped: the stalled read counted as a failure
  await new Promise((resolve) => setImmediate(resolve));
  h.tickNow();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.state.catchUps, 1, 'the follow went on after the stalled read');
  stop();
});
