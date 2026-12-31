// guards: src/control/logFollow.ts, src/backend/realtimeReconnect.ts
//
// The command-log follower's cursor (docs/PLAYOUT_ISOLATION_RESEARCH.md §16 items 8 and 9): a row
// that commits late below the cursor is applied once, duplicates from either road are dropped, the
// window behind the cursor is bounded, and refills after a rejoin (and the socket's own reconnects)
// are spread. Run in Node with the clock and the log faked. The wiring - Realtime, the 30 s poll
// and the fast road's stand-down - is read in followControlLog (src/control/hostedControl.ts).

import test from 'node:test';
import assert from 'node:assert/strict';

const { CONTROL_TAIL_PAGE, LATE_COMMIT_WINDOW_MS, REJOIN_REFILL_SPREAD_MS, REORDER_WINDOW_MS, SEEN_MAX, askTurn, controlLogPage, createLogFollower } =
  await import('../src/control/logFollow.ts');
const { realtimeReconnectAfterMs } = await import('../src/backend/realtimeReconnect.ts');

/**
 * A follower over a fake log. `commit` makes rows visible to the tail read (which, like the RPC,
 * never returns an uncommitted row), `offer` delivers one on the live channel, `wait` moves the
 * clock and the timers together and lets the walk's awaits settle.
 */
function rig(t, { from = 100, random } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_000_000;
  const committed = new Map();
  const applied = [];
  const reads = [];
  const walks = [];
  const follower = createLogFollower({
    from,
    tail: async (after) => {
      reads.push(after);
      return [...committed.values()]
        .filter((row) => row.id > after)
        .sort((a, b) => a.id - b.id)
        .slice(0, CONTROL_TAIL_PAGE);
    },
    onRow: (row) => applied.push(row.id),
    onWalk: (walking) => walks.push(walking),
    now: () => clock,
    random,
  });
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    follower,
    applied,
    reads,
    walks,
    commit: (...ids) => ids.forEach((id) => committed.set(id, { id })),
    offer: (...ids) => ids.forEach((id) => follower.offer({ id })),
    settle,
    wait: async (ms) => {
      clock += ms;
      t.mock.timers.tick(ms);
      await settle();
    },
  };
}

test('a Take that commits after a later Update is still applied, once (the §5.3 skip)', async (t) => {
  const r = rig(t);
  // 101-103 are a Take whose ids were taken first, waiting on the held control_shows row; 104 is
  // another operator's Update, which does not wait for that row and commits first.
  r.commit(104);
  r.offer(104);
  await r.wait(REORDER_WINDOW_MS);
  // The gap stayed open, so the follower read the tail - which cannot return uncommitted rows.
  assert.deepEqual(r.reads, [100]);
  assert.deepEqual(r.applied, [104]);
  assert.equal(r.follower.last, 104);
  // The Take commits 2.4 s later and its rows arrive below the cursor, one transaction shuffled.
  await r.wait(2_400);
  r.commit(101, 102, 103);
  r.offer(102, 101, 103);
  assert.deepEqual(r.applied, [104, 102, 101, 103]);
  // ...and the same rows again, from the live channel and from the poll's re-read, change nothing.
  r.offer(101, 102, 103, 104);
  await r.follower.refill('behind');
  assert.deepEqual(r.applied, [104, 102, 101, 103]);
});

test('the poll re-reads behind the cursor and applies a late row the live channel never brought', async (t) => {
  const r = rig(t);
  r.commit(101, 104);
  r.offer(101, 104);
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.applied, [101, 104]);
  // 102 and 103 commit while the socket is not delivering.
  await r.wait(5_000);
  r.commit(102, 103);
  await r.follower.refill('behind');
  assert.deepEqual(r.applied, [101, 104, 102, 103]);
  // A follower younger than the window re-reads from its baseline.
  assert.equal(r.reads.at(-1), 100);
  await r.follower.refill('behind');
  assert.deepEqual(r.applied, [101, 104, 102, 103]);
});

test('the window is time behind the cursor: inside it a late row applies, past it the row is settled', async (t) => {
  const r = rig(t);
  r.commit(103);
  r.offer(103);
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.applied, [103]);
  await r.wait(30_000);
  r.commit(102);
  r.offer(102);
  assert.deepEqual(r.applied, [103, 102], 'thirty seconds late is inside the window');
  await r.wait(LATE_COMMIT_WINDOW_MS);
  // The cursor has stood at 103 for longer than the window, so the re-read starts there...
  await r.follower.refill('behind');
  assert.equal(r.reads.at(-1), 103);
  // ...and a row below it now is past any commit delay the window allows for.
  r.commit(101);
  r.offer(101);
  assert.deepEqual(r.applied, [103, 102]);
});

