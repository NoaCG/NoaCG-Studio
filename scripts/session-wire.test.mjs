// guards: src/control/sessionWire.ts, src/control/airState.ts, src/control/playoutSession.ts, src/control/airSince.ts, src/control/seqFollow.ts, src/control/prepareLive.ts
//
// A PUBLISHED PRODUCTION'S WIRE, driven with a scripted backend (production-page refactor spec §3,
// AC-4, AC-6): resolve, seed, follow and stop, in order; a resolve that fails and is asked again; a
// Take while the resolve is out (THE MOVES GUARD through the whole lifetime); a production switch
// mid-flight; every answer that lands after the stop, which must change nothing; and the hand-over
// ping that brings an output a frame it lost while the page reloaded (#1797).

import test from 'node:test';
import assert from 'node:assert/strict';
import { claimAndApply, moveLiveCue } from '../src/control/airState.ts';
import { withLiveCue } from '../src/control/liveCue.ts';
import { NO_AIR, createPlayoutSession } from '../src/control/playoutSession.ts';
import { HANDOVER_CONFIRM_MS, HANDOVER_RETRIES, HANDOVER_RETRY_MS, LOG_HISTORY_SPAN, SEEN_EVERY_MS, bootOnAir, bootRead, startSessionWire } from '../src/control/sessionWire.ts';
import { createSeqFollower } from '../src/control/seqFollow.ts';
import { answersPing } from '../src/control/prepareLive.ts';
import { REORDER_WINDOW_MS, askTurn } from '../src/control/logFollow.ts';
import { fastRoadHeld, heldPressLanded, heldRowsHave, resolvedOrAfter, resolving } from '../src/control/commandRoads.ts';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

const RESOLVED = {
  id: 'prod-1',
  liveCue: { lt: 'c1' },
  live: { lt: { data: { f0: 'REPORTED' }, state: { groups: { main: 'on' } } } },
  lastEventId: 1000,
  output: null,
  outputSeenAt: '2026-10-23T10:00:00Z',
};

/** A backend whose every answer the test gives, in its own time. */
function scriptedWire() {
  const calls = [];
  const resolves = [];
  const replays = [];
  const clockReplays = [];
  const tails = [];
  const follows = [];
  const seen = [];
  const arms = [];
  const pings = [];
  const timers = new Map();
  let timerId = 0;
  const io = {
    controlShowBySlug: (slug) => {
      calls.push(`resolve ${slug}`);
      const d = deferred();
      resolves.push(d);
      return d.promise;
    },
    // The renderer's backoff without the wait: ask again until it answers or is told to stop.
    untilAnswered: async (attempt, opts) => {
      for (;;) {
        const answer = await attempt();
        if (answer.ok || opts.stop?.()) return answer;
        opts.onRetry?.();
        if (opts.stop?.()) return answer;
      }
    },
    // Asked only when a clock is off air with a report (the off-air clocks test below).
    bootClockReplay: (slug, _resolved, graphics) => {
      calls.push(`clocks ${slug} ${graphics.join(',')}`);
      const d = deferred();
      clockReplays.push(d);
      return d.promise;
    },
    bootMonitorReplay: (slug) => {
      calls.push(`replay ${slug}`);
      const d = deferred();
      replays.push(d);
      return d.promise;
    },
    hostedControlTail: (slug, after) => {
      calls.push(`tail ${slug} ${after}`);
      const d = deferred();
      tails.push(d);
      return d.promise;
    },
    // The history read answers through the same list as the tails (it is always `tails[0]`).
    hostedControlHistory: (slug, lastEventId, rows) => {
      calls.push(`history ${slug} ${lastEventId} ${rows}`);
      const d = deferred();
      tails.push(d);
      return d.promise;
    },
    followControlLog: (opts) => {
      calls.push(`follow ${opts.showId} ${opts.from}`);
      const d = deferred();
      const follow = { opts, answer: d, unsubscribed: 0 };
      follows.push(follow);
      return d.promise;
    },
    controlOutputSeenAt: (showId) => {
      calls.push(`seen ${showId}`);
      const d = deferred();
      seen.push(d);
      return d.promise;
    },
    controlPingSeq: async (slug, id) => {
      calls.push(`ping ${slug}`);
      pings.push(id);
      return wire.onPing?.(id) ?? { ok: true, at: 0 };
    },
    createCueArmWire: (options) => {
      const wire = { options, rows: [], resets: 0, stops: 0, onState: null };
      arms.push(wire);
      return {
        start: (onState) => (wire.onState = onState),
        row: (row) => wire.rows.push(row),
        reset: () => (wire.resets += 1),
        stop: () => (wire.stops += 1),
      };
    },
    appendLog: (current, incoming) => [...[...incoming].reverse(), ...current],
    armRpc: { arm: async () => null, armsFor: async () => ({ ok: true, arms: [] }) },
    setInterval: (run, ms) => {
      timerId += 1;
      timers.set(timerId, { run, ms });
      return timerId;
    },
    clearInterval: (id) => timers.delete(id),
    setTimeout: (run, ms) => {
      timerId += 1;
      timers.set(timerId, { run, ms, once: true });
      return timerId;
    },
  };
  const wire = { io, calls, resolves, replays, clockReplays, tails, follows, seen, arms, pings, timers, onPing: null };
  return wire;
}

/** The page as the wire sees it: every call recorded, `hear` applying nothing by itself. */
function fakePage(extra = {}) {
  const said = [];
  const page = {
    said,
    resolveWaiting: (w) => said.push(`waiting ${w}`),
    starting: () => said.push('starting'),
    resolved: (r) => said.push(`resolved ${r.id}`),
    unresolved: () => said.push('unresolved'),
    recovered: (r) => said.push(`recovered ${Object.keys(r.live).join(',')}`),
    cues: () => [{ id: 'c1', values: { f0: 'STORED' } }],
    clocks: () => ({ clocks: new Map(), pairs: new Map() }),
    selfClearing: () => new Map(),
    armWire: (w) => said.push(`armWire ${w ? 'set' : 'null'}`),
    armsServer: (s) => said.push(`arms ${s}`),
    fire: (g) => said.push(`fire ${g}`),
    note: (t) => said.push(`note ${t}`),
    follow: (s) => said.push(`follow ${s.status}`),
    commandStatus: (s) => said.push(`command ${s}`),
    hear: (items) => said.push(`hear ${items.map((i) => `${i.graphic}:${i.msg.t}`).join(',')}`),
    machineState: (g, s) => said.push(`state ${g} ${JSON.stringify(s)}`),
    refreshData: () => said.push('refresh'),
    describe: (row) => (row.msg.t === 'staged' ? null : { id: row.id, text: `${row.graphic} ${row.msg.t}` }),
    seenAt: (at) => said.push(`seenAt ${at}`),
    tick: () => said.push('tick'),
    ...extra,
  };
  return page;
}

/** The one-shot timer due first (stale ones do nothing when run), taken off the clock. */
function nextOnce(wire) {
  const entry = [...wire.timers].filter(([, timer]) => timer.once).sort(([a, x], [b, y]) => x.ms - y.ms || a - b)[0];
  if (entry) wire.timers.delete(entry[0]);
  return entry?.[1] ?? null;
}

function start(wire, page, session = createPlayoutSession('prod-1')) {
  const stop = startSessionWire(session, wire.io, { slug: 'ctl-1', showId: 'prod-1', page: () => page });
  return { session, stop };
}

/** Walk the boot to the follow: resolve, replay, history. */
async function boot(wire, resolved = RESOLVED, replay = []) {
  await flush();
  wire.resolves.at(-1).resolve({ ok: true, value: resolved });
  await flush();
  wire.replays.at(-1).resolve(replay);
  await flush();
  wire.tails.at(-1).resolve([{ id: 990, graphic: 'lt', msg: { t: 'play' } }]);
  await flush();
}

test('the lifetime in order: resolve, reports, replay, seed, history, then the follow from the resolve\'s head', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { session, stop } = start(wire, page);
  assert.deepEqual(page.said, ['starting'], 'the previous answer\'s road is forgotten before the first request');
  await boot(wire, RESOLVED, [{ graphic: 'lt', msg: { t: 'update', data: { f1: 'row' } } }]);
  assert.deepEqual(wire.calls, ['resolve ctl-1', 'replay ctl-1', `history ctl-1 1000 ${LOG_HISTORY_SPAN}`, 'follow prod-1 1000']);
  assert.deepEqual(page.said, ['starting', 'waiting false', 'resolved prod-1', 'recovered lt', 'arms missing']);
  const air = session.air.get();
  assert.deepEqual(air.liveCue, { lt: 'c1' });
  assert.deepEqual(air.bootLive, { lt: 'c1' });
  assert.equal(air.reports, RESOLVED.live);
  assert.deepEqual(air.aired.lt, { f0: 'REPORTED', f1: 'row' });
  assert.deepEqual(session.log.get().entries.map((e) => e.id), [990], 'the history is in the log');
  stop();
});

test('an off-air clock is rebuilt from its report and the rows after it, read after the seed and never holding it up (#1906)', async () => {
  const DURATION = { field: 'f2', countsDown: true, seed: '0:30', resetTo: '0:30', events: { start: 'clock_start', stop: 'clock_pause', reset: 'clock_reset' }, startsOnTake: true };
  const resolved = { ...RESOLVED, live: { ...RESOLVED.live, bug: { event: 900, data: { f2: '0:30@1800000000000/0:30/0:30' } } } };
  const run = async (commandMeanwhile) => {
    const wire = scriptedWire();
    const page = fakePage({ clocks: () => ({ clocks: new Map([['bug', DURATION]]), pairs: new Map() }) });
    const { session, stop } = start(wire, page);
    await boot(wire, resolved);
    // The on-air seed is in, and the follow started, while the off-air read is still out.
    assert.deepEqual(session.air.get().aired.lt, { f0: 'REPORTED' }, 'the on-air seed did not wait');
    assert.ok(wire.calls.includes('clocks ctl-1 bug') && wire.calls.includes('follow prod-1 1000'));
    assert.equal('bug' in session.air.get().clocks, false);
    // A command meanwhile, on the graphic it names, applied as the page applies one.
    if (commandMeanwhile) session.apply((parts) => ({ ...parts, air: claimAndApply(parts.air, [{ graphic: commandMeanwhile, msg: { t: 'update', data: {}, oid: `c-${commandMeanwhile}` } }], session.applied, { clocks: new Map(), pairs: new Map() }, 0).air }));
    wire.clockReplays[0].resolve({ graphics: ['bug'], rows: [
      { graphic: 'bug', msg: { t: 'stop' }, created_at: new Date(1_800_000_010_000).toISOString() },
      { graphic: 'bug', msg: { t: 'update', data: { f2: '0:20' } }, created_at: new Date(1_800_000_020_000).toISOString() },
    ] });
    await flush();
    const held = session.air.get().clocks.bug;
    stop();
    return held;
  };
  assert.equal(await run(null), '0:20@out/0:20/0:20', 'the report, then its Out and the off-air edit after it');
  assert.equal(await run('bug'), undefined, 'a command applied to it meanwhile is newer than those rows');
  assert.equal(await run('lt'), '0:20@out/0:20/0:20', 'a command on the graphic on air leaves it rebuilt (#2148)');
});

