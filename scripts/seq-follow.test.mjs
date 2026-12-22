// guards: src/control/seqFollow.ts
//
// The sequence follower (Phase 6 Step 2, migration 0071): numbered rows are applied once and in
// seq order; a frame ahead of the cursor is held for the reorder window and drains when the gap
// closes; a gap still open is ONE tail read; a tail answer is authoritative over gaps (a prune);
// another epoch (unpublish + republish) starts the log again; and a refill leaves out only the
// animations a later play/stop of the same graphic replaces. Run in Node with the clock and the
// log faked. The wiring - Realtime, the poll, the renderer and the pages - is read in
// src/control/hostedControl.ts (followSeqLog) and src/output/main.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { HELD_RETRY_MS, MAX_TAIL_PAGES, SEQ_TAIL_PAGE, createSeqFollower, seqJoinRetryDelay, supersededAnimations } = await import('../src/control/seqFollow.ts');
const { REORDER_WINDOW_MS, REJOIN_REFILL_SPREAD_MS } = await import('../src/control/logFollow.ts');

const row = (seq, graphic = 'G', t = 'update') => ({ id: 1000 + seq, seq, graphic, msg: { t } });

/**
 * A follower over a fake numbered log. `commit` makes rows readable by the tail (which, like the
 * RPC, answers rows after the cursor in seq order), `frame` delivers one on the live channel,
 * `wait` moves the timers and lets the walk's awaits settle.
 */
function rig(t, { from = 0, epoch = 'E1', random } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = { epoch, rows: new Map() };
  const applied = [];
  const batches = [];
  const reads = [];
  const epochs = [];
  const heads = [];
  const busy = [];
  const levels = [];
  let failNext = 0;
  let holes = 0;
  let duringRead = null;
  const follower = createSeqFollower({
    from,
    epoch,
    tail: async (after, asked) => {
      reads.push([after, asked]);
      const hook = duringRead;
      duringRead = null;
      if (hook) await hook();
      if (failNext > 0) {
        failNext -= 1;
        return null;
      }
      if (asked !== null && asked !== log.epoch) return { epoch: log.epoch, rows: [], reset: true };
      const rows = [...log.rows.values()].filter((r) => r.seq > after).sort((a, b) => a.seq - b.seq).slice(0, SEQ_TAIL_PAGE);
      const top = Math.max(0, ...log.rows.keys());
      return { epoch: log.epoch, rows, head: { seq: top, graphics: { G: { rev: top } } } };
    },
    onRows: (rows, replayed) => {
      batches.push({ seqs: rows.map((r) => r.seq), replayed });
      applied.push(...rows.map((r) => r.seq));
    },
    onEpoch: (e, reset) => epochs.push([e, reset]),
    onHead: (head, e) => heads.push([head.seq, e]),
    onBusy: (b) => busy.push(b),
    onHole: () => (holes += 1),
    onLevel: () => levels.push(true),
    random,
  });
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    follower,
    log,
    applied,
    batches,
    reads,
    epochs,
    heads,
    busy,
    levels,
    failNext: (n) => (failNext = n),
    holes: () => holes,
    duringNextRead: (fn) => (duringRead = fn),
    commit: (...seqs) => seqs.forEach((s) => log.rows.set(s, row(s))),
    frame: (seqs, e = log.epoch, head) => follower.offer({ epoch: e, rows: seqs.map((s) => row(s)), ...(head ? { head } : {}) }),
    settle,
    wait: async (ms) => {
      t.mock.timers.tick(ms);
      await settle();
    },
  };
}

test('contiguous frames apply at once, in seq order, and nothing is read', async (t) => {
  const r = rig(t);
  r.frame([1, 2, 3]);
  r.frame([4]);
  assert.deepEqual(r.applied, [1, 2, 3, 4]);
  assert.equal(r.follower.cursor, 4);
  await r.wait(1000);
  assert.deepEqual(r.reads, []);
});