test('a hole reads from the cursor, not the window: on a busy instance nearly every row has one', async (t) => {
  const r = rig(t);
  r.commit(101, 102);
  r.offer(101, 102);
  r.commit(110);
  r.offer(110);
  await r.wait(REORDER_WINDOW_MS);
  assert.deepEqual(r.reads, [102]);
  assert.deepEqual(r.applied, [101, 102, 110]);
});

test('rows of one transaction shuffled inside the reorder window cost no tail read', async (t) => {
  const r = rig(t);
  r.offer(102, 101, 103);
  assert.deepEqual(r.applied, [101, 102, 103]);
  await r.wait(REORDER_WINDOW_MS * 4);
  assert.deepEqual(r.reads, []);
});

test('the ids remembered are bounded, and the re-read starts above the ones forgotten', async (t) => {
  const r = rig(t, { from: 0 });
  const ids = Array.from({ length: SEEN_MAX + 50 }, (_, i) => i + 1);
  r.commit(...ids);
  r.offer(...ids);
  assert.equal(r.applied.length, ids.length);
  await r.follower.refill('behind');
  assert.equal(r.reads.at(-1), 50, 'the oldest 50 were forgotten, so the floor is their newest');
  assert.equal(r.applied.length, ids.length);
  // A row the follower can no longer tell from one it applied is not applied.
  r.offer(20);
  assert.equal(r.applied.length, ids.length);
});

test('a full page continues from its last row until a short page', async (t) => {
  const r = rig(t, { from: 0 });
  r.commit(...Array.from({ length: 1_200 }, (_, i) => i + 1));
  await r.follower.refill('ahead');
  assert.deepEqual(r.reads, [0, 500, 1_000]);
  assert.equal(r.applied.length, 1_200);
  assert.deepEqual(r.walks, [true, false], 'one walk, announced so the fast road stands down');
});

test('the first join refills at once; a rejoin waits a random spread, and rejoins coalesce', async (t) => {
  const r = rig(t, { random: () => 0.999 });
  r.follower.joined();
  await r.settle();
  assert.equal(r.reads.length, 1, 'the boot is not a herd');
  r.follower.joined();
  r.follower.joined();
  const delay = Math.floor(0.999 * REJOIN_REFILL_SPREAD_MS);
  assert.ok(delay < REJOIN_REFILL_SPREAD_MS);
  await r.wait(delay - 1);
  assert.equal(r.reads.length, 1);
  await r.wait(1);
  assert.equal(r.reads.length, 2, 'two rejoins, one read');
  // A pending rejoin refill dies with the follower.
  r.follower.joined();
  r.follower.stop();
  await r.wait(REJOIN_REFILL_SPREAD_MS);
  assert.equal(r.reads.length, 2);
});

test('a rejoin is over only once a walk that started after its edge, and re-read behind, levels (#3292)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  let gate = null;
  const rejoins = [];
  const follower = createLogFollower({
    from: 0,
    tail: async () => {
      if (gate) await gate.promise;
      return [];
    },
    onRow: () => {},
    onRejoin: (now) => rejoins.push(now),
    random: () => 0.5,
  });
  follower.joined();
  await settle();
  assert.deepEqual(rejoins, [], 'the first join is no rejoin');
  // A poll's walk is in flight as the channel rejoins.
  let open;
  gate = { promise: new Promise((resolve) => (open = resolve)) };
  const poll = follower.refill('behind');
  gate = null;
  follower.joined();
  assert.deepEqual(rejoins, [true]);
  open();
  await poll;
  assert.deepEqual(rejoins, [true], 'a walk that started before the edge does not end it');
  await follower.refill('ahead');
  assert.deepEqual(rejoins, [true], 'a hole\'s walk reads only ahead of the cursor: it does not end it');
  t.mock.timers.tick(REJOIN_REFILL_SPREAD_MS);
  await settle();
  assert.deepEqual(rejoins, [true, false], 'the rejoin\'s own walk levelled');
  follower.stop();
});

test('ten followers that rejoin together do not all read in the same second', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // A fixed spread of draws, so the test says what the spread does rather than what a seed did.
  const draws = [0.03, 0.12, 0.25, 0.31, 0.47, 0.52, 0.66, 0.74, 0.88, 0.97];
  const readAt = [];
  let now = 0;
  const followers = draws.map((draw) =>
    createLogFollower({
      from: 0,
      tail: async () => {
        readAt.push(now);
        return [];
      },
      onRow: () => {},
      random: () => draw,
    }),
  );
  followers.forEach((f) => f.joined());
  assert.equal(readAt.length, 10, 'each boot read at once');
  readAt.length = 0;
  // Realtime restarts under all ten: they rejoin in the same instant.
  followers.forEach((f) => f.joined());
  for (; now < REJOIN_REFILL_SPREAD_MS; now += 100) t.mock.timers.tick(100);
  assert.equal(readAt.length, 10);
  const perSecond = new Map();
  for (const ms of readAt) perSecond.set(Math.floor(ms / 1000), (perSecond.get(Math.floor(ms / 1000)) ?? 0) + 1);
  assert.ok(Math.max(...perSecond.values()) <= 3, `at most three reads in any one second: ${[...perSecond]}`);
});