test('THE BOOT A TAKE READS (#2223): awaited until the resolve answers, its answer while the rows are read, over at the seed', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { session, stop } = start(wire, page);
  const waiting = bootRead(session);
  assert.ok(waiting instanceof Promise, 'the resolve is out: a Take on a shared layer waits for it');
  await flush();
  wire.resolves[0].resolve({ ok: true, value: RESOLVED });
  await flush();
  assert.deepEqual(await waiting, { lt: 'c1' });
  assert.deepEqual(bootRead(session), { lt: 'c1' }, 'while the rows are read, the answer is in hand');
  assert.deepEqual(session.air.get().liveCue, {}, 'the marker is not seeded yet');
  wire.replays[0].resolve([]);
  await flush();
  assert.equal(bootRead(session), null, 'seeded: the marker decides');
  stop();
  // A boot that never answers ends with its stop, and a null answer ends it too.
  for (const end of ['stop', 'null']) {
    const w = scriptedWire();
    const { session: s, stop: halt } = start(w, fakePage());
    const pending = bootRead(s);
    await flush();
    if (end === 'stop') halt();
    else w.resolves[0].resolve({ ok: true, value: null });
    assert.equal(await pending, null, `ended by ${end}`);
    assert.equal(bootRead(s), null);
    halt();
  }
});

test('THE BOOT\'S CATCH-UP (#3132): a Take on a shared layer reads the rows after the resolve into the page, until the follow has', async () => {
  const NO_CLOCKS = { clocks: new Map(), pairs: new Map() };
  for (const road of ['id', 'seq']) {
    const wire = scriptedWire();
    const session = createPlayoutSession('prod-1');
    const heard = [];
    // The page's own door: the claim drops the follow's later copy (./airState.ts `claimAndApply`).
    const page = fakePage({
      hear: (items) => {
        assert.equal(items.length, 1, 'one row at a time, in log order, as the follow hands them (#4565)');
        heard.push(...items.map((i) => `${i.graphic}:${i.msg.t}`));
        session.apply((parts) => ({ ...parts, air: claimAndApply(parts.air, items, session.applied, NO_CLOCKS, 0).air }));
      },
    });
    const seqReads = [];
    const seqTails = [];
    const seqTail = (after, epoch) => {
      seqReads.push(`${after} ${epoch}`);
      const d = deferred();
      seqTails.push(d);
      return d.promise;
    };
    const resolved = road === 'seq' ? { ...RESOLVED, seq: { epoch: 'e1', from: 7, tail: seqTail } } : RESOLVED;
    const { stop } = start(wire, page, session);
    const early = bootOnAir(session);
    assert.ok(early instanceof Promise, `${road}: the resolve is out`);
    await flush();
    wire.resolves[0].resolve({ ok: true, value: resolved });
    await flush();
    // Another screen takes Bug after the resolve answered, while the rows after the reports are read.
    const peer = [
      { id: 1001, seq: 8, graphic: 'Bug', msg: { t: 'cue', cue: 'b1', oid: 'o1' } },
      { id: 1002, seq: 9, graphic: 'Bug', msg: { t: 'play', oid: 'o1' } },
      { id: 1003, seq: 10, graphic: 'Feed', msg: { t: 'cue', cue: 'f1' } },
    ];
    const reading = bootOnAir(session);
    assert.ok(reading instanceof Promise, `${road}: a Take on a shared layer waits for the seed and the rows`);
    await flush();
    assert.deepEqual(wire.calls.filter((c) => c.startsWith('tail')), [], `${road}: nothing is read before the seed`);
    wire.replays[0].resolve([]);
    await flush();
    const tails = wire.calls.filter((c) => c.startsWith('tail') || c.startsWith('history'));
    const history = wire.tails[0];
    if (road === 'seq') {
      assert.deepEqual(tails, [`history ctl-1 1000 ${LOG_HISTORY_SPAN}`], 'the history only');
      assert.deepEqual(seqReads, ['7 e1', '7 e1'], 'on the numbered road, the numbered tail after the resolve\'s seq, once per Take');
      for (const read of seqTails) read.resolve({ epoch: 'e1', rows: peer });
    } else {
      assert.deepEqual(tails, [`history ctl-1 1000 ${LOG_HISTORY_SPAN}`, 'tail ctl-1 1000', 'tail ctl-1 1000'], 'on the id road, the rows after the resolve\'s head, once per Take');
      for (const read of wire.tails.slice(1)) read.resolve(peer);
    }
    assert.deepEqual(await early, { Bug: 'b1', Feed: 'f1' }, `${road}: a Take pressed before the answer reads the rows too`);
    assert.deepEqual(await reading, { Bug: 'b1', Feed: 'f1' }, `${road}: where the rows leave the marker is told back; a row with no command id is never applied twice`);
    assert.deepEqual(heard, ['Bug:cue', 'Bug:play'], `${road}: the rows with an id went through the page's door, once for both Takes`);
    assert.deepEqual(session.air.get().liveCue, { lt: 'c1', Bug: 'b1' }, `${road}: the marker holds the other screen's Take before this page's goes`);
    // This page's Take then takes Bug off (here, as its send would: ./graphicVerbs.ts `withPeersOff`).
    session.apply((parts) => ({ ...parts, air: claimAndApply(parts.air, [{ graphic: 'Bug', msg: { t: 'cue', cue: null, oid: 'o2' } }, { graphic: 'Bug', msg: { t: 'stop', oid: 'o2' } }], session.applied, NO_CLOCKS, 0).air }));
    // The history, then the follow: its catch-up replays the other screen's rows, which change nothing.
    history.resolve([]);
    await flush();
    const follow = wire.follows.at(-1);
    assert.ok(follow, `${road}: the follow started`);
    assert.ok(bootOnAir(session) instanceof Promise, `${road}: until the follow caught up, a Take reads the rows again`);
    follow.opts.onBusy?.(true);
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    assert.ok(bootOnAir(session) instanceof Promise, `${road}: joined, but its read is not done`);
    for (const row of peer) follow.opts.onRow(row);
    follow.opts.onLevel?.();
    follow.opts.onBusy?.(false);
    assert.equal(bootOnAir(session), null, `${road}: caught up, the marker decides`);
    assert.deepEqual(session.air.get().liveCue, { lt: 'c1', Feed: 'f1' }, `${road}: Bug stays off on this page, as on air`);
    stop();
  }
  // A wire stopped mid-boot ends the catch-up with it.
  const w = scriptedWire();
  const { session: s, stop: halt } = start(w, fakePage());
  await flush();
  w.resolves[0].resolve({ ok: true, value: RESOLVED });
  await flush();
  halt();
  assert.equal(bootOnAir(s), null, 'stopped');
});

test('THE BOOT\'S CATCH-UP (#3132): Takes are released in press order, every page is read, a republish reads nothing, and a follow that never joins still catches up', async () => {
  const rowsOf = (from, n, graphic = 'Feed') => Array.from({ length: n }, (_, i) => ({ id: from + i, graphic, msg: { t: 'update', data: {} } }));
  const booted = async (resolved = RESOLVED) => {
    const wire = scriptedWire();
    const session = createPlayoutSession('prod-1');
    const { stop } = start(wire, fakePage(), session);
    await flush();
    wire.resolves[0].resolve({ ok: true, value: resolved });
    await flush();
    wire.replays[0].resolve([]);
    await flush();
    return { wire, session, stop };
  };
  // Two Takes: the later one's read answers first, yet the earlier is released first.
  {
    const { wire, session, stop } = await booted();
    const order = [];
    const first = bootOnAir(session).then(() => order.push('first'));
    const second = bootOnAir(session).then(() => order.push('second'));
    await flush();
    const reads = wire.tails.slice(1);
    assert.equal(reads.length, 2, 'each Take reads for itself');
    reads[1].resolve([]);
    await flush();
    assert.deepEqual(order, [], 'the later Take waits for the earlier');
    reads[0].resolve([]);
    await Promise.all([first, second]);
    assert.deepEqual(order, ['first', 'second']);
    stop();
  }
  // A full page means more: the read goes on from its last row, in order, to the short page.
  {
    const { wire, session, stop } = await booted();
    const reading = bootOnAir(session);
    await flush();
    wire.tails[1].resolve([...rowsOf(1001, 499), { id: 1500, graphic: 'Bug', msg: { t: 'cue', cue: 'b1' } }]);
    await flush();
    assert.equal(wire.calls.at(-1), 'tail ctl-1 1500', 'the next page from the last row');
    wire.tails[2].resolve([{ id: 1501, graphic: 'Bug', msg: { t: 'cue', cue: null, oid: 'o9' } }]);
    assert.deepEqual(await reading, {}, 'Bug was taken off again after: it is not counted on air');
    stop();
  }
  // A page that FAILED (#1698): the read ends with the pages before it, whose moves are real, and
  // does not take the failure for the end of the log.
  {
    const { wire, session, stop } = await booted();
    const reading = bootOnAir(session);
    await flush();
    wire.tails[1].resolve([...rowsOf(1001, 499), { id: 1500, graphic: 'Bug', msg: { t: 'cue', cue: 'b1' } }]);
    await flush();
    wire.tails[2].resolve(null);
    assert.deepEqual(await reading, { Bug: 'b1' }, 'the first page\'s move counts; the failed page is not read as "nothing after"');
    assert.ok(bootOnAir(session) instanceof Promise, 'the catch-up stays open: the next Take reads again');
    stop();
  }
  // Republished meanwhile on the numbered road: the rows are another log's.
  {
    const seqReads = [];
    const { session, stop } = await booted({
      ...RESOLVED,
      seq: { epoch: 'e1', from: 7, tail: async (after) => (seqReads.push(after), { epoch: 'e2', reset: true, rows: [{ id: 2, seq: 1, graphic: 'Bug', msg: { t: 'cue', cue: 'b1' } }] }) },
    });
    assert.deepEqual(await bootOnAir(session), {}, 'nothing from another log');
    assert.deepEqual(seqReads, [7]);
    stop();
  }
  // More rows than the door remembers command ids (commandRoads.ts, 400): read again by a second
  // Take and replayed by the follow, each is still applied once (a `next` twice steps twice).
  {
    const wire = scriptedWire();
    const session = createPlayoutSession('prod-1');
    let applied = 0;
    const { stop } = start(wire, fakePage({ hear: (items) => items.forEach((i) => session.applied.claim(i.msg) && (applied += 1)) }), session);
    await flush();
    wire.resolves[0].resolve({ ok: true, value: RESOLVED });
    await flush();
    wire.replays[0].resolve([]);
    await flush();
    const many = Array.from({ length: 401 }, (_, i) => ({ id: 1001 + i, graphic: 'Board', msg: { t: 'next', oid: `n${i}` } }));
    const firstTake = bootOnAir(session);
    await flush();
    wire.tails[1].resolve(many);
    await firstTake;
    assert.equal(applied, 401);
    const secondTake = bootOnAir(session);
    await flush();
    wire.tails[2].resolve(many);
    await secondTake;
    wire.tails[0].resolve([]);
    await flush();
    for (const row of many) wire.follows.at(-1).opts.onRow(row);
    assert.equal(applied, 401, 'nothing applied twice');
    stop();
  }
  // The socket never joins: the follow's poll read brings the log in, and that is caught up.
  {
    const { wire, session, stop } = await booted();
    wire.tails[0].resolve([]);
    await flush();
    const follow = wire.follows.at(-1);
    assert.ok(bootOnAir(session) instanceof Promise);
    follow.opts.onStatus({ status: 'CHANNEL_ERROR', everJoined: false });
    follow.opts.onBusy(false);
    assert.ok(bootOnAir(session) instanceof Promise, 'not caught up before a read of the follow\'s');
    follow.opts.onBusy(true);
    follow.opts.onLevel();
    follow.opts.onBusy(false);
    assert.equal(bootOnAir(session), null, 'its poll read is done');
    stop();
  }
  // A read of the follow's that FAILED is not a read (#1698): a walk that started and ended without
  // reaching the end of the log leaves the catch-up open, and the next one that does reach it ends it.
  {
    const { wire, session, stop } = await booted();
    wire.tails[0].resolve([]);
    await flush();
    const follow = wire.follows.at(-1);
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    follow.opts.onBusy(true);
    follow.opts.onBusy(false);
    assert.ok(bootOnAir(session) instanceof Promise, 'a failed join read: not caught up, a Take still reads the rows itself');
    follow.opts.onBusy(true);
    follow.opts.onLevel();
    follow.opts.onBusy(false);
    assert.equal(bootOnAir(session), null, 'a read that reached the end: caught up');
    stop();
  }
});

