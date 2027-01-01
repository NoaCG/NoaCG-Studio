// guards: src/output/inSync.ts, src/output/main.ts
//
// IN SYNC on the numbered road (#3170): the renderer says it is catching up once its follower has
// been busy past the grace, and says it is in sync again only after a tail read has reached the end
// of the log. A read that failed ends the follower's walk too, with the rows after the cursor never
// read. Driven here through the real follower (src/control/seqFollow.ts) with the clock and the log
// faked, and the wiring in src/output/main.ts is checked against the same three calls.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { createSeqFollower, HELD_RETRY_MS, SEQ_TAIL_PAGE } = await import('../src/control/seqFollow.ts');
const { REORDER_WINDOW_MS } = await import('../src/control/logFollow.ts');
const { CATCH_UP_GRACE_MS, createCatchUp } = await import('../src/output/inSync.ts');

const row = (seq) => ({ id: 1000 + seq, seq, graphic: 'G', msg: { t: 'update' } });

/** A follower over a fake log, wired to the readiness flag the way main.ts wires it. Each read
 *  takes `readMs` and fails while `failing` is above zero. */
function rig(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = new Map();
  const reports = [];
  const applied = [];
  let failing = 0;
  let readMs = 0;
  const catchUp = createCatchUp(CATCH_UP_GRACE_MS, () => reports.push(catchUp.catchingUp));
  const follower = createSeqFollower({
    from: 0,
    epoch: 'E1',
    tail: async (after) => {
      catchUp.reading();
      if (readMs > 0) await new Promise((resolve) => setTimeout(resolve, readMs));
      if (failing > 0) {
        failing -= 1;
        return null;
      }
      const rows = [...log.values()].filter((r) => r.seq > after).slice(0, SEQ_TAIL_PAGE);
      return { epoch: 'E1', rows, head: { seq: Math.max(0, ...log.keys()), graphics: {} } };
    },
    onRows: (rows) => applied.push(...rows.map((r) => r.seq)),
    onBusy: catchUp.busy,
    onLevel: catchUp.level,
  });
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    follower,
    catchUp,
    reports,
    applied,
    commit: (...seqs) => seqs.forEach((s) => log.set(s, row(s))),
    fail: (n) => (failing = n),
    readTakes: (ms) => (readMs = ms),
    wait: async (ms) => {
      for (let left = ms; left > 0; left -= 100) {
        t.mock.timers.tick(Math.min(100, left));
        await settle();
      }
    },
  };
}

test('a tail read that FAILS after the grace keeps the output catching up until a read reaches the end', async (t) => {
  const r = rig(t);
  r.commit(1, 2, 3);
  r.readTakes(CATCH_UP_GRACE_MS + 1_000);
  r.fail(1);
  // The head says rows 1..3 exist; no frame brings them, so the follower reads the tail.
  r.follower.announce('E1', 3);
  await r.wait(REORDER_WINDOW_MS + CATCH_UP_GRACE_MS + 100);
  assert.equal(r.catchUp.catchingUp, true, 'busy past the grace is catching up');
  // The read fails: the walk ends and the follower is not busy, yet nothing after the cursor was read.
  await r.wait(1_000);
  assert.deepEqual(r.applied, []);
  assert.equal(r.catchUp.catchingUp, true, 'a failed read is not in sync');
  // The retry reaches the end of the log: now the output shows what the log says.
  r.readTakes(0);
  await r.wait(HELD_RETRY_MS + 100);
  assert.deepEqual(r.applied, [1, 2, 3]);
  assert.equal(r.catchUp.catchingUp, false);
  assert.deepEqual(r.reports, [true, false]);
});

test('reads that keep failing quickly still show as catching up once the grace has passed', async (t) => {
  const r = rig(t);
  r.commit(1);
  r.fail(1_000);
  r.follower.announce('E1', 1);
  await r.wait(REORDER_WINDOW_MS + CATCH_UP_GRACE_MS + 1_000);
  assert.deepEqual(r.applied, []);
  assert.equal(r.catchUp.catchingUp, true);
  r.fail(0);
  await r.wait(HELD_RETRY_MS + 100);
  assert.deepEqual(r.applied, [1]);
  assert.equal(r.catchUp.catchingUp, false);
  assert.deepEqual(r.reports, [true, false], 'one report each way, however many reads failed');
});

test('a normal catch-up (a slow read that reaches the end) reports catching up, then in sync', async (t) => {
  const r = rig(t);
  r.commit(1, 2);
  r.readTakes(CATCH_UP_GRACE_MS + 1_000);
  r.follower.announce('E1', 2);
  await r.wait(REORDER_WINDOW_MS + CATCH_UP_GRACE_MS + 100);
  assert.equal(r.catchUp.catchingUp, true);
  await r.wait(1_000);
  assert.deepEqual(r.applied, [1, 2]);
  assert.equal(r.catchUp.catchingUp, false);
  assert.deepEqual(r.reports, [true, false]);
});

test('a reorder that closes within the grace never reports catching up', async (t) => {
  const r = rig(t);
  r.follower.offer({ epoch: 'E1', rows: [row(2)] });
  r.follower.offer({ epoch: 'E1', rows: [row(1)] });
  r.commit(1, 2, 3);
  r.follower.announce('E1', 3);
  await r.wait(REORDER_WINDOW_MS + CATCH_UP_GRACE_MS + 1_000);
  assert.deepEqual(r.applied, [1, 2, 3]);
  assert.equal(r.catchUp.catchingUp, false);
  assert.deepEqual(r.reports, []);
});

test('the renderer wires the flag as this rig does: a mark before each tail read, onBusy and onLevel', () => {
  const main = readFileSync(new URL('../src/output/main.ts', import.meta.url), 'utf8');
  const follow = main.slice(main.indexOf('followSeqLog({'));
  const call = follow.slice(0, follow.indexOf('onEpoch:'));
  assert.match(call, /tail: async \(after, epoch\) => \{\s*catchUp\.reading\(\);\s*lateness\.reading\(\);\s*resend\.reading\(\);/);
  assert.match(call, /onBusy: catchUp\.busy,/);
  assert.match(call, /onLevel: \(asked\) => \{\s*catchUp\.level\(\);\s*lateness\.level\(\);\s*resend\.level\(asked\);\s*\},/);
});