test('a frame whose rows arrive shuffled is applied in seq order', (t) => {
  const r = rig(t);
  r.follower.offer({ epoch: 'E1', rows: [row(2), row(3), row(1)] });
  assert.deepEqual(r.applied, [1, 2, 3]);
});

test('a frame ahead of the cursor is HELD and drains the moment the gap closes, with no read', async (t) => {
  const r = rig(t);
  r.frame([3, 4]);
  assert.deepEqual(r.applied, []);
  await r.wait(REORDER_WINDOW_MS - 5);
  r.frame([1, 2]);
  assert.deepEqual(r.applied, [1, 2, 3, 4]);
  await r.wait(REORDER_WINDOW_MS * 4);
  assert.deepEqual(r.reads, [], 'a reorder inside the window costs no RPC');
});

test('a gap still open after the window is ONE tail read from the cursor, which fills it', async (t) => {
  const r = rig(t);
  r.commit(1, 2, 3);
  r.frame([3]);
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.reads, [[0, 'E1']]);
  assert.deepEqual(r.applied, [1, 2, 3]);
  assert.deepEqual(r.batches, [{ seqs: [1, 2, 3], replayed: true }]);
});

test('a duplicate or older frame is dropped, so a row applies once whichever road brought it', async (t) => {
  const r = rig(t, { from: 5 });
  r.frame([4, 5]);
  r.frame([6]);
  r.frame([6]);
  assert.deepEqual(r.applied, [6]);
});

test('a tail answer is authoritative: the cursor moves over a pruned gap and never waits on it', async (t) => {
  const r = rig(t, { from: 10 });
  // Rows 11..19 were pruned (7-day retention); the log holds 20 and 21.
  r.commit(20, 21);
  r.frame([21]);
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.applied, [20, 21]);
  assert.equal(r.follower.cursor, 21);
  r.frame([22]);
  assert.deepEqual(r.applied, [20, 21, 22], 'the next frame is contiguous with the moved cursor');
});

test('refills are single-flight: a hole during a walk runs one more walk, not one per frame', async (t) => {
  const r = rig(t);
  r.commit(1, 2, 3, 4, 5, 6);
  const walking = r.follower.refill();
  r.follower.refill();
  r.follower.refill();
  await walking;
  await r.settle();
  assert.equal(r.reads.length, 2, 'one walk, then exactly one more for the calls made during it');
  assert.deepEqual(r.applied, [1, 2, 3, 4, 5, 6]);
});

test('a full page keeps reading from the last row until a short page', async (t) => {
  const r = rig(t);
  const total = SEQ_TAIL_PAGE + 3;
  for (let s = 1; s <= total; s += 1) r.commit(s);
  await r.follower.refill();
  assert.equal(r.follower.cursor, total);
  assert.deepEqual(r.reads.map((x) => x[0]), [0, SEQ_TAIL_PAGE]);
});

test('a failed read changes nothing, and the held frame is still there for the next read', async (t) => {
  const r = rig(t);
  r.commit(1, 2);
  r.failNext(1);
  r.frame([2]);
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.applied, []);
  assert.equal(r.follower.cursor, 0);
  await r.follower.refill();
  assert.deepEqual(r.applied, [1, 2]);
});

test('a failed read with rows still held tries again a second later, not at the 30 s poll', async (t) => {
  const r = rig(t);
  r.commit(1, 2);
  r.failNext(1);
  r.frame([2]);
  await r.wait(REORDER_WINDOW_MS);
  assert.equal(r.reads.length, 1);
  assert.deepEqual(r.applied, []);
  await r.wait(HELD_RETRY_MS);
  assert.equal(r.reads.length, 2);
  assert.deepEqual(r.applied, [1, 2]);
});