/** A production page's PROGRAM monitor and the server's log, for the boot-time press tests (#3140).
 *  `press` decides the road as ./hostedControl.ts `sendControlVerbOnce` does with the same registry
 *  (./commandRoads.ts): applied here at once on the fast road; held by the boot, it goes on the
 *  durable road, holds its graphic back while it is on its way, and says when its row has landed. */
function boardAndLog(session) {
  const NO_CLOCKS = { clocks: new Map(), pairs: new Map() };
  /** What this page's PROGRAM monitor shows of each graphic's field, from every command it applied. */
  const monitor = {};
  const apply = (items) => {
    const { air, out } = claimAndApply(session.air.get(), items, session.applied, NO_CLOCKS, 0);
    session.apply((parts) => ({ ...parts, air }));
    for (const item of out) if (item.msg.t === 'update') monitor[item.graphic] = item.msg.data.f0;
  };
  const log = [];
  let nextId = 1001;
  const commit = (graphic, msg) => {
    const row = { id: nextId, seq: nextId - 993, graphic, msg };
    nextId += 1;
    log.push(row);
    return row;
  };
  /** Graphics held back behind a held press: for as long as such presses are on their way
   *  (hostedControl.ts `bootSending`), and for the hold-back window after (`slow`, cleared by hand
   *  where a test lets that window run out). */
  const slow = new Set();
  const sending = new Map();
  /** One press; `land` commits its row, now unless `later`. */
  const press = (graphic, msg, { later = false } = {}) => {
    const held = fastRoadHeld('prod-1');
    const behind = sending.has(graphic) || slow.has(graphic);
    if (!held && !behind) apply([{ graphic, msg }]);
    else {
      slow.add(graphic);
      sending.set(graphic, (sending.get(graphic) ?? 0) + 1);
    }
    const land = () => {
      const row = commit(graphic, msg);
      if (held || behind) {
        const left = sending.get(graphic) - 1;
        if (left > 0) sending.set(graphic, left);
        else sending.delete(graphic);
      }
      if (held) heldPressLanded('prod-1');
      return row;
    };
    return later ? land : land();
  };
  return { monitor, apply, log, commit, press, slow };
}

test('A PRESS MADE WHILE THE PAGE BOOTS (#3140): another screen\'s older row on the same graphic never lands over it on this monitor; outside the boot the fast road is as before', async () => {
  for (const road of ['id', 'seq']) {
    const wire = scriptedWire();
    const session = createPlayoutSession('prod-1');
    const { monitor, apply, log, commit, press, slow } = boardAndLog(session);
    const page = fakePage({ hear: (items) => apply(items) });
    // The log read on either road as a real stack answers it.
    wire.io.hostedControlTail = async (_slug, after) => log.filter((row) => row.id > after);
    const seqTail = async (after, epoch) => ({ epoch, rows: log.filter((row) => row.seq > after) });
    const resolved = road === 'seq' ? { ...RESOLVED, seq: { epoch: 'e1', from: 7, tail: seqTail } } : RESOLVED;
    const { stop } = start(wire, page, session);
    assert.equal(fastRoadHeld('prod-1'), false, `${road}: before the resolve answers, the fast road is as before`);
    await flush();
    wire.resolves[0].resolve({ ok: true, value: resolved });
    await flush();
    // Another screen updates Score after the resolve; this page, booting, presses its own update.
    commit('Score', { t: 'update', data: { f0: 'OLDER' }, oid: 'peer-1' });
    press('Score', { t: 'update', data: { f0: 'MINE' }, oid: 'mine-1' });
    await flush();
    // The seed, then the history, then the follow's join, which replays every row after the resolve.
    wire.replays[0].resolve([]);
    await flush();
    await flush();
    assert.equal(monitor.Score, 'MINE', `${road}: the press is on this monitor once the rows before it are, without waiting for the follow`);
    wire.tails[0].resolve([]);
    await flush();
    const follow = wire.follows.at(-1);
    follow.opts.onBusy?.(true);
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    for (const row of log) follow.opts.onRow(row);
    assert.equal(monitor.Score, 'MINE', `${road}: the other screen's older row did not land over this page's press`);
    assert.equal(fastRoadHeld('prod-1'), true, `${road}: joined, its read not done: the boot still holds the fast road`);
    follow.opts.onLevel?.();
    follow.opts.onBusy?.(false);
    // OUTSIDE THE BOOT: caught up, the fast road is as before. A press applies here at once,
    // before any row of it exists, and its echo is dropped.
    assert.equal(fastRoadHeld('prod-1'), false, `${road}: caught up, the hold is gone`);
    // (Score's own hold-back from the held press, 1200 ms after it landed, has run out.)
    slow.clear();
    const after = press('Score', { t: 'update', data: { f0: 'FAST' }, oid: 'mine-2' });
    assert.equal(monitor.Score, 'FAST', `${road}: applied at the press`);
    follow.opts.onRow(after);
    assert.equal(monitor.Score, 'FAST');
    stop();
    assert.equal(fastRoadHeld('prod-1'), false, `${road}: stopped, nothing held`);
  }
});

test('A BOOT-TIME PRESS ABANDONED UNANSWERED (#3182): the boot finds its row after the resolve without waiting for the seed or handing anything to the page; once caught up it reads nothing', async () => {
  const wire = scriptedWire();
  const session = createPlayoutSession('prod-1');
  const { monitor, apply, log, commit } = boardAndLog(session);
  wire.io.hostedControlTail = async (_slug, after) => log.filter((row) => row.id > after);
  const { stop } = start(wire, fakePage({ hear: (items) => apply(items) }), session);
  await flush();
  wire.resolves[0].resolve({ ok: true, value: RESOLVED });
  await flush();
  // Every attempt of this page's press went unanswered; the server committed one all the same.
  commit('Score', { t: 'update', data: { f0: 'MINE' }, oid: 'mine-1' });
  const mine = (msg) => msg.oid === 'mine-1';
  assert.equal(await heldRowsHave('prod-1', mine, 60_000), true, 'its own row is found, the seed still out');
  assert.equal(await heldRowsHave('prod-1', (msg) => msg.oid === 'never-sent', 60_000), false);
  assert.equal(monitor.Score, undefined, 'only looked: the landed path reads it into the page, in order');
  heldPressLanded('prod-1');
  wire.replays[0].resolve([]);
  await flush();
  await flush();
  assert.equal(monitor.Score, 'MINE', 'landed, it is on this monitor once the seed is in');
  // Caught up: the follow hears the log, and nothing is held or read.
  wire.tails[0].resolve([]);
  await flush();
  const follow = wire.follows.at(-1);
  follow.opts.onBusy?.(true);
  follow.opts.onLevel?.();
  follow.opts.onBusy?.(false);
  assert.equal(fastRoadHeld('prod-1'), false);
  assert.equal(await heldRowsHave('prod-1', mine, 60_000), false);
  stop();
});