test('the socket reconnect keeps the library steps on average and spreads each one', () => {
  const steps = [1_000, 2_000, 5_000, 10_000, 10_000, 10_000];
  steps.forEach((step, i) => {
    assert.equal(realtimeReconnectAfterMs(i + 1, () => 0.5), step, 'the midpoint is the library step');
    assert.equal(realtimeReconnectAfterMs(i + 1, () => 0), step / 2);
    assert.ok(realtimeReconnectAfterMs(i + 1, () => 0.999_999) < step * 1.5);
  });
});

test('only an unseen tail row enters replay, and the walk restores once even on failure', async () => {
  const events=[];let rows=[];
  const follower=createLogFollower({from:0,tail:async()=>rows,onRow:r=>events.push(r.id),onReplay:on=>events.push(on)});
  await follower.refill('behind');assert.deepEqual(events,[]);
  follower.offer({id:1});await follower.refill('behind');assert.deepEqual(events,[1]);
  rows=[{id:1},{id:2}];await follower.refill('behind');assert.deepEqual(events,[1,true,2,false]);
  await follower.refill('behind');assert.deepEqual(events,[1,true,2,false]);
  const failed=[];
  const broken=createLogFollower({from:0,tail:async after=>{if(after)throw Error('lost page');return Array.from({length:CONTROL_TAIL_PAGE},(_,id)=>({id:id+1}));},onRow:()=>{},onReplay:on=>failed.push(on)});
  await assert.rejects(broken.refill('ahead'),/lost page/);assert.deepEqual(failed,[true,false]);
});

test('a failed read (null) ends the walk where it stands and is not level; a short page is (#1698)', async () => {
  const levels = [];
  const applied = [];
  let answer = null;
  const follower = createLogFollower({ from: 0, tail: async () => answer, onRow: (r) => applied.push(r.id), onLevel: () => levels.push('level') });
  await follower.refill('ahead');
  assert.deepEqual(levels, [], 'a failed read is not a read of the log');
  assert.equal(follower.last, 0, 'and moves nothing');
  answer = Array.from({ length: CONTROL_TAIL_PAGE }, (_, i) => ({ id: i + 1 }));
  let pages = 0;
  const walking = createLogFollower({ from: 0, tail: async () => (pages++ === 0 ? answer : null), onRow: () => {}, onLevel: () => levels.push('level') });
  await walking.refill('ahead');
  assert.deepEqual(levels, [], 'a full page then a failed one: not level');
  assert.equal(walking.last, CONTROL_TAIL_PAGE, 'the full page is applied');
  answer = [{ id: 1 }, { id: 2 }];
  await follower.refill('ahead');
  assert.deepEqual(levels, ['level']);
  assert.deepEqual(applied, [1, 2]);
});

test('a level says when its walk was asked: two walks at once, answered in either order', async () => {
  const levels = [];
  const answers = [];
  const follower = createLogFollower({ from: 0, tail: () => new Promise((resolve) => answers.push(resolve)), onRow: () => {}, onLevel: (asked) => levels.push(asked) });
  const before = follower.refill('behind');
  const woke = askTurn();
  const after = follower.refill('behind');
  answers[1]([]);
  await after;
  answers[0]([]);
  await before;
  assert.deepEqual(levels.map((asked) => asked > woke), [true, false]);
});

test('control_log_read answers as a page: null is not known, complete from the head or a short page (#1698)', () => {
  assert.equal(controlLogPage(null), null, 'no production with that slug');
  assert.equal(controlLogPage([]), null, 'a bare list (control_tail\'s shape) is not this answer');
  assert.equal(controlLogPage({ rows: [] }), null, 'no head');
  assert.equal(controlLogPage({ head: 3, rows: [{ graphic: 'x' }] }), null, 'a row without an id');
  assert.deepEqual(controlLogPage({ head: 0, rows: [] }), { rows: [], head: 0, complete: true });
  assert.equal(controlLogPage({ head: 9, rows: [{ id: 8 }, { id: 9 }] }, 2).complete, true, 'a full page that ends at the head');
  assert.equal(controlLogPage({ head: 12, rows: [{ id: 8 }, { id: 9 }] }, 2).complete, false, 'a full page short of the head');
  assert.equal(controlLogPage({ head: 12, rows: [{ id: 8 }] }, 2).complete, true, 'a short page');
});