test('a hole is counted once, when its window runs out; a reorder or a retry after a failed read is none', async (t) => {
  const r = rig(t);
  r.frame([2]);
  await r.wait(REORDER_WINDOW_MS - 5);
  r.frame([1]);
  await r.wait(REORDER_WINDOW_MS);
  assert.equal(r.holes(), 0, 'a gap closed inside the window was a reorder, not a hole');
  r.commit(1, 2, 3, 4);
  r.failNext(1);
  r.frame([4]);
  await r.wait(REORDER_WINDOW_MS);
  assert.equal(r.holes(), 1);
  await r.wait(HELD_RETRY_MS);
  assert.deepEqual(r.applied, [1, 2, 3, 4]);
  assert.equal(r.holes(), 1, 'the retry filled the same hole');
});

test('another epoch in a frame (unpublish + republish) starts the log again from 1', async (t) => {
  const r = rig(t, { from: 900 });
  r.log.epoch = 'E2';
  r.frame([1, 2], 'E2');
  assert.deepEqual(r.epochs, [['E2', true]]);
  assert.deepEqual(r.applied, [1, 2], 'seq 1 of the new log is not "older than 900"');
  assert.equal(r.follower.epoch, 'E2');
});

test('a reset answer (the poll found another epoch) re-reads the new log from 0', async (t) => {
  const r = rig(t, { from: 900 });
  r.log.epoch = 'E2';
  r.log.rows.clear();
  r.commit(1, 2, 3);
  await r.follower.refill();
  assert.deepEqual(r.epochs, [['E2', true]]);
  assert.deepEqual(r.reads, [[900, 'E1'], [0, 'E2']]);
  assert.deepEqual(r.applied, [1, 2, 3]);
});

test('a follower that knew no epoch (no head at resolve) LEARNS the first one: no reset, no re-read', async (t) => {
  const r = rig(t, { from: 3, epoch: null });
  r.log.epoch = 'E7';
  r.commit(1, 2, 3, 4);
  r.frame([4], 'E7');
  assert.equal(r.follower.epoch, 'E7');
  assert.deepEqual(r.epochs, [['E7', false]]);
  assert.deepEqual(r.applied, [4], 'rows 1..3 were already applied (a renderer\'s catch-up) and are not replayed');
});

test('an answer read under an epoch the follower has left since is thrown away and read again', async (t) => {
  const r = rig(t, { from: 900 });
  r.commit(901);
  // While the read (asked under E1) is out, a frame of the republished log arrives.
  r.duringNextRead(async () => {
    r.log.epoch = 'E2';
    r.log.rows.clear();
    r.commit(1, 2);
    r.frame([1], 'E2');
  });
  await r.follower.refill();
  assert.equal(r.follower.epoch, 'E2');
  assert.deepEqual(r.applied, [1, 2], 'nothing of the dead log (901) is applied after the switch');
  assert.deepEqual(r.epochs, [['E2', true]], 'and the follower never flips back to E1');
});

test('a head is handed on only once every row up to it is applied, and never makes the follower act', async (t) => {
  const r = rig(t);
  r.frame([], 'E1', { seq: 9, graphics: { G: { rev: 3, on: true } } });
  await r.wait(1000);
  assert.deepEqual(r.heads, [], 'rows 1..9 are not here yet, so neither is the revision they carry');
  assert.deepEqual(r.applied, []);
  assert.deepEqual(r.reads, [], 'a summary ahead of the cursor is not a hole');
  r.frame([1, 2], 'E1', { seq: 2, graphics: { G: { rev: 2 } } });
  assert.deepEqual(r.heads, [[2, 'E1']]);
});

test('a tail answer\'s head is handed on with its rows', async (t) => {
  const r = rig(t);
  r.commit(1, 2, 3);
  await r.follower.refill();
  assert.deepEqual(r.applied, [1, 2, 3]);
  assert.deepEqual(r.heads, [[3, 'E1']]);
});

test('holding rows or reading the tail is BUSY, and level again says so', async (t) => {
  const r = rig(t);
  r.commit(1, 2, 3);
  r.frame([3]);
  assert.deepEqual(r.busy, [true], 'a held row makes the follower busy at once');
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.applied, [1, 2, 3]);
  assert.deepEqual(r.busy, [true, false]);
  r.frame([4]);
  assert.deepEqual(r.busy, [true, false], 'a contiguous frame never makes it busy');
});