test('A BOOT-TIME PRESS STILL ON ITS WAY AS THE BOOT ENDS (#3140): a later press of its graphic waits for its row; a failed read loses nothing; the hold ends with the wire', async () => {
  const booted = async (io = {}) => {
    const wire = scriptedWire();
    const session = createPlayoutSession('prod-1');
    const board = boardAndLog(session);
    Object.assign(wire.io, { hostedControlTail: async (_slug, after) => board.log.filter((row) => row.id > after) }, io);
    const { stop } = start(wire, fakePage({ hear: (items) => board.apply(items) }), session);
    await flush();
    wire.resolves[0].resolve({ ok: true, value: RESOLVED });
    await flush();
    return { wire, session, stop, ...board };
  };
  const caughtUp = async (wire) => {
    wire.replays[0].resolve([]);
    await flush();
    wire.tails[0].resolve([]);
    await flush();
    const follow = wire.follows.at(-1);
    follow.opts.onBusy?.(true);
    follow.opts.onLevel?.();
    follow.opts.onBusy?.(false);
    return follow;
  };
  // Pressed during the boot, its send slow; the follow catches up; the operator presses again.
  {
    const { wire, stop, monitor, press, slow } = await booted();
    const land = press('Score', { t: 'update', data: { f0: 'FIRST' }, oid: 'm1' }, { later: true });
    const follow = await caughtUp(wire);
    assert.equal(fastRoadHeld('prod-1'), false);
    const second = press('Score', { t: 'update', data: { f0: 'SECOND' }, oid: 'm2' }, { later: true });
    const first = land();
    slow.delete('Score');
    await flush();
    follow.opts.onRow(first);
    follow.opts.onRow(second());
    assert.equal(monitor.Score, 'SECOND', 'the later press stands here, as on air');
    stop();
  }
  // Slower still: the held press is on its way past the hold-back window, and a press waits behind
  // the one that waited behind it. Neither later press moves this monitor before the rows before it.
  {
    const { wire, stop, monitor, press, slow } = await booted();
    const landFirst = press('Score', { t: 'update', data: { f0: 'FIRST' }, oid: 'm1' }, { later: true });
    const follow = await caughtUp(wire);
    slow.clear(); // the window from its press has run out; it is still on its way
    const landSecond = press('Score', { t: 'update', data: { f0: 'SECOND' }, oid: 'm2' }, { later: true });
    follow.opts.onRow(landFirst());
    slow.clear();
    const landThird = press('Score', { t: 'update', data: { f0: 'THIRD' }, oid: 'm3' }, { later: true });
    follow.opts.onRow(landSecond());
    assert.equal(monitor.Score, 'SECOND', 'the first press\'s row did not land over the second');
    follow.opts.onRow(landThird());
    assert.equal(monitor.Score, 'THIRD', 'the newest press stands here, as on air');
    stop();
  }
  // An older row with no command id (a feed's, written by the server): the read hands nothing from
  // it on, and the follow's replay brings both in log order.
  {
    const { wire, stop, monitor, press, log, commit } = await booted();
    commit('Score', { t: 'update', data: { f0: 'FEED' }, src: 'api' });
    press('Score', { t: 'update', data: { f0: 'MINE' }, oid: 'm1' });
    wire.replays[0].resolve([]);
    await flush();
    await flush();
    assert.notEqual(monitor.Score, 'MINE', 'not ahead of the feed\'s older row');
    wire.tails[0].resolve([]);
    await flush();
    for (const row of log) wire.follows.at(-1).opts.onRow(row);
    assert.equal(monitor.Score, 'MINE', 'after it, as on air');
    stop();
  }
  // The read after a held press fails: the follow's replay brings the press.
  {
    const { wire, stop, monitor, press, log } = await booted({ hostedControlTail: async () => null });
    press('Score', { t: 'update', data: { f0: 'MINE' }, oid: 'm1' });
    wire.replays[0].resolve([]);
    await flush();
    await flush();
    assert.equal(monitor.Score, undefined, 'the read failed: nothing yet');
    wire.tails[0].resolve([]);
    await flush();
    for (const row of log) wire.follows.at(-1).opts.onRow(row);
    assert.equal(monitor.Score, 'MINE', 'not lost');
    stop();
  }
  // A production that is no longer published holds nothing; a wire stopped mid-boot neither.
  {
    const wire = scriptedWire();
    const { stop } = start(wire, fakePage());
    await flush();
    wire.resolves[0].resolve({ ok: true, value: null });
    await flush();
    assert.equal(fastRoadHeld('prod-1'), false, 'no production: no boot to hold for');
    stop();
  }
  // Two wires of one production (a switch away and back): the old one's stop leaves the new hold.
  {
    const a = scriptedWire();
    const { stop: stopA } = start(a, fakePage());
    await flush();
    a.resolves[0].resolve({ ok: true, value: RESOLVED });
    await flush();
    const b = scriptedWire();
    const { stop: stopB } = start(b, fakePage());
    await flush();
    b.resolves[0].resolve({ ok: true, value: RESOLVED });
    await flush();
    stopA();
    assert.equal(fastRoadHeld('prod-1'), true, 'the new boot still holds');
    stopB();
    assert.equal(fastRoadHeld('prod-1'), false, 'stopped mid-boot');
  }
});

test('A PRESS MADE BEFORE THE RESOLVE ANSWERS, ON A PAGE WHOSE ROAD IS KNOWN (#3181): it waits for the answer, as a fresh page\'s does, so another screen\'s older row never lands over it', async () => {
  const wire = scriptedWire();
  const session = createPlayoutSession('prod-1');
  const { monitor, apply, log, commit, press } = boardAndLog(session);
  wire.io.hostedControlTail = async (_slug, after) => log.filter((row) => row.id > after);
  const { stop } = start(wire, fakePage({ hear: (items) => apply(items) }), session);
  try {
    assert.equal(resolving('ctl-1'), true, 'the resolve is out: a press waits for it (hostedControl.ts `roadKnown`)');
    await flush();
    // Another screen updates Score after the head the resolve will answer; this page, its road known
    // from the wire before, presses its own update. As `roadDecided` does, the press waits while the
    // resolve is out, then leaves.
    commit('Score', { t: 'update', data: { f0: 'OLDER' }, oid: 'peer-1' });
    let woke = 0;
    const pressed = (async () => {
      // hostedControl.ts `roadDecided`'s wait: the answer wakes it, never its 100 ms poll here.
      while (resolving('ctl-1')) await resolvedOrAfter('ctl-1', 60_000);
      woke = Date.now();
      press('Score', { t: 'update', data: { f0: 'MINE' }, oid: 'mine-1' });
    })();
    await flush();
    assert.equal(monitor.Score, undefined, 'not applied while the resolve is out');
    const answeredAt = Date.now();
    wire.resolves[0].resolve({ ok: true, value: RESOLVED });
    await pressed;
    assert.ok(woke - answeredAt < 1_000, 'the answer woke the press');
    await flush();
    assert.equal(resolving('ctl-1'), false, 'answered');
    wire.replays[0].resolve([]);
    await flush();
    await flush();
    assert.equal(monitor.Score, 'MINE', 'read in once the seed is in, after the older row');
    wire.tails[0].resolve([]);
    await flush();
    const follow = wire.follows.at(-1);
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    follow.opts.onBusy(true);
    for (const row of log) follow.opts.onRow(row);
    follow.opts.onLevel();
    follow.opts.onBusy(false);
    assert.equal(monitor.Score, 'MINE', 'the follow\'s replay of the older row did not land over the press');
    assert.equal(fastRoadHeld('prod-1'), false, 'caught up: the hold is gone');
  } finally {
    stop();
  }
  assert.equal(resolving('ctl-1'), false, 'stopped: nothing waits');
  // A wire stopped, or answered with no production, while its resolve is out lets presses go.
  {
    const w = scriptedWire();
    const { stop: s1 } = start(w, fakePage());
    assert.equal(resolving('ctl-1'), true);
    s1();
    assert.equal(resolving('ctl-1'), false, 'stopped');
    const w2 = scriptedWire();
    const { stop: s2 } = start(w2, fakePage());
    await flush();
    w2.resolves[0].resolve({ ok: true, value: null });
    await flush();
    assert.equal(resolving('ctl-1'), false, 'no production');
    s2();
  }
});

test('A BROADCAST HEARD BEFORE THE JOIN\'S WALK (#3181, id road): not applied until the follow has caught up, so the walk\'s replay of an older row never lands over it; its row brings it', async () => {
  const wire = scriptedWire();
  const session = createPlayoutSession('prod-1');
  const { monitor, apply } = boardAndLog(session);
  const { stop } = start(wire, fakePage({ hear: (items) => apply(items) }), session);
  try {
    await boot(wire);
    const follow = wire.follows[0];
    follow.answer.resolve(() => {});
    await flush();
    // Another screen's newer update is broadcast before the join's walk starts.
    const older = { id: 1001, graphic: 'Score', msg: { t: 'update', data: { f0: 'OLDER' }, oid: 'peer-1' } };
    const newer = { id: 1002, graphic: 'Score', msg: { t: 'update', data: { f0: 'NEWER' }, oid: 'peer-2' } };
    follow.opts.onCommand([{ graphic: newer.graphic, msg: newer.msg }]);
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    follow.opts.onBusy(true);
    follow.opts.onRow(older);
    follow.opts.onRow(newer);
    follow.opts.onLevel();
    follow.opts.onBusy(false);
    assert.equal(monitor.Score, 'NEWER', 'the walk\'s older row did not land over the broadcast');
    // Caught up: a broadcast is applied at once, as before, and its row is dropped as its echo.
    const fast = { id: 1003, graphic: 'Score', msg: { t: 'update', data: { f0: 'FAST' }, oid: 'peer-3' } };
    follow.opts.onCommand([{ graphic: fast.graphic, msg: fast.msg }]);
    assert.equal(monitor.Score, 'FAST', 'applied as it is heard');
    follow.opts.onRow(fast);
    assert.equal(monitor.Score, 'FAST');
    // The channel drops and joins again: the same holds until its read of what it missed is in.
    follow.opts.onStatus({ status: 'CHANNEL_ERROR', everJoined: true });
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    const missed = { id: 1004, graphic: 'Score', msg: { t: 'update', data: { f0: 'MISSED' }, oid: 'peer-4' } };
    const latest = { id: 1005, graphic: 'Score', msg: { t: 'update', data: { f0: 'LATEST' }, oid: 'peer-5' } };
    follow.opts.onCommand([{ graphic: latest.graphic, msg: latest.msg }]);
    follow.opts.onBusy(true);
    follow.opts.onRow(missed);
    follow.opts.onRow(latest);
    follow.opts.onLevel();
    follow.opts.onBusy(false);
    assert.equal(monitor.Score, 'LATEST', 'the rejoin\'s older row did not land over the broadcast');
  } finally {
    stop();
  }
});

test('THIS PAGE\'S OWN PRESS BETWEEN A REJOIN AND ITS WALK (#3292, id road): it takes the durable road from the rejoin edge until that walk has levelled, so the walk\'s replay of an older missed row never lands over it', async () => {
  const wire = scriptedWire();
  const { stop } = start(wire, fakePage());
  try {
    await boot(wire);
    const follow = wire.follows[0];
    follow.answer.resolve(() => {});
    await flush();
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    follow.opts.onLevel();
    assert.equal(fastRoadHeld('prod-1'), false, 'caught up: a press rides the fast road');
    follow.opts.onStatus({ status: 'CHANNEL_ERROR', everJoined: true });
    assert.equal(fastRoadHeld('prod-1'), false, 'the drop alone changes nothing here (#3292 item 1)');
    // The rejoin: its walk waits a spread of up to 5 s before it starts.
    follow.opts.onRejoin(true);
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    assert.equal(fastRoadHeld('prod-1'), true, 'from the rejoin edge, this page\'s press takes the durable road');
    follow.opts.onRejoin(true);
    follow.opts.onRejoin(false);
    assert.equal(fastRoadHeld('prod-1'), false, 'the rejoin\'s walk levelled: the fast road is back');
    follow.opts.onRejoin(true);
  } finally {
    stop();
  }
  assert.equal(fastRoadHeld('prod-1'), false, 'stopped mid-rejoin: nothing held');
});

test('A WALK THAT STARTED BEFORE A REJOIN (#3292, id road): its level does not reopen the gate on other screens\' broadcasts; only the rejoin\'s own walk does', async () => {
  const wire = scriptedWire();
  const session = createPlayoutSession('prod-1');
  const { monitor, apply } = boardAndLog(session);
  const { stop } = start(wire, fakePage({ hear: (items) => apply(items) }), session);
  try {
    await boot(wire);
    const follow = wire.follows[0];
    follow.answer.resolve(() => {});
    await flush();
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    follow.opts.onLevel();
    // A poll's walk is in flight as the channel drops and joins again.
    follow.opts.onBusy(true);
    follow.opts.onStatus({ status: 'CHANNEL_ERROR', everJoined: true });
    follow.opts.onRejoin(true);
    follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    // That older walk levels: it may have read before the missed rows were there.
    follow.opts.onLevel();
    follow.opts.onBusy(false);
    const missed = { id: 1004, graphic: 'Score', msg: { t: 'update', data: { f0: 'MISSED' }, oid: 'peer-4' } };
    const latest = { id: 1005, graphic: 'Score', msg: { t: 'update', data: { f0: 'LATEST' }, oid: 'peer-5' } };
    follow.opts.onCommand([{ graphic: latest.graphic, msg: latest.msg }]);
    assert.notEqual(monitor.Score, 'LATEST', 'held: the rejoin\'s walk has not read what the channel missed');
    // The rejoin's own walk.
    follow.opts.onBusy(true);
    follow.opts.onRow(missed);
    follow.opts.onRow(latest);
    follow.opts.onLevel();
    follow.opts.onRejoin(false);
    follow.opts.onBusy(false);
    assert.equal(monitor.Score, 'LATEST', 'the missed row did not land over the broadcast');
    const fast = { id: 1006, graphic: 'Score', msg: { t: 'update', data: { f0: 'FAST' }, oid: 'peer-6' } };
    follow.opts.onCommand([{ graphic: fast.graphic, msg: fast.msg }]);
    assert.equal(monitor.Score, 'FAST', 'levelled: a broadcast is applied at once again');
  } finally {
    stop();
  }
});

test('a resolve that fails is asked again, and the header says so until it answers', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { stop } = start(wire, page);
  await flush();
  wire.resolves[0].resolve({ ok: false, error: 'outage' });
  await flush();
  assert.deepEqual(page.said, ['starting', 'waiting true']);
  assert.equal(wire.resolves.length, 2, 'asked again');
  wire.resolves[1].resolve({ ok: true, value: RESOLVED });
  await flush();
  assert.equal(page.said.at(-2), 'waiting false');
  stop();
});

test('a production that is no longer published (a null answer) seeds nothing and follows nothing', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { session, stop } = start(wire, page);
  await flush();
  wire.resolves[0].resolve({ ok: true, value: null });
  await flush();
  assert.deepEqual(wire.calls, ['resolve ctl-1']);
  assert.equal(session.air.get().bootLive, null);
  // The page hears that the answer was no, so a watcher's tab stops saying it is reading (AC-6).
  assert.ok(page.said.includes('unresolved'), page.said.join(' | '));
  stop();
});

test('THE MOVES GUARD through the lifetime: a Take while the resolve or its replay is out stands', async () => {
  for (const when of ['resolve', 'replay']) {
    const wire = scriptedWire();
    const page = fakePage();
    const { session, stop } = start(wire, page);
    await flush();
    const take = () => session.apply((parts) => ({ ...parts, air: moveLiveCue(parts.air, (m) => withLiveCue(m, 'lt', 'c9')) }));
    if (when === 'resolve') take();
    wire.resolves[0].resolve({ ok: true, value: { ...RESOLVED, liveCue: {} } });
    await flush();
    if (when === 'replay') take();
    wire.replays[0].resolve([]);
    await flush();
    assert.deepEqual(session.air.get().liveCue, { lt: 'c9' }, `a Take during the ${when} is not overwritten`);
    assert.equal(session.air.get().bootLive, null, 'and no boot recovery is keyed');
    assert.ok(page.said.includes('recovered lt'), 'what air holds is still known: the follow carries the rest');
    stop();
  }
});

test('#2162 through the lifetime: a Take of one graphic while the replay is out leaves the other on PROGRAM', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { session, stop } = start(wire, page);
  await flush();
  wire.resolves[0].resolve({ ok: true, value: RESOLVED });
  await flush();
  // The Take as this page applies it: its marker, then its commands.
  session.apply((parts) => ({ ...parts, air: moveLiveCue(parts.air, (m) => withLiveCue(m, 'score', 'c9'), ['score']) }));
  const clocks = { clocks: new Map(), pairs: new Map() };
  session.apply((parts) => ({ ...parts, air: claimAndApply(parts.air, [{ graphic: 'score', msg: { t: 'update', data: { f1: '2' }, oid: 't1' } }, { graphic: 'score', msg: { t: 'play', oid: 't1' } }], session.applied, clocks, 0).air }));
  const row = { graphic: 'lt', msg: { t: 'update', data: { f1: 'after the report' } } };
  wire.replays[0].resolve([row]);
  await flush();
  assert.deepEqual(session.air.get().liveCue, { lt: 'c1', score: 'c9' });
  assert.deepEqual(session.air.get().bootLive, { lt: 'c1' }, 'the boot recovery puts the one on air on PROGRAM');
  assert.deepEqual(session.air.get().bootReplay, [row], 'with the rows after its report');
  assert.deepEqual(session.air.get().aired.lt, { f0: 'REPORTED', f1: 'after the report' });
  stop();
});

test('A +1 HEARD WHILE THE RESOLVE OR ITS REPLAY IS OUT (#2088): the older report does not put it back', async () => {
  for (const when of ['resolve', 'replay']) {
    const wire = scriptedWire();
    const page = fakePage();
    const { session, stop } = start(wire, page);
    await flush();
    // The row of this page's +1, heard on the follow as the page hears it (`claimAndApply`).
    const plusOne = () => session.apply((parts) => ({ ...parts, air: claimAndApply(parts.air, [{ graphic: 'lt', msg: { t: 'update', data: { f0: 'PLUS ONE' }, oid: 'p1' } }], session.applied, { clocks: new Map(), pairs: new Map() }, 0).air }));
    if (when === 'resolve') plusOne();
    wire.resolves[0].resolve({ ok: true, value: { ...RESOLVED, live: { lt: { data: { f0: 'REPORTED', f1: 'ALSO REPORTED' } } } } });
    await flush();
    if (when === 'replay') plusOne();
    wire.replays[0].resolve([{ graphic: 'lt', msg: { t: 'update', data: { f0: 'OLDER ROW' } } }]);
    await flush();
    assert.deepEqual(session.air.get().aired.lt, { f0: 'PLUS ONE', f1: 'ALSO REPORTED' }, `a +1 heard during the ${when} stands; the rest seeds from the report`);
    assert.deepEqual(session.air.get().liveCue, { lt: 'c1' }, 'the marker seeds as before');
    stop();
  }
});

test('the request read is the attempt that ANSWERS: a move before a failed attempt does not skip the seed', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { session, stop } = start(wire, page);
  await flush();
  session.apply((parts) => ({ ...parts, air: moveLiveCue(parts.air, (m) => withLiveCue(m, 'score', 'c5')) }));
  wire.resolves[0].resolve({ ok: false, error: 'outage' });
  await flush();
  wire.resolves[1].resolve({ ok: true, value: RESOLVED });
  await flush();
  wire.replays[0].resolve([]);
  await flush();
  assert.deepEqual(session.air.get().liveCue, { lt: 'c1' }, 'the answer is newer than that move, so it seeds');
  stop();
});

test('the follow: commands and rows reach `hear`, rows the log, reports the machine state, a src row the tree', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { session, stop } = start(wire, page);
  await boot(wire);
  const follow = wire.follows[0];
  follow.answer.resolve(() => (follow.unsubscribed += 1));
  await flush();
  page.said.length = 0;
  // A broadcast heard before a read of the follow's reached the end is not applied (#3181): its row
  // brings it, in log order.
  follow.opts.onCommand([{ graphic: 'lt', msg: { t: 'next', oid: 'n0' } }]);
  assert.deepEqual(page.said, [], 'not heard before the follow levels');
  follow.opts.onBusy(true);
  follow.opts.onLevel();
  follow.opts.onBusy(false);
  follow.opts.onCommand([{ graphic: 'lt', msg: { t: 'play', oid: 'p1' } }]);
  follow.opts.onRow({ id: 1001, graphic: 'lt', msg: { t: 'play', oid: 'p1' } });
  follow.opts.onRow({ id: 1002, graphic: 'lt', msg: { t: 'live', state: { groups: { main: 'out' } } } });
  follow.opts.onRow({ id: 1003, graphic: 'sb', msg: { t: 'update', data: { f1: '2' }, src: 'api' } });
  follow.opts.onRow({ id: 1004, graphic: 'sb', msg: { t: 'staged', data: {}, src: 'operator' } });
  follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  follow.opts.onCommandStatus('SUBSCRIBED');
  // A (re)join reads what the channel missed: until that read reaches the end, no broadcast.
  follow.opts.onCommand([{ graphic: 'lt', msg: { t: 'next', oid: 'n1' } }]);
  follow.opts.onBusy(true);
  follow.opts.onLevel();
  follow.opts.onBusy(false);
  follow.opts.onCommand([{ graphic: 'lt', msg: { t: 'stop', oid: 's1' } }]);
  assert.deepEqual(page.said, [
    'hear lt:play',
    'hear lt:play',
    'hear lt:live',
    'state lt {"groups":{"main":"out"}}',
    'hear sb:update',
    'refresh',
    'hear sb:staged',
    'follow SUBSCRIBED',
    'command SUBSCRIBED',
    'hear lt:stop',
  ]);
  assert.deepEqual(session.log.get().entries.map((e) => e.id), [1003, 1002, 1001, 990], 'one line per row; typing has none');
  stop();
  assert.equal(follow.unsubscribed, 1);
});

test('a newer report forgets the boot replay, so a rebuilt stage reads what was seen since', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { session, stop } = start(wire, page);
  await boot(wire, RESOLVED, [{ graphic: 'lt', msg: { t: 'update', data: { f1: 'row' } } }]);
  assert.notEqual(session.air.get().bootReplay, null);
  wire.follows[0].answer.resolve(() => {});
  await flush();
  wire.follows[0].opts.onRow({ id: 1001, graphic: 'lt', msg: { t: 'live', state: null } });
  assert.equal(session.air.get().bootReplay, null);
  stop();
});

test('timed cues on the numbered log: the arm wire follows the rows, resets with the epoch, and stands down when the server keeps none', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  assert.equal(wire.arms.length, 1);
  assert.equal(wire.arms[0].options.slug, 'ctl-1');
  assert.ok(page.said.includes('armWire set'));
  const follow = wire.follows[0];
  assert.equal(follow.opts.seq.epoch, 'e1', 'the follow takes the numbered log');
  follow.answer.resolve(() => {});
  await flush();
  follow.opts.onRow({ id: 1001, graphic: 'lt', msg: { t: 'cue', cue: 'c1' } });
  follow.opts.onEpochReset();
  assert.equal(wire.arms[0].rows.length, 1);
  assert.equal(wire.arms[0].resets, 1);
  wire.arms[0].onState('missing');
  assert.equal(wire.arms[0].stops, 1);
  assert.deepEqual(page.said.slice(-2), ['armWire null', 'arms missing']);
  follow.opts.onRow({ id: 1002, graphic: 'lt', msg: { t: 'cue', cue: null } });
  assert.equal(wire.arms[0].rows.length, 1, 'a stood-down arm wire hears no more rows');
  stop();
  assert.equal(wire.arms[0].stops, 1, 'and is not stopped twice');
});