test('the first join refills at once; a rejoin refills after a random spread', async (t) => {
  const r = rig(t, { random: () => 0.5 });
  r.follower.joined();
  await r.settle();
  assert.equal(r.reads.length, 1);
  r.follower.joined();
  await r.wait(REJOIN_REFILL_SPREAD_MS / 2 - 1);
  assert.equal(r.reads.length, 1);
  await r.wait(1);
  assert.equal(r.reads.length, 2);
});

test('stop() ends everything: no timer fires and no read starts afterwards', async (t) => {
  const r = rig(t);
  r.commit(1, 2);
  r.frame([2]);
  r.follower.stop();
  await r.wait(REORDER_WINDOW_MS * 10);
  assert.deepEqual(r.reads, []);
  r.frame([1]);
  assert.deepEqual(r.applied, []);
});

// THE HEAD ANNOUNCEMENT (#1802, migration 0109): the database says where the head stands a few
// seconds after a write, so a lost frame with no later row is found then, not at the 30 s poll.
test('a lost last frame with no later row is read at the head announcement, not at the poll (#1802)', async (t) => {
  const r = rig(t);
  r.commit(1, 2, 3);
  r.frame([1, 2]);
  // Frame 3 is lost, and the production goes quiet: no later frame shows a gap.
  await r.wait(10_000);
  assert.deepEqual(r.reads, [], 'nothing on the socket says the follower is behind');
  r.follower.announce('E1', 3);
  assert.deepEqual(r.reads, [], 'the frame it names gets the reorder window first');
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.reads, [[2, 'E1']], 'one tail read from the cursor');
  assert.deepEqual(r.applied, [1, 2, 3]);
  assert.equal(r.holes(), 1, 'counted as the hole it is');
  r.follower.announce('E1', 3);
  await r.wait(REORDER_WINDOW_MS);
  assert.equal(r.reads.length, 1, 'the same head announced again costs nothing once level');
});

test('an announcement whose frame arrives inside the window costs no read; level costs nothing', async (t) => {
  const r = rig(t, { from: 2 });
  r.follower.announce('E1', 2);
  r.follower.announce('E1', 1);
  await r.wait(REORDER_WINDOW_MS * 4);
  assert.deepEqual(r.reads, []);
  r.follower.announce('E1', 3);
  await r.wait(REORDER_WINDOW_MS - 5);
  r.frame([3]);
  await r.wait(REORDER_WINDOW_MS * 4);
  assert.deepEqual(r.reads, [], 'the frame was late, not lost');
  assert.deepEqual(r.applied, [3]);
  assert.equal(r.holes(), 0);
});

test('a frame that drains inside the window does not cancel a hole the announcement still names', async (t) => {
  const r = rig(t, { from: 2 });
  r.commit(3, 4);
  r.follower.announce('E1', 4);
  r.frame([3]);
  assert.deepEqual(r.applied, [3]);
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.reads, [[3, 'E1']], 'row 4 is still missing, so the tail is read');
  assert.deepEqual(r.applied, [3, 4]);
});

test('an announcement in another epoch (a republish) is one read, and the read starts the log again', async (t) => {
  const r = rig(t, { from: 900 });
  r.log.epoch = 'E2';
  r.log.rows.clear();
  r.commit(1, 2);
  r.follower.announce('E2', 2);
  await r.settle();
  assert.deepEqual(r.reads, [[900, 'E1'], [0, 'E2']], 'asked under its own epoch, answered reset, read again');
  assert.deepEqual(r.epochs, [['E2', true]]);
  assert.deepEqual(r.applied, [1, 2]);
});