test('the heartbeat: every 30 s the clock ticks and the output\'s last heartbeat is asked; no answer is not an answer', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { stop } = start(wire, page);
  const [timer] = [...wire.timers.values()];
  assert.equal(timer.ms, SEEN_EVERY_MS);
  timer.run();
  wire.seen[0].resolve('2026-10-23T10:01:00Z');
  await flush();
  timer.run();
  wire.seen[1].resolve(null);
  await flush();
  assert.deepEqual(page.said.filter((s) => s.startsWith('tick') || s.startsWith('seenAt')), ['tick', 'seenAt 2026-10-23T10:01:00Z', 'tick']);
  timer.run();
  stop();
  wire.seen[2].resolve('late');
  await flush();
  assert.equal(page.said.includes('seenAt late'), false, 'an answer after the stop is dropped');
  assert.equal(wire.timers.size, 0, 'the timer is cleared');
});

test('the stop: the follow, the timer and the arm wire end once, and the page hears pending again', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  const follow = wire.follows[0];
  follow.answer.resolve(() => (follow.unsubscribed += 1));
  await flush();
  page.said.length = 0;
  stop();
  stop();
  assert.equal(follow.unsubscribed, 1);
  assert.equal(wire.arms[0].stops, 1);
  assert.equal(wire.timers.size, 0);
  assert.deepEqual(page.said, ['waiting false', 'armWire null', 'arms pending']);
  follow.opts.onRow({ id: 2000, graphic: 'lt', msg: { t: 'play' } });
  follow.opts.onCommand([{ graphic: 'lt', msg: { t: 'play' } }]);
  follow.opts.onStatus({ status: 'CLOSED', everJoined: true });
  assert.deepEqual(page.said, ['waiting false', 'armWire null', 'arms pending'], 'nothing after the stop reaches the page');
});

test('late answers after the stop change nothing, at every await', async () => {
  for (const stage of ['resolve', 'replay', 'tail', 'follow']) {
    const wire = scriptedWire();
    const page = fakePage();
    const { session, stop } = start(wire, page);
    await flush();
    const at = (s) => s === stage;
    if (at('resolve')) stop();
    wire.resolves[0].resolve({ ok: true, value: RESOLVED });
    await flush();
    if (at('replay')) stop();
    wire.replays[0]?.resolve([]);
    await flush();
    if (at('tail')) stop();
    wire.tails[0]?.resolve([{ id: 990, graphic: 'lt', msg: { t: 'play' } }]);
    await flush();
    if (at('follow')) stop();
    let unsubscribed = 0;
    wire.follows[0]?.answer.resolve(() => (unsubscribed += 1));
    await flush();
    if (stage === 'resolve') {
      assert.equal(session.air.get().reports, null, 'stopped during the resolve: nothing of its answer lands');
      assert.equal(page.said.includes('resolved prod-1'), false);
    }
    if (stage === 'resolve' || stage === 'replay') assert.equal(session.air.get().bootLive, null, `stopped during the ${stage}: no seed`);
    if (stage !== 'follow') assert.equal(wire.follows.length, 0, `stopped during the ${stage}: no follow`);
    if (stage === 'resolve' || stage === 'replay' || stage === 'tail') assert.deepEqual(session.log.get().entries, [], 'no history');
    if (stage === 'follow') assert.equal(unsubscribed, 1, 'a follow that answers after the stop is ended at once');
  }
});

test('a production switch mid-flight: the first session\'s late answers write nothing, the next session seeds its own', async () => {
  const wire = scriptedWire();
  const pageA = fakePage();
  const a = start(wire, pageA, createPlayoutSession('prod-a'));
  await flush();
  // The operator opens another production: the first session ends (its wire stops with it).
  a.session.dispose();
  const pageB = fakePage();
  const b = start(wire, pageB, createPlayoutSession('prod-b'));
  await flush();
  assert.equal(wire.resolves.length, 2);
  // The first production's answer lands late, after the second's has been asked.
  wire.resolves[0].resolve({ ok: true, value: { ...RESOLVED, liveCue: { lt: 'a-cue' } } });
  await flush();
  assert.equal(wire.replays.length, 0, 'the ended session asks nothing more');
  assert.equal(pageA.said.includes('resolved prod-1'), false);
  assert.equal(a.session.air.get(), NO_AIR);
  wire.resolves[1].resolve({ ok: true, value: { ...RESOLVED, liveCue: { lt: 'b-cue' } } });
  await flush();
  wire.replays[0].resolve([]);
  await flush();
  assert.deepEqual(b.session.air.get().liveCue, { lt: 'b-cue' });
  assert.deepEqual(pageA.said.at(-1), 'arms pending', 'the first page heard only its stop');
  b.stop();
  a.stop();
});

test('a session that had already ended asks nothing', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const session = createPlayoutSession('prod-1');
  session.dispose();
  start(wire, page, session);
  await flush();
  assert.deepEqual(wire.calls, []);
  assert.equal(wire.timers.size, 0);
});

test('a restarted wire (unpublish, publish again) forgets the old boot replay, even when the guard skips the new seed', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const session = createPlayoutSession('prod-1');
  const first = start(wire, page, session);
  await boot(wire, RESOLVED, [{ graphic: 'lt', msg: { t: 'update', data: { f1: 'old row' } } }]);
  assert.notEqual(session.air.get().bootReplay, null);
  first.stop();
  const second = start(wire, page, session);
  assert.equal(session.air.get().bootReplay, null, 'the old rows are not what air holds any more');
  await flush();
  // A Take while the new resolve is out: the seed is skipped, and the old rows must not survive it.
  session.apply((parts) => ({ ...parts, air: moveLiveCue(parts.air, (m) => withLiveCue(m, 'lt', 'c9')) }));
  wire.resolves.at(-1).resolve({ ok: true, value: RESOLVED });
  await flush();
  wire.replays.at(-1).resolve([{ graphic: 'lt', msg: { t: 'update', data: { f1: 'new row' } } }]);
  await flush();
  assert.equal(session.air.get().bootReplay, null);
  second.stop();
});

test('THE HAND-OVER (#1797): a value applied while the page reloaded, whose frame the output lost, airs at the page\'s first join with no further update', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // The production's numbered log, and an output following it as src/output/main.ts does.
  const log = [1, 2, 3].map((seq) => ({ id: 100 + seq, seq, graphic: 'Party totals', msg: { t: 'update', data: { f8: `277,${seq}00` }, src: 'api' } }));
  const aired = [];
  const output = createSeqFollower({
    from: 3,
    epoch: 'e1',
    tail: async (after) => ({ epoch: 'e1', rows: log.filter((r) => r.seq > after) }),
    onRows: (rows) => aired.push(...rows.map((r) => r.seq)),
  });
  const write = (msg, graphic = 'Party totals') => {
    const row = { id: 100 + log.length + 1, seq: log.length + 1, graphic, msg };
    log.push(row);
    return row;
  };
  // Mid-reload the feed applies 277,600, and Realtime drops its frame: the output never hears it.
  write({ t: 'update', data: { f8: '277,600' }, src: 'api' });
  const wire = scriptedWire();
  // The ping is a numbered row like any other; its frame reaches the output, and this page.
  wire.onPing = (id) => {
    const row = write({ t: 'ping', id, at: 0 }, '');
    output.offer({ epoch: 'e1', rows: [row] });
    wire.follows[0].opts.onRow(row);
    return { ok: true, at: 0 };
  };
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 4 } });
  const follow = wire.follows[0];
  follow.answer.resolve(() => {});
  await flush();
  assert.deepEqual(wire.pings, [], 'nothing before the page\'s own road is up');
  t.mock.timers.tick(10_000);
  await flush();
  assert.deepEqual(aired, [], 'with no further update nothing tells the output it is behind: no frame, so no gap');
  follow.opts.onStatus({ status: 'CHANNEL_ERROR', everJoined: false });
  assert.deepEqual(wire.pings, [], 'nor on a join that failed');
  follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  follow.opts.onLevel?.();
  await flush();
  assert.equal(wire.pings.length, 1, 'one ping at the first join');
  assert.match(wire.pings[0], /^[a-z0-9]{8,40}$/, 'an id control_ping_seq takes');
  assert.equal(answersPing(wire.pings[0]), false, 'and one no output answers in place of a Prepare for Live press');
  // The ping's frame has a gap in front of it: the reorder window, then one tail read.
  t.mock.timers.tick(REORDER_WINDOW_MS);
  for (let i = 0; i < 5; i += 1) await flush();
  assert.deepEqual(aired, [4, 5], 'the lost value reached the output, once, before the ping and in order');
  // A rejoin and every poll tick report SUBSCRIBED again: still the one ping.
  follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  follow.opts.onLevel?.();
  follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  follow.opts.onLevel?.();
  await flush();
  assert.equal(wire.pings.length, 1, 'never a ping per status or per poll');
  const confirm = [...wire.timers.values()].find((timer) => timer.once);
  assert.equal(confirm?.ms, HANDOVER_CONFIRM_MS, 'the page waits for its ping to come back');
  confirm.run();
  await flush();
  assert.equal(wire.pings.length, 1, 'a ping that came back live is not sent again');
  stop();
  output.stop();
});

test('THE HAND-OVER SURVIVES A LOST PING (#1797): a ping whose frame never comes back is sent again, and the lost value airs', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = [1, 2, 3].map((seq) => ({ id: 100 + seq, seq, graphic: 'Party totals', msg: { t: 'update', data: { f8: `277,${seq}00` }, src: 'api' } }));
  const aired = [];
  const output = createSeqFollower({
    from: 3,
    epoch: 'e1',
    tail: async (after) => ({ epoch: 'e1', rows: log.filter((r) => r.seq > after) }),
    onRows: (rows) => aired.push(...rows.map((r) => r.seq)),
  });
  const write = (msg, graphic = 'Party totals') => {
    const row = { id: 100 + log.length + 1, seq: log.length + 1, graphic, msg };
    log.push(row);
    return row;
  };
  // The value's frame is lost mid-reload, and so is the first ping's: the road is still dropping.
  write({ t: 'update', data: { f8: '277,600' }, src: 'api' });
  const wire = scriptedWire();
  wire.onPing = (id) => {
    const row = write({ t: 'ping', id, at: 0 }, '');
    if (wire.pings.length > 1) {
      output.offer({ epoch: 'e1', rows: [row] });
      wire.follows[0].opts.onRow(row);
    }
    return { ok: true, at: 0 };
  };
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 4 } });
  const follow = wire.follows[0];
  follow.answer.resolve(() => {});
  await flush();
  follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  follow.opts.onLevel?.();
  await flush();
  t.mock.timers.tick(10_000);
  for (let i = 0; i < 5; i += 1) await flush();
  assert.equal(wire.pings.length, 1);
  assert.deepEqual(aired, [], 'the first ping\'s frame was lost too: the output still knows nothing');
  const runOnce = async () => {
    const entry = [...wire.timers].find(([, timer]) => timer.once);
    if (!entry) return null;
    wire.timers.delete(entry[0]);
    entry[1].run();
    await flush();
    return entry[1].ms;
  };
  assert.equal(await runOnce(), HANDOVER_CONFIRM_MS, 'the page waited for its ping to come back');
  assert.equal(wire.pings.length, 2, 'and, not seeing it, sent another');
  t.mock.timers.tick(REORDER_WINDOW_MS);
  for (let i = 0; i < 5; i += 1) await flush();
  assert.deepEqual(aired, [4, 5, 6], 'the lost value reached the output, once and in order, with the lost ping');
  await runOnce();
  assert.equal(wire.pings.length, 2, 'the second came back live: no third');
  stop();
  output.stop();
});

test('a hand-over ping seen only through a tail read is sent again; the retries are bounded', async () => {
  const wire = scriptedWire();
  wire.onPing = (id) => {
    const follow = wire.follows[0];
    follow.opts.onReplay(true);
    follow.opts.onRow({ id: 900 + wire.pings.length, seq: 50 + wire.pings.length, graphic: '', msg: { t: 'ping', id, at: 0 } });
    follow.opts.onReplay(false);
    return { ok: true, at: 0 };
  };
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  wire.follows[0].answer.resolve(() => {});
  await flush();
  wire.follows[0].opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  wire.follows[0].opts.onLevel?.();
  for (let i = 0; i < 6; i += 1) {
    await flush();
    const entry = [...wire.timers].find(([, timer]) => timer.once);
    if (!entry) continue;
    wire.timers.delete(entry[0]);
    entry[1].run();
  }
  await flush();
  assert.equal(wire.pings.length, 1 + HANDOVER_RETRIES);
  stop();
});

test('the hand-over is the numbered log\'s only: a production on row ids sends no ping', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire);
  wire.follows[0].answer.resolve(() => {});
  await flush();
  wire.follows[0].opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  wire.follows[0].opts.onLevel?.();
  await flush();
  assert.deepEqual(wire.pings, []);
  stop();
});

test('A WATCHER (obs-scene-operations AC-6): a watch-only start on the numbered log follows air, sends no ping and arms no timed cue', async () => {
  for (const watchOnly of [false, true]) {
    const wire = scriptedWire();
    const page = fakePage();
    const session = createPlayoutSession('prod-1');
    const stop = startSessionWire(session, wire.io, { slug: 'ctl-1', showId: 'prod-1', page: () => page, watchOnly });
    await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 4 } });
    wire.follows[0].answer.resolve(() => {});
    await flush();
    wire.follows[0].opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    wire.follows[0].opts.onLevel?.();
    await flush();
    wire.follows[0].opts.onCommand([{ graphic: 'lt', msg: { t: 'play' } }]);
    assert.ok(page.said.includes('hear lt:play'), `${watchOnly}: a broadcast reaches the page`);
    assert.deepEqual(session.air.get().liveCue, { lt: 'c1' }, `${watchOnly}: the seed is in`);
    if (watchOnly) {
      assert.deepEqual(wire.pings, [], 'a watcher writes no hand-over ping');
      assert.equal(wire.arms.length, 0, 'nor arms a timed cue');
      assert.ok(page.said.includes('arms missing') && !page.said.includes('armWire set'));
    } else {
      assert.equal(wire.pings.length, 1, 'a playout page hands over');
      assert.equal(wire.arms.length, 1, 'and arms its timed cues');
    }
    stop();
  }
});

test('a hand-over ping refused for a moment is asked again a second later, at most twice; a lasting refusal is not', async () => {
  for (const [answer, expected] of [
    [{ ok: false, unavailable: false, detail: 'too many commands, slow down', passing: true }, 1 + HANDOVER_RETRIES],
    [{ ok: false, unavailable: false, detail: 'hosted control is switched off for this page', passing: false }, 1],
    [{ ok: false, unavailable: true, detail: 'PGRST202', passing: false }, 1],
  ]) {
    const wire = scriptedWire();
    wire.onPing = () => answer;
    const page = fakePage();
    const { stop } = start(wire, page);
    await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
    wire.follows[0].answer.resolve(() => {});
    await flush();
    wire.follows[0].opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    wire.follows[0].opts.onLevel?.();
    for (let i = 0; i < 12; i += 1) {
      await flush();
      nextOnce(wire)?.run();
    }
    await flush();
    assert.equal(wire.pings.length, expected, answer.detail);
    assert.equal(new Set(wire.pings).size, expected, 'each a fresh id');
    stop();
  }
});

test('a hand-over retry due after the stop asks nothing', async () => {
  const wire = scriptedWire();
  wire.onPing = () => ({ ok: false, unavailable: false, detail: 'lock', passing: true });
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  wire.follows[0].answer.resolve(() => {});
  await flush();
  wire.follows[0].opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  wire.follows[0].opts.onLevel?.();
  await flush();
  const retry = [...wire.timers.values()].find((timer) => timer.once);
  stop();
  retry.run();
  await flush();
  assert.equal(wire.pings.length, 1);
});

test('a hand-over ping whose call threw is sent again a second later, within the same bound', async () => {
  const wire = scriptedWire();
  wire.onPing = () => {
    throw new Error('the client failed to load');
  };
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  wire.follows[0].answer.resolve(() => {});
  await flush();
  wire.follows[0].opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  wire.follows[0].opts.onLevel?.();
  await flush();
  const retry = nextOnce(wire);
  assert.equal(retry?.ms, HANDOVER_RETRY_MS, 'a call that threw is asked again a second later');
  retry.run();
  for (let i = 0; i < 12; i += 1) {
    await flush();
    nextOnce(wire)?.run();
  }
  await flush();
  assert.equal(wire.pings.length, 1 + HANDOVER_RETRIES);
  stop();
});

test('a hand-over ping whose call never answers is sent again once the confirm window runs out', async () => {
  const wire = scriptedWire();
  wire.io.controlPingSeq = (slug, id) => {
    wire.pings.push(id);
    return new Promise(() => {});
  };
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  wire.follows[0].answer.resolve(() => {});
  await flush();
  wire.follows[0].opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  wire.follows[0].opts.onLevel?.();
  await flush();
  const wait = nextOnce(wire);
  assert.equal(wait?.ms, HANDOVER_CONFIRM_MS, 'the wait started at the send');
  wait.run();
  await flush();
  assert.equal(wire.pings.length, 2);
  stop();
});

test('a hand-over ping answered first and back live inside the confirm window is not sent again', async () => {
  const wire = scriptedWire();
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  const follow = wire.follows[0];
  follow.answer.resolve(() => {});
  await flush();
  follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  follow.opts.onLevel?.();
  await flush();
  const confirm = [...wire.timers.values()].find((timer) => timer.once);
  assert.equal(confirm?.ms, HANDOVER_CONFIRM_MS, 'the answer came first: the page is waiting for the row');
  follow.opts.onRow({ id: 901, seq: 51, graphic: '', msg: { t: 'ping', id: wire.pings[0], at: 0 } });
  confirm.run();
  await flush();
  assert.equal(wire.pings.length, 1, 'the row came back live before the window ran out');
  stop();
});

test('THE HAND-OVER WAITS FOR THE JOIN\'S OWN READ (#1797): on a real numbered follow, one ping, confirmed live', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // The log: the page resolved at seq 3, and seq 4 (a value applied while it loaded) lost its frame.
  const log = [1, 2, 3, 4].map((seq) => ({ id: 100 + seq, seq, graphic: 'Party totals', msg: { t: 'update', data: { f8: `277,${seq}00` }, src: 'api' } }));
  const tail = async (after) => ({ epoch: 'e1', rows: log.filter((r) => r.seq > after) });
  const aired = [];
  const output = createSeqFollower({ from: 3, epoch: 'e1', tail, onRows: (rows) => aired.push(...rows.map((r) => r.seq)) });
  const wire = scriptedWire();
  // The page's follow as followSeqLog wires it: the same follower, its join refill, its busy flag.
  let pageFollower = null;
  wire.io.followControlLog = async (opts) => {
    pageFollower = createSeqFollower({
      from: opts.seq.from,
      epoch: opts.seq.epoch,
      // The read reaches the database a moment after it is asked, as an RPC does.
      tail: async (after) => {
        await flush();
        return tail(after);
      },
      onRows: (rows, replayed) => {
        if (replayed && rows.length) opts.onReplay?.(true);
        try {
          rows.forEach((row) => opts.onRow(row));
        } finally {
          if (replayed && rows.length) opts.onReplay?.(false);
        }
      },
      onBusy: opts.onBusy,
      onLevel: opts.onLevel,
    });
    wire.joinPage = () => {
      pageFollower.joined();
      opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
    };
    return () => pageFollower.stop();
  };
  wire.onPing = (id) => {
    const row = { id: 200 + log.length, seq: log.length + 1, graphic: '', msg: { t: 'ping', id, at: 0 } };
    log.push(row);
    // The ping's frame is not lost: it reaches the output and the page.
    output.offer({ epoch: 'e1', rows: [row] });
    pageFollower.offer({ epoch: 'e1', rows: [row] });
    return { ok: true, at: 0 };
  };
  const page = fakePage();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 3 } });
  await flush();
  wire.joinPage();
  for (let i = 0; i < 5; i += 1) await flush();
  t.mock.timers.tick(REORDER_WINDOW_MS);
  for (let i = 0; i < 5; i += 1) await flush();
  assert.equal(wire.pings.length, 1, 'one ping, sent once the join\'s read was done');
  assert.deepEqual(aired, [4, 5], 'the lost value reached the output, once and in order');
  const confirm = [...wire.timers.values()].find((timer) => timer.once);
  assert.equal(confirm?.ms, HANDOVER_CONFIRM_MS);
  confirm.run();
  await flush();
  assert.equal(wire.pings.length, 1, 'its frame came back live, so no second ping');
  stop();
  output.stop();
});

test('the hand-over waits for a join read that reached the end of the log, not one that failed (#1698)', async () => {
  const wire = scriptedWire();
  const page = fakePage({ level: () => page.said.push('level') });
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  wire.follows[0].answer.resolve(() => {});
  await flush();
  const follow = wire.follows[0];
  follow.opts.onStatus({ status: 'SUBSCRIBED', everJoined: true });
  follow.opts.onBusy(true);
  follow.opts.onBusy(false);
  await flush();
  assert.deepEqual(wire.pings, [], 'the join read failed: nothing was read, so no ping yet');
  assert.equal(page.said.includes('level'), false, 'nor does the page hear that it knows what is on air');
  follow.opts.onBusy(true);
  follow.opts.onLevel(askTurn());
  follow.opts.onBusy(false);
  await flush();
  assert.equal(wire.pings.length, 1, 'a read reached the end: the one ping goes');
  assert.equal(page.said.filter((s) => s === 'level').length, 1, 'and the page hears it');
  stop();
});