test('a late announcement of a log the follower has left never takes it back there', async (t) => {
  const r = rig(t, { from: 900 });
  r.log.epoch = 'E2';
  r.log.rows.clear();
  r.commit(1);
  r.frame([1], 'E2');
  assert.deepEqual(r.epochs, [['E2', true]]);
  // The job read E1's head just before the unpublish; its broadcast arrives now.
  r.follower.announce('E1', 957);
  await r.settle();
  await r.wait(REORDER_WINDOW_MS * 4);
  assert.equal(r.follower.epoch, 'E2');
  assert.deepEqual(r.epochs, [['E2', true]], 'no restart into the dead log');
  assert.deepEqual(r.reads, [[1, 'E2']], 'one read under the live epoch, which finds nothing new');
  assert.deepEqual(r.applied, [1]);
});

test('a read an announcement started that fails is tried again a second later', async (t) => {
  const r = rig(t, { from: 2 });
  r.commit(3);
  r.failNext(1);
  r.follower.announce('E1', 3);
  await r.wait(REORDER_WINDOW_MS);
  assert.equal(r.reads.length, 1);
  assert.deepEqual(r.applied, []);
  await r.wait(HELD_RETRY_MS);
  assert.equal(r.reads.length, 2);
  assert.deepEqual(r.applied, [3]);
  await r.wait(HELD_RETRY_MS * 5);
  assert.equal(r.reads.length, 2, 'level again: no further reads');
});

test('an announcement after stop() starts nothing', async (t) => {
  const r = rig(t);
  r.commit(1);
  r.follower.stop();
  r.follower.announce('E1', 1);
  await r.wait(REORDER_WINDOW_MS * 10);
  assert.deepEqual(r.reads, []);
});

test('a refill elides only ENTRANCES a later play or stop of the same graphic replaces', () => {
  const rows = [
    row(1, 'A', 'play'),
    row(2, 'A', 'update'),
    row(3, 'A', 'stop'),
    row(4, 'B', 'play'),
    row(5, 'A', 'play'),
  ];
  assert.deepEqual([...supersededAnimations(rows)], [1], 'A ends on air with one entrance; B keeps its own');
  assert.deepEqual([...supersededAnimations([row(1, 'A', 'play'), row(2, 'A', 'play')])], [1], 'a re-take replaces the take');
});

test('an exit is never elided: a stop does more than animate (a debate board halts its clocks)', () => {
  assert.deepEqual([...supersededAnimations([row(1, 'A', 'stop'), row(2, 'A', 'play')])], []);
  assert.deepEqual([...supersededAnimations([row(1, 'A', 'stop'), row(2, 'A', 'stop')])], []);
});

test('an event, next or snap between them fences the entrance: the machine needed it', () => {
  assert.deepEqual([...supersededAnimations([row(1, 'A', 'play'), row(2, 'A', 'event'), row(3, 'A', 'stop')])], []);
  assert.deepEqual([...supersededAnimations([row(1, 'A', 'play'), row(2, 'A', 'next'), row(3, 'A', 'stop')])], []);
  assert.deepEqual([...supersededAnimations([row(1, 'A', 'play'), row(2, 'A', 'step'), row(3, 'A', 'stop')])], []);
  assert.deepEqual([...supersededAnimations([row(1, 'A', 'play'), row(2, 'A', 'snap'), row(3, 'A', 'play')])], []);
  assert.deepEqual(
    [...supersededAnimations([row(1, 'A', 'play'), row(2, 'A', 'event'), row(3, 'A', 'play'), row(4, 'A', 'stop')])],
    [3],
    'only the entrance after the fence',
  );
});

test('a batch with one animation per graphic elides nothing', () => {
  assert.deepEqual([...supersededAnimations([row(1, 'A', 'update'), row(2, 'A', 'play'), row(3, 'A', 'cue')])], []);
});

test('a failed numbered join is asked again within 1 to 5 s the first time, then on 15 s doubling to 120 s', () => {
  // The first retry is quick because on protocol 2 this topic carries a renderer's commands.
  assert.equal(seqJoinRetryDelay(1, () => 0), 1000);
  assert.ok(seqJoinRetryDelay(1, () => 0.999) < 5000);
  assert.deepEqual([2, 3, 4, 5, 6, 9].map((n) => seqJoinRetryDelay(n, () => 0.5)), [15_000, 30_000, 60_000, 120_000, 120_000, 120_000]);
});