test('a tab that wakes up: a read asked before it is not the page having read the log, the next one is', async () => {
  let wokeAt = 0;
  const page = fakePage({ level: () => page.said.push('level'), wokeAt: () => wokeAt });
  const wire = scriptedWire();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  wire.follows[0].answer.resolve(() => {});
  await flush();
  const { opts } = wire.follows[0];
  const levels = () => page.said.filter((s) => s === 'level').length;

  // The follow's own reader on a slow line, so the order is the real one: asked, woken, answered.
  const reads = [];
  const reader = createSeqFollower({
    from: 7,
    epoch: 'e1',
    tail: () => new Promise((resolve) => reads.push(() => resolve({ epoch: 'e1', rows: [], head: null }))),
    onRows: () => {},
    onLevel: opts.onLevel,
  });
  void reader.refill();
  wokeAt = askTurn();
  void reader.refill();
  assert.equal(reads.length, 1, 'one read at a time: the one the wake asks for waits');
  reads[0]();
  await flush();
  assert.equal(levels(), 0, 'its answer is from before the sleep');
  assert.equal(reads.length, 2);
  reads[1]();
  await flush();
  assert.equal(levels(), 1, 'the read asked after the wake counts');
  reader.stop();
  stop();
});

test('a connection that comes back: the page does not know what is on air until a read asked since then is in', async () => {
  let wokeAt = 0;
  const page = fakePage({
    behind: (joinedAt) => { wokeAt = joinedAt; page.said.push('behind'); },
    level: () => page.said.push('level'),
    wokeAt: () => wokeAt,
  });
  const wire = scriptedWire();
  const { stop } = start(wire, page);
  await boot(wire, { ...RESOLVED, seq: { epoch: 'e1', from: 7 } });
  wire.follows[0].answer.resolve(() => {});
  await flush();
  const { opts } = wire.follows[0];
  const heard = () => page.said.filter((s) => s === 'level' || s === 'behind');

  let joinedAt = askTurn();
  opts.onStatus({ status: 'SUBSCRIBED', everJoined: true, joinedAt });
  opts.onLevel(askTurn());
  opts.onStatus({ status: 'SUBSCRIBED', everJoined: true, joinedAt });
  assert.deepEqual(heard(), ['behind', 'level'], 'level since the join: the status said again changes nothing');

  const old = askTurn();
  opts.onStatus({ status: 'CHANNEL_ERROR', everJoined: true, joinedAt });
  joinedAt = askTurn();
  opts.onStatus({ status: 'SUBSCRIBED', everJoined: true, joinedAt });
  opts.onLevel(old);
  assert.deepEqual(heard().slice(2), ['behind'], 'a read from before the connection was back tells nothing of what was missed');
  opts.onLevel(askTurn());
  assert.deepEqual(heard().slice(2), ['behind', 'level']);
  stop();
});

test('a rejoin on the id road: a walk for a gap does not say that nothing was missed, the rejoin\'s own walk does', async () => {
  let wokeAt = 0;
  const page = fakePage({ behind: (joinedAt, again) => { wokeAt = joinedAt; page.said.push(`behind ${again}`); }, level: () => page.said.push('level'), wokeAt: () => wokeAt });
  const wire = scriptedWire();
  const { stop } = start(wire, page);
  await boot(wire, RESOLVED);
  wire.follows[0].answer.resolve(() => {});
  await flush();
  const { opts } = wire.follows[0];
  const heard = () => page.said.filter((s) => s === 'level' || s.startsWith('behind'));
  opts.onStatus({ status: 'SUBSCRIBED', everJoined: true, joinedAt: askTurn() });
  opts.onLevel(askTurn());
  opts.onRejoin(true);
  opts.onStatus({ status: 'SUBSCRIBED', everJoined: true, joinedAt: askTurn() });
  opts.onLevel(askTurn());
  assert.deepEqual(heard(), ['behind false', 'level', 'behind true']);
  opts.onRejoin(false);
  opts.onLevel(askTurn());
  assert.deepEqual(heard(), ['behind false', 'level', 'behind true', 'level']);
  stop();
});

test('a graphic that took itself off: its report on the followed log clears the marker (#4163)', async () => {
  const wire = scriptedWire();
  const session = createPlayoutSession('prod-1');
  const page = fakePage({
    selfClearing: () => new Map([['lt', { group: 'main', off: 'off' }]]),
    hear: (items) => {
      session.apply((parts) => ({ ...parts, air: claimAndApply(parts.air, items, session.applied, { clocks: new Map(), pairs: new Map() }, 0).air }));
    },
  });
  const { stop } = start(wire, page, session);
  const seq = { epoch: 'aaaaaaaa-1', from: 50, tail: async () => ({ epoch: 'aaaaaaaa-1', rows: [] }), session: {} };
  await boot(wire, { ...RESOLVED, seq });
  const { onRow } = wire.follows.at(-1).opts;
  const report = (main, p) => ({ id: 1100 + p, seq: p + 1, graphic: 'lt', msg: { t: 'live', state: { groups: { main }, run: { o: 'A', p, h: {}, e: 'aaaaaaaa' } } } });
  onRow({ id: 1101, seq: 51, graphic: 'lt', msg: { t: 'play', oid: 'a' } });
  onRow({ id: 1102, seq: 52, graphic: 'lt', msg: { t: 'cue', cue: 'c2', oid: 'b' } });
  onRow(report('enter', 52));
  assert.deepEqual(session.air.get().liveCue, { lt: 'c2' });
  onRow(report('off', 53));
  assert.deepEqual(session.air.get().liveCue, {});
  stop();
});

test('a card that left with every page closed: the late row of its timed end is not heard as a Take, and a real Take is (#4860)', async () => {
  const wire = scriptedWire();
  const session = createPlayoutSession('prod-1');
  const heard = [];
  const { stop } = start(wire, fakePage({ hear: (items) => heard.push(...items.map((i) => i.msg.arm ?? i.msg.t)) }), session);
  await boot(wire, {
    ...RESOLVED,
    liveCue: { goal: 'c1' },
    live: { goal: { data: {}, seq: 5, state: { shown: false, steps: 0, run: { o: 'A', p: 5, h: {}, e: 'e1' } } } },
    seq: { epoch: 'e1', from: 7 },
  });
  assert.equal(session.air.get().liveCue.goal, undefined, 'its last report says it has left');
  wire.follows[0].answer.resolve(() => {});
  await flush();
  const { onRow } = wire.follows[0].opts;
  onRow({ id: 1001, seq: 8, graphic: 'goal', msg: { t: 'cue', cue: 'c1', arm: 'late', then: 'out' } });
  assert.deepEqual(heard, []);
  assert.equal(session.air.get().liveCue.goal, undefined);
  assert.equal(wire.arms[0].rows.length, 1, 'the countdown hears it');
  onRow({ id: 1002, seq: 9, graphic: 'goal', msg: { t: 'cue', cue: 'c1' } });
  assert.deepEqual(heard, ['cue']);
  stop();
});

test('since when a graphic is on air: the history, one read for an older one, the follow, and nothing after a republish (#4925)', async () => {
  const stamp = (at) => new Date(1_800_000_000_000 + at * 1000).toISOString();
  const cue = (id, graphic, name, extra = {}) => ({ id, graphic, msg: { t: 'cue', cue: name, ...extra }, created_at: stamp(id) });
  const run = async (resolved) => {
    const wire = scriptedWire();
    const reads = [];
    wire.io.newestMarkerRow = (showId, graphic) => {
      wire.calls.push(`marker ${showId} ${graphic}`);
      const d = deferred();
      reads.push(d);
      return d.promise;
    };
    wire.heard = [];
    wire.io.serverClock = { heard: (at) => wire.heard.push((at - 1_800_000_000_000) / 1000) };
    const session = createPlayoutSession('prod-1');
    const { stop } = start(wire, fakePage(), session);
    await flush();
    wire.resolves[0].resolve({ ok: true, value: { ...RESOLVED, liveCue: { lt: 'c1', bug: 'b1', old: 'o1' }, ...resolved } });
    await flush();
    wire.replays[0].resolve([]);
    await flush();
    // The hold came after the Take, and the server may answer in either order.
    wire.tails.at(-1).resolve([cue(930, 'lt', 'c1', { arm: { op: 'hold' } }), cue(900, 'lt', 'c1'), cue(910, 'lt', null), cue(920, 'lt', 'c1')]);
    await flush();
    const since = () => Object.fromEntries(Object.entries(session.air.get().since ?? {}).map(([graphic, s]) => [graphic, s && [s.cue, (s.at - 1_800_000_000_000) / 1000]]));
    return { wire, reads, since, stop, session };
  };
  const { wire, reads, since, stop } = await run({ seq: { epoch: 'e1', from: 50 } });
  assert.deepEqual(since(), { lt: ['c1', 920] });
  assert.deepEqual(wire.calls.filter((c) => c.startsWith('marker')), ['marker prod-1 bug'], 'one read for each it did not find, one after the other');
  const { onRow, onReplay, onEpochReset } = wire.follows[0].opts;
  // The server's clock is told by a row heard live alone.
  onReplay(true);
  onRow({ ...cue(1000, 'lt', 'c1', { arm: { op: 'hold' } }), seq: 50 });
  onReplay(false);
  assert.deepEqual(wire.heard, []);
  onRow({ ...cue(1001, 'bug', null), seq: 51 });
  reads[0].resolve(cue(100, 'bug', 'b1'));
  await flush();
  assert.deepEqual(since(), { lt: ['c1', 920], bug: [null, 1001] }, 'a read answered after a newer Out changes nothing');
  assert.deepEqual(wire.calls.filter((c) => c.startsWith('marker')), ['marker prod-1 bug', 'marker prod-1 old']);
  onRow({ ...cue(1002, 'lt', 'c1'), seq: 52 });
  assert.deepEqual(since().lt, ['c1', 1002]);
  onEpochReset();
  assert.deepEqual(since(), {});
  reads[1].resolve(cue(50, 'old', 'o1'));
  await flush();
  assert.deepEqual(since(), {}, 'nor one asked of the log that is gone');
  onRow({ ...cue(1003, 'lt', 'c1'), seq: 1 });
  assert.deepEqual(since(), { lt: ['c1', 1003] });
  assert.deepEqual(wire.heard, [1001, 1002, 1003]);
  stop();
  assert.deepEqual(since(), {});
  // A read that fails says nothing, and a server that does not number its log is not asked.
  const failed = await run({ seq: { epoch: 'e1', from: 50 } });
  failed.reads[0].resolve(null);
  await flush();
  assert.deepEqual(failed.since(), { lt: ['c1', 920] });
  failed.stop();
  const plain = await run({});
  assert.deepEqual([plain.since(), plain.reads.length], [{}, 0]);
  plain.stop();
});