test('a read that failed is not level, though the follower is no longer busy; one that reached the end is (#1698)', async (t) => {
  const r = rig(t);
  r.commit(1, 2);
  r.failNext(1);
  r.follower.joined();
  await r.settle();
  assert.deepEqual(r.levels, [], 'the join read failed: nothing was read');
  assert.equal(r.busy.at(-1), false, 'not busy is not the same as level');
  await r.follower.refill();
  assert.deepEqual(r.applied, [1, 2]);
  assert.deepEqual(r.levels, [true], 'a short page reached the end of the log');
});

test('a failed read with nothing held or announced is tried again a second later, not at the 30 s poll (#3318)', async (t) => {
  const r = rig(t);
  r.commit(1, 2);
  r.failNext(1);
  r.follower.joined();
  await r.settle();
  assert.equal(r.reads.length, 1);
  assert.deepEqual(r.applied, []);
  await r.wait(HELD_RETRY_MS);
  assert.equal(r.reads.length, 2, 'the retry read within HELD_RETRY_MS');
  assert.deepEqual(r.applied, [1, 2]);
  assert.deepEqual(r.levels, [true]);
  assert.equal(r.holes(), 0, 'a retry is not a hole');
  await r.wait(HELD_RETRY_MS * 5);
  assert.equal(r.reads.length, 2, 'level again: no further reads');
});

test('a walk stopped at the page ceiling reads on a second later, and is level only then (#3318)', async (t) => {
  const r = rig(t);
  const total = MAX_TAIL_PAGES * SEQ_TAIL_PAGE + 3;
  for (let s = 1; s <= total; s += 1) r.commit(s);
  await r.follower.refill();
  assert.equal(r.reads.length, MAX_TAIL_PAGES);
  assert.equal(r.follower.cursor, MAX_TAIL_PAGES * SEQ_TAIL_PAGE);
  assert.deepEqual(r.levels, [], 'the ceiling is not the end of the log');
  await r.wait(HELD_RETRY_MS);
  assert.equal(r.reads.length, MAX_TAIL_PAGES + 1, 'the rest was read within HELD_RETRY_MS');
  assert.equal(r.follower.cursor, total);
  assert.deepEqual(r.levels, [true]);
  assert.equal(r.holes(), 0);
  await r.wait(HELD_RETRY_MS * 5);
  assert.equal(r.reads.length, MAX_TAIL_PAGES + 1, 'level: no further reads');
});

test('a lasting outage is read no faster than once per HELD_RETRY_MS, with one timer at most (#3318)', async (t) => {
  const r = rig(t);
  r.commit(1);
  r.failNext(1_000);
  r.follower.joined();
  await r.settle();
  const seconds = 30;
  for (let step = 0; step < seconds * 4; step += 1) await r.wait(HELD_RETRY_MS / 4);
  assert.equal(r.reads.length, 1 + seconds, 'one read at the join, then exactly one per HELD_RETRY_MS');
  // A poll's read during the outage arms no second timer beside the one already waiting.
  await r.follower.refill();
  const before = r.reads.length;
  await r.wait(HELD_RETRY_MS);
  assert.equal(r.reads.length, before + 1, 'still one read per HELD_RETRY_MS after the poll read');
  r.failNext(0);
  await r.wait(HELD_RETRY_MS);
  assert.deepEqual(r.applied, [1]);
  const after = r.reads.length;
  await r.wait(HELD_RETRY_MS * 5);
  assert.equal(r.reads.length, after, 'the server back and the log read: the retries stop');
});

test('a walk that reaches the end arms no retry (#3318)', async (t) => {
  const r = rig(t);
  r.commit(1, 2);
  await r.follower.refill();
  assert.deepEqual(r.levels, [true]);
  await r.wait(HELD_RETRY_MS * 10);
  assert.equal(r.reads.length, 1);
});
