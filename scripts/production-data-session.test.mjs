// guards: src/control/productionDataSession.ts, src/control/listValue.ts
//
// The production's live tree on the page (production-page refactor phase 7, spec §2, §5.3 "published
// data: no local dispatch; the key resolves before any dispatch"): the dataKey gate (a key not yet
// read, `undefined`, dispatches nothing; a published key dispatches nothing; only `null` does), the
// two write roads (the owner's key and the operator's slug, each holding the server's answer), the
// other tab's write, and disposal (a late answer changes nothing, nothing more is sent).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayoutSession } from '../src/control/playoutSession.ts';
import { createProductionDataSession } from '../src/control/productionDataSession.ts';
import { resolveBindings } from '../src/model/productionData.ts';

/** A promise the test settles by hand, so an answer can arrive late, or after disposal. */
function held() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Fake browser doors, recording every call. `keys`, `fetches`, `patches` and `slugPatches` are
 *  queues of held answers the test settles. */
function fakeIo({ local = {}, backendConfigured = true, relative = true } = {}) {
  const calls = { saved: [], keyReads: [], fetched: [], patched: [], slugPatched: [], adjusted: [], notes: [] };
  const answers = { keys: [], fetches: [], patches: [], slugPatches: [], adjusts: [] };
  // The clock and the timers the press queue runs on, stepped by hand.
  const clock = { at: 1_000_000, timers: [] };
  let ids = 0;
  const storage = new Set();
  const store = { ...local };
  const next = (queue) => {
    const h = held();
    queue.push(h);
    return h.promise;
  };
  const io = {
    backendConfigured,
    loadLiveData: (id) => store[id] ?? {},
    saveLiveData: (id, data) => {
      store[id] = data;
      calls.saved.push([id, data]);
    },
    productionDataKey: (id) => {
      calls.keyReads.push(id);
      return next(answers.keys);
    },
    fetchProductionData: (key) => {
      calls.fetched.push(key);
      return next(answers.fetches);
    },
    patchProductionData: (key, patch, ownerShowId, addressed) => {
      calls.patched.push(addressed !== undefined ? [key, patch, ownerShowId, addressed] : ownerShowId === undefined ? [key, patch] : [key, patch, ownerShowId]);
      return next(answers.patches);
    },
    patchProductionDataBySlug: (slug, patch) => {
      calls.slugPatched.push([slug, patch]);
      return next(answers.slugPatches);
    },
    onStorage: (listener) => {
      storage.add(listener);
      return () => storage.delete(listener);
    },
    note: (text) => calls.notes.push(text),
    ...(relative ? {
      adjustProductionDataBySlug: (slug, presses, signal) => {
        calls.adjusted.push([slug, presses, signal]);
        return next(answers.adjusts);
      },
    } : {}),
    now: () => clock.at,
    after: (ms, run) => {
      const timer = { due: clock.at + ms, run, live: true };
      clock.timers.push(timer);
      return () => (timer.live = false);
    },
    pressId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
  };
  const otherTab = (id, data) => {
    store[id] = data;
    for (const listener of [...storage]) listener();
  };
  /** Move the clock by `ms`, firing every timer that falls due, in order. */
  const tick = async (ms) => {
    clock.at += ms;
    for (const timer of clock.timers.filter((x) => x.live && x.due <= clock.at).sort((a, b) => a.due - b.due)) {
      timer.live = false;
      timer.run();
    }
    await flush();
  };
  return { io, calls, answers, storage, otherTab, clock, tick };
}

function setup(opts) {
  const fake = fakeIo(opts);
  const session = createPlayoutSession('prod-1');
  const data = createProductionDataSession(session, fake.io);
  const sent = [];
  const send = (batches, label) => {
    sent.push({ batches, label });
    return Promise.resolve(null);
  };
  return { ...fake, session, data, sent, send };
}

const bindings = { Score: { f0: 'home', f1: 'away' } };

/** Dispatch as the page does after a render: what the part's tree resolves to, with that tree. */
function dispatchNow(t, b) {
  const tree = t.session.data.get().liveData;
  t.data.dispatch(resolveBindings(tree, b), tree, t.send);
}

test('unpublished: a seed nobody has changed yet is held and never sent; a change sends that change alone', () => {
  const seed = { home: 3, away: 2 };
  const t = setup({ local: { 'prod-1': seed } });
  t.io.startsFrom = (tree) => tree === seed;
  t.data.published(null);
  const both = { bug: { f1: 'home', f2: 'away' } };
  dispatchNow(t, both);
  assert.equal(t.sent.length, 0, 'what is on an output keeps its picture');
  t.data.setLiveData({ home: 4, away: 2 });
  dispatchNow(t, both);
  assert.deepEqual(t.sent, [{ label: 'Data', batches: [[{ graphic: 'bug', msg: { t: 'update', data: { f1: '4' } } }]] }]);

  const reset = setup({ local: { 'prod-1': seed } });
  reset.io.startsFrom = (tree) => tree === seed;
  reset.data.published(null);
  dispatchNow(reset, both);
  reset.data.setLiveData({ ...seed });
  dispatchNow(reset, both);
  assert.deepEqual(reset.sent.map((s) => s.batches[0][0].msg.data), [{ f1: '3', f2: '2' }], 'Reset to seed sends them all');
});

test('the page\'s own first publish starts from the tree it sent; any other published start is empty', async () => {
  const t = setup({ local: { 'prod-1': { home: 1 } } });
  t.data.published(null);
  t.data.startedWith('slug-a', { home: 1 });
  t.data.published('slug-a');
  const { liveData, dataKey, treeRead } = t.session.data.get();
  assert.deepEqual([liveData, dataKey, treeRead], [{ home: 1 }, undefined, false], 'a Take before the read carries it');
  dispatchNow(t, bindings);
  assert.equal(t.sent.length, 0, 'the server has it, so nothing is dispatched');
  t.answers.keys[0].resolve('key');
  await flush();
  t.answers.fetches[0].resolve({ data: { home: 2 }, bindings: {} });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 2 }, 'the server\'s answer replaces it');
  t.data.published('slug-a');
  assert.deepEqual(t.session.data.get().liveData, {}, 'used once');
  assert.equal(t.calls.patched.length, 0, 'nothing changed during the publish');
  t.data.startedWith('slug-b', { home: 9 });
  t.data.published('slug-c');
  assert.deepEqual(t.session.data.get().liveData, {}, 'never for another address');
});

test('an edit made while the first publish was running is held, shown and sent once the key reads', async () => {
  const t = setup({ local: { 'prod-1': { home: 1, away: 0 } } });
  t.data.published(null);
  const sent = t.session.data.get().liveData;
  t.data.pressBound([{ path: 'home', by: 1 }]);
  void t.data.applySourcePatch({ sheet: { s1: { lines: 'Newer line' } } });
  t.data.startedWith('slug-a', sent);
  t.data.published('slug-a');
  assert.deepEqual(t.session.data.get().liveData, { home: 2, away: 0, sheet: { s1: { lines: 'Newer line' } } });
  t.answers.keys[0].resolve('key');
  await flush();
  assert.deepEqual(t.calls.patched.map((c) => c.slice(0, 2)), [['key', { home: 2 }]], 'only what a person changed since: a source is its reader\'s to send');
});

test('unpublished: a field connected to an untouched seed is sent, and only that field', () => {
  const seed = { home: 3, away: 2 };
  const t = setup({ local: { 'prod-1': seed } });
  t.io.startsFrom = (tree) => tree === seed;
  t.data.published(null);
  dispatchNow(t, { bug: { f1: 'home' } });
  dispatchNow(t, { bug: { f1: 'home', f2: 'away' } });
  assert.deepEqual(t.sent.map((s) => s.batches[0][0].msg.data), [{ f2: '2' }]);
});

test('unpublished: the local tree seeds, its changes dispatch once each, and only the changes', () => {
  const t = setup({ local: { 'prod-1': { home: 1, away: 0 } } });
  t.data.published(null);
  assert.deepEqual(t.session.data.get(), { liveData: { home: 1, away: 0 }, dataKey: null, treeRead: false, unsent: 0 });
  assert.deepEqual(t.calls.keyReads, [], 'an unpublished production reads no key');

  dispatchNow(t, bindings);
  assert.deepEqual(t.sent, [{ label: 'Data', batches: [[{ graphic: 'Score', msg: { t: 'update', data: { f0: '1', f1: '0' } } }]] }]);
  dispatchNow(t, bindings);
  assert.equal(t.sent.length, 1, 'nothing moved, nothing sent');

  t.data.setLiveData({ home: 2, away: 0 });
  assert.deepEqual(t.calls.saved, [['prod-1', { home: 2, away: 0 }]], 'the local road saves');
  dispatchNow(t, bindings);
  assert.deepEqual(t.sent[1].batches, [[{ graphic: 'Score', msg: { t: 'update', data: { f0: '2' } } }]], 'one moving value is one field');
});

test('a render\'s older tree is passed over, so it cannot pair with a newer key', () => {
  const t = setup({ local: { 'prod-1': { home: 1 } } });
  t.data.published('slug-1');
  const published = t.session.data.get().liveData;
  t.data.published(null); // unpublished: the key is null now, and the tree is the local one
  t.data.dispatch(resolveBindings({ home: 7 }, { Score: { f0: 'home' } }), published, t.send);
  assert.deepEqual(t.sent, [], 'the tree the render resolved is not the one the part holds');
  dispatchNow(t, { Score: { f0: 'home' } });
  assert.deepEqual(t.sent[0].batches, [[{ graphic: 'Score', msg: { t: 'update', data: { f0: '1' } } }]]);
});

test('unpublished: a write in another tab moves this tab\'s tree', () => {
  const t = setup({ local: { 'prod-1': { home: 1 } } });
  t.data.published(null);
  t.otherTab('prod-1', { home: 5 });
  assert.deepEqual(t.session.data.get().liveData, { home: 5 });
});

test('dataKey undefined: while the key is being read nothing dispatches, whatever the tree holds', async () => {
  const t = setup({ local: { 'prod-1': { home: 9, away: 9 } } });
  t.data.published('slug-1');
  assert.equal(t.session.data.get().dataKey, undefined);
  assert.deepEqual(t.session.data.get().liveData, {}, 'published, the local tree does not seed');
  assert.equal(t.storage.size, 0, 'published, no other tab is listened to');

  // An edit on the Data workspace while the key is unread moves this tab's tree; it is held, never
  // saved locally (#3186), and it still must not reach the wire.
  t.data.setLiveData({ home: 3, away: 1 });
  assert.deepEqual(t.session.data.get().liveData, { home: 3, away: 1 });
  assert.deepEqual(t.calls.saved, []);
  dispatchNow(t, bindings);
  assert.deepEqual(t.sent, [], 'an unread key is not "unpublished"');

  // The key arrives: published, the server dispatches, so this page still sends nothing.
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.equal(t.session.data.get().dataKey, 'key-1');
  dispatchNow(t, bindings);
  assert.deepEqual(t.sent, []);
  assert.deepEqual(t.calls.fetched, ['key-1'], 'the key brings the server\'s tree');
  t.answers.fetches[0].resolve({ data: { home: 4, away: 2 } });
  await flush();
  assert.deepEqual(t.session.data.get(), { liveData: { home: 4, away: 2 }, dataKey: 'key-1', treeRead: true, unsent: 0 });
  dispatchNow(t, bindings);
  assert.deepEqual(t.sent, []);
});

test('a published production whose key read finds none is dispatched here', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve(null);
  await flush();
  assert.equal(t.session.data.get().dataKey, null);
  assert.deepEqual(t.calls.fetched, []);
  t.data.setLiveData({ home: 1 });
  dispatchNow(t, { Score: { f0: 'home' } });
  assert.equal(t.sent.length, 1);
});

test('an edit made before the key answers reaches the server tree once it does, and never the local copy (#3186)', async () => {
  const t = setup({ local: { 'prod-1': { home: 9 } } });
  t.data.published('slug-1');
  t.data.setLiveData({ home: 3 });
  t.data.setLiveData({ home: 3, away: 1 });
  assert.deepEqual(t.session.data.get().liveData, { home: 3, away: 1 }, 'the edit is on screen at once');
  assert.deepEqual(t.calls.saved, [], 'a published production\'s edit is not saved locally');
  assert.deepEqual(t.calls.patched, [], 'nothing is sent before the key is known');
  dispatchNow(t, bindings);
  assert.deepEqual(t.sent, []);

  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, [['key-1', { home: 3, away: 1 }, 'prod-1']], 'both edits go as one PATCH once the key reads');
  t.answers.fetches[0].resolve({ data: { home: 3, away: 1, clock: '12:00' } });
  t.answers.patches[0].resolve({ home: 3, away: 1, clock: '12:00' });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 3, away: 1, clock: '12:00' });
  assert.deepEqual(t.calls.saved, []);
  assert.deepEqual(t.calls.notes, [], 'a key that answers in time says nothing');
});

test('held edits inside a list go with their leaves by path once the key reads (#885)', async () => {
  const stale = { drivers: [{ gap: '+0.1' }, { gap: '+1.0' }] };
  const t = setup();
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', stale);
  t.data.setLiveData({ drivers: [{ gap: '+0.2' }, { gap: '+1.0' }] });
  t.data.setLiveData({ drivers: [{ gap: '+0.3' }, { gap: '+1.0' }], title: 'B' });
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, [[
    'key-1',
    { drivers: [{ gap: '+0.3' }, { gap: '+1.0' }], title: 'B' },
    'prod-1',
    { patch: { title: 'B' }, writes: [{ path: 'drivers.0.gap', value: '+0.3' }] },
  ]], 'the two edits fold, and only the leaf they moved is addressed');
});

test('a key read that cannot tell is read again, the key stays unknown meanwhile, and the held edit goes once it reads (#3186)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.setLiveData({ home: 2 });
  t.answers.keys[0].reject(new Error('Reconnecting to the account. This retries by itself.'));
  await flush();
  assert.equal(t.session.data.get().dataKey, undefined, 'could not read is unknown, never "no key"');
  assert.deepEqual(t.calls.notes, ['Production data not saved yet: Reconnecting to the account. This retries by itself.']);
  assert.deepEqual(t.calls.keyReads, ['prod-1']);

  // A lease write's tree while the edit is held keeps the edit on screen and the server's paths.
  t.data.holdServerTree('slug-1', { home: 0, clock: '11:00' });
  assert.deepEqual(t.session.data.get().liveData, { home: 2, clock: '11:00' });
  t.data.setLiveData({ home: 2, clock: '11:00', away: 5 });

  await t.tick(1_000);
  assert.deepEqual(t.calls.keyReads, ['prod-1', 'prod-1'], 'read again after a second');
  t.answers.keys[1].reject(new Error('network'));
  await flush();
  await t.tick(1_999);
  assert.equal(t.calls.keyReads.length, 2, 'the wait doubles');
  await t.tick(1);
  assert.equal(t.calls.keyReads.length, 3);
  assert.equal(t.calls.notes.length, 1, 'said once');
  assert.deepEqual(t.calls.patched, []);
  assert.deepEqual(t.calls.saved, []);

  t.answers.keys[2].resolve('key-1');
  await flush();
  assert.equal(t.session.data.get().dataKey, 'key-1');
  assert.deepEqual(t.calls.patched, [['key-1', { home: 2, away: 5 }, 'prod-1']], 'only the operator\'s paths go, never the server\'s clock');
  await t.tick(60_000);
  assert.equal(t.calls.keyReads.length, 3, 'a key that read is not read again');
});

test('a real "no key" keeps the held edit local as today; a mode change drops it and stops the reads (#3186)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.setLiveData({ home: 4 });
  t.answers.keys[0].resolve(null);
  await flush();
  assert.equal(t.session.data.get().dataKey, null);
  assert.deepEqual(t.calls.saved, [['prod-1', { home: 4 }]], 'the edit is saved locally');
  assert.deepEqual(t.calls.patched, []);
  dispatchNow(t, { Score: { f0: 'home' } });
  assert.deepEqual(t.sent[0].batches, [[{ graphic: 'Score', msg: { t: 'update', data: { f0: '4' } } }]]);

  const u = setup();
  u.data.published('slug-1');
  u.data.setLiveData({ home: 1 });
  u.answers.keys[0].reject(new Error('network'));
  await flush();
  u.data.published(null);
  await u.tick(60_000);
  assert.deepEqual(u.calls.keyReads, ['prod-1'], 'an ended mode reads no more');
  assert.deepEqual(u.calls.patched, []);
  assert.deepEqual(u.calls.saved, [], 'a held edit from the ended mode is not saved anywhere');
});

test('held edits that cannot fold keep their order: a branch removed and written again replaces it, sent one after the other (#3186)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', { team: { name: 'A', color: 'red' } });
  t.data.setLiveData({});
  t.data.setLiveData({ team: { name: 'B' } });
  t.data.setLiveData({ team: { name: 'B' }, home: 1 });
  assert.equal(t.session.data.get().treeRead, false, 'a tree holding unsent edits is not the server\'s');
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, [['key-1', { team: null }, 'prod-1']], 'the removal goes first, alone');
  t.answers.patches[0].resolve({ score: 0 });
  await flush();
  assert.deepEqual(t.calls.patched[1], ['key-1', { team: { name: 'B' }, home: 1 }, 'prod-1'], 'then the rest, folded');
  t.answers.patches[1].resolve({ score: 0, team: { name: 'B' }, home: 1 });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { score: 0, team: { name: 'B' }, home: 1 });
});

test('a held edit that fails holds back the ones after it, and they go in order once it lands (#3186 review)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', { team: { name: 'A', color: 'red' } });
  t.data.setLiveData({});
  t.data.setLiveData({ team: { name: 'B' } });
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, [['key-1', { team: null }, 'prod-1']]);
  t.answers.patches[0].reject(Object.assign(new Error('Too many requests'), { status: 429 }));
  await flush();
  assert.deepEqual(t.calls.notes, ['Production data not saved: Too many requests']);
  assert.equal(t.calls.patched.length, 1, 'the edit after a refused one is not sent ahead of it');
  t.answers.fetches[0].resolve({ data: { team: { name: 'A', color: 'red' } } });
  t.answers.fetches[1].resolve({ data: { team: { name: 'A', color: 'red' } } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { team: { name: 'B' } }, 'both edits stay on screen');
  t.data.setLiveData({ team: { name: 'B' }, home: 1 });
  assert.equal(t.calls.patched.length, 1, 'a new edit waits behind them too');

  await t.tick(1_000);
  assert.deepEqual(t.calls.patched[1], ['key-1', { team: null }, 'prod-1'], 'the refused one goes again first');
  t.answers.patches[1].resolve({});
  await flush();
  assert.deepEqual(t.calls.patched[2], ['key-1', { team: { name: 'B' }, home: 1 }, 'prod-1'], 'then the rest, in order');
  t.answers.patches[2].resolve({ team: { name: 'B' }, home: 1 });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { team: { name: 'B' }, home: 1 });
  t.data.setLiveData({ team: { name: 'C' }, home: 1 });
  assert.deepEqual(t.calls.patched[3], ['key-1', { team: { name: 'C' } }, 'prod-1'], 'once they have landed, an edit goes at once');
});

test('a held edit the server refuses is said and dropped, and never holds back the edits after it (#3186 review)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.setLiveData({ home: 'x'.repeat(3) });
  t.data.setLiveData({ home: { deep: 1 } });
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.equal(t.calls.patched.length, 1);
  t.answers.patches[0].reject(Object.assign(new Error('not a field value'), { status: 400 }));
  await flush();
  assert.deepEqual(t.calls.notes, ['Production data not saved: not a field value']);
  assert.deepEqual(t.calls.patched[1], ['key-1', { home: { deep: 1 } }, 'prod-1'], 'the next one goes at once');
  t.answers.patches[1].resolve({ home: { deep: 1 } });
  await flush();
  t.data.setLiveData({ home: { deep: 2 } });
  assert.deepEqual(t.calls.patched[2], ['key-1', { home: { deep: 2 } }, 'prod-1'], 'and later edits are not held');
  await t.tick(60_000);
  assert.equal(t.calls.patched.length, 3, 'nothing is sent again');
});

test('an edit made while the held edits are still going waits behind them (#3186)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', { team: { name: 'A', color: 'red' } });
  t.data.setLiveData({});
  t.data.setLiveData({ team: { name: 'B' } });
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.data.setLiveData({ team: { name: 'C' } });
  assert.deepEqual(t.calls.patched, [['key-1', { team: null }, 'prod-1']], 'nothing passes the held edit still going');
  t.answers.fetches[0].resolve({ data: { team: { name: 'A', color: 'red' } } });
  await flush();
  // A read meanwhile keeps the edits still to go on screen; the one on its way shows with its answer.
  assert.deepEqual(t.session.data.get().liveData, { team: { name: 'C', color: 'red' } });
  assert.equal(t.session.data.get().treeRead, false, 'not the server\'s tree while edits are still to go');
  t.answers.patches[0].resolve({});
  await flush();
  assert.deepEqual(t.calls.patched[1], ['key-1', { team: { name: 'C' } }, 'prod-1'], 'the later edit folds into the one it waited behind');
  t.answers.patches[1].resolve({ team: { name: 'C' } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { team: { name: 'C' } });
  t.data.setLiveData({ team: { name: 'D' } });
  assert.deepEqual(t.calls.patched[2], ['key-1', { team: { name: 'D' } }, 'prod-1'], 'once they have gone, an edit goes at once');
});

const DAY = 24 * 60 * 60_000;

test('held edits younger than a day all go, in order, with no note', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', { team: { name: 'A', color: 'red' } });
  t.data.setLiveData({});
  t.data.setLiveData({ team: { name: 'B' } });
  t.clock.at += DAY - 60_000;
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, [['key-1', { team: null }, 'prod-1']]);
  t.answers.patches[0].resolve({});
  await flush();
  assert.deepEqual(t.calls.patched[1], ['key-1', { team: { name: 'B' } }, 'prod-1']);
  assert.deepEqual(t.calls.notes, []);
});

test('a held edit older than a day is dropped, not sent, and said', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.setLiveData({ home: 2 });
  t.clock.at += DAY + 1;
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, []);
  assert.deepEqual(t.calls.notes, ['1 Data edit not saved: held longer than a day.']);
  assert.deepEqual(t.calls.fetched, ['key-1'], 'the server tree is read, so the screen drops the old value');
  t.answers.fetches[0].resolve({ data: { home: 0 } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 0 });
  assert.equal(t.session.data.get().treeRead, true);
});

test('old and fresh held edits: the old is dropped, the fresh go in order', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', { team: { name: 'A', color: 'red' } });
  t.data.setLiveData({ team: { name: 'A', color: 'red' }, home: 2 });
  t.clock.at += DAY - 30 * 60_000;
  // A later edit does not fold into one held long before it, so it does not expire with it.
  t.data.setLiveData({ home: 2 });
  t.data.setLiveData({ home: 2, team: { name: 'B' } });
  t.clock.at += 30 * 60_000 + 1;
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, [['key-1', { team: null }, 'prod-1']]);
  t.answers.patches[0].resolve({});
  await flush();
  assert.deepEqual(t.calls.patched[1], ['key-1', { team: { name: 'B' } }, 'prod-1']);
  assert.equal(t.calls.patched.length, 2);
  assert.deepEqual(t.calls.notes, ['1 Data edit not saved: held longer than a day.']);
});

test('dropped held edits are said in one note, and a fresh edit made on top of a dropped one goes with it', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', { team: { name: 'A', color: 'red' } });
  t.data.setLiveData({});
  t.clock.at += 2 * 60_000;
  t.data.setLiveData({ home: 1 });
  t.clock.at += DAY - 30 * 60_000;
  // Alone, this would merge into the server's team and keep the color the operator removed.
  t.data.setLiveData({ home: 1, team: { name: 'B' } });
  t.clock.at += 2 * 60_000;
  t.data.setLiveData({ home: 1, team: { name: 'B' }, away: 3 });
  t.clock.at += 30 * 60_000;
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, [['key-1', { away: 3 }, 'prod-1']]);
  assert.deepEqual(t.calls.notes, ['3 Data edits not saved: 2 held longer than a day, 1 made on top of them.']);
  // A retry of the fresh edit does not check ages again: an unanswered edit may have landed.
  t.answers.patches[0].reject(Object.assign(new Error('timeout'), { status: 503 }));
  await flush();
  t.clock.at += DAY;
  await t.tick(1);
  assert.deepEqual(t.calls.patched[1], ['key-1', { away: 3 }, 'prod-1']);
  assert.equal(t.calls.notes.filter((n) => n.includes('longer than a day')).length, 1, 'said once');
});

test('held edits made far apart still go as one write when they fold', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.setLiveData({ home: 1 });
  t.clock.at += 10 * 60_000;
  t.data.setLiveData({ home: 1, away: 2 });
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, [['key-1', { home: 1, away: 2 }, 'prod-1']]);
});

test('an edit that waited a day behind one the server did not answer is dropped on the retry; the one sent is not', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.setLiveData({ home: 1 });
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.data.setLiveData({ home: 1, away: 2 });
  t.answers.patches[0].reject(Object.assign(new Error('timeout'), { status: 503 }));
  await flush();
  assert.equal(t.calls.fetched.length, 2, 'the key read and the failure each read the tree');
  t.clock.at += DAY;
  await t.tick(1);
  assert.deepEqual(t.calls.patched[1], ['key-1', { home: 1 }, 'prod-1'], 'the edit already sent goes again');
  assert.deepEqual(t.calls.notes.slice(-1), ['1 Data edit not saved: held longer than a day.']);
  assert.equal(t.calls.fetched.length, 3, 'the tree is read again, so the dropped value leaves the screen');
  t.answers.patches[1].resolve({ home: 1 });
  await flush();
  assert.equal(t.calls.patched.length, 2, 'the old edit behind it is not sent');
});

test('an edit that waited a day behind one still on its way is dropped before it goes', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.setLiveData({ home: 1 });
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.data.setLiveData({ home: 1, away: 2 });
  t.clock.at += DAY + 1;
  t.answers.patches[0].resolve({ home: 1 });
  await flush();
  assert.deepEqual(t.calls.patched, [['key-1', { home: 1 }, 'prod-1']], 'the old edit is not sent');
  assert.deepEqual(t.calls.notes, ['1 Data edit not saved: held longer than a day.']);
  assert.equal(t.calls.fetched.length, 2, 'the tree is read again, so the dropped value leaves the screen');
  t.data.setLiveData({ home: 1, away: 3 });
  assert.deepEqual(t.calls.patched[1], ['key-1', { away: 3 }, 'prod-1'], 'the drain has ended: an edit goes at once');
});

test('a real "no key" puts the held edits onto the stored local tree, on screen and saved alike (#3186)', async () => {
  const t = setup({ local: { 'prod-1': { home: 9, away: 2 } } });
  t.data.published('slug-1');
  t.data.setLiveData({ home: 4 });
  t.answers.keys[0].resolve(null);
  await flush();
  assert.deepEqual(t.calls.saved, [['prod-1', { home: 4, away: 2 }]]);
  assert.deepEqual(t.session.data.get().liveData, { home: 4, away: 2 });
});

test('a published production whose key reads as none starts from the stored local tree, so an edit changes only what it names (#3238)', async () => {
  const t = setup({ local: { 'prod-1': { home: 9, away: 2 } } });
  t.data.published('slug-1');
  t.answers.keys[0].resolve(null);
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 9, away: 2 }, 'the screen shows the stored tree');
  assert.deepEqual(t.calls.saved, [], 'reading the key saves nothing');
  dispatchNow(t, bindings);
  assert.equal(t.sent.length, 1, 'the stored tree goes to air once, as an unpublished open does');
  t.data.setLiveData({ ...t.session.data.get().liveData, home: 4 });
  assert.deepEqual(t.calls.saved, [['prod-1', { home: 4, away: 2 }]]);
  assert.deepEqual(t.session.data.get().liveData, { home: 4, away: 2 });
});

test('a server tree already held when the key reads as none stays on screen, and nothing is saved (#3238)', async () => {
  const t = setup({ local: { 'prod-1': { home: 9, away: 2 } } });
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', { home: 7 });
  t.answers.keys[0].resolve(null);
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 7 });
  assert.deepEqual(t.calls.saved, []);
});

/** Two tabs of one production: one browser's storage, and a save in one heard by the other only. */
function twoTabs(local) {
  const a = setup({ local });
  const b = setup({ local });
  for (const [from, to] of [[a, b], [b, a]]) {
    const save = from.io.saveLiveData;
    from.io.saveLiveData = (id, data) => {
      save(id, data);
      to.otherTab(id, data);
    };
  }
  return [a, b];
}

test('a published production whose key reads as none follows the other tab\'s writes, so neither tab\'s value is lost (#3243)', async () => {
  const [a, b] = twoTabs({ 'prod-1': { home: 1, away: 1 } });
  for (const t of [a, b]) {
    t.data.published('slug-1');
    t.answers.keys[0].resolve(null);
  }
  await flush();
  a.data.setLiveData({ ...a.session.data.get().liveData, home: 4 });
  b.data.setLiveData({ ...b.session.data.get().liveData, away: 3 });
  for (const t of [a, b]) {
    assert.deepEqual(t.io.loadLiveData('prod-1'), { home: 4, away: 3 }, 'the stored tree holds both');
    assert.deepEqual(t.session.data.get().liveData, { home: 4, away: 3 }, 'each screen shows both');
  }
});

test('a server tree on screen when the key reads as none is not replaced by a later local write (#3243)', async () => {
  const t = setup({ local: { 'prod-1': { home: 1 } } });
  t.data.published('slug-1');
  t.data.holdServerTree('slug-1', { home: 7 });
  t.answers.keys[0].resolve(null);
  await flush();
  t.otherTab('prod-2', { home: 5 });
  assert.deepEqual(t.session.data.get(), { liveData: { home: 7 }, dataKey: null, treeRead: true, unsent: 0 });
});

test('a server answer that left before the key read said none does not replace the local tree (#3243)', async () => {
  const t = setup({ local: { 'prod-1': { home: 9, away: 2 } } });
  t.data.published('slug-1');
  const sourced = t.data.applySourcePatch({ home: 7 });
  t.answers.keys[0].resolve(null);
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 9, away: 2 });
  t.answers.slugPatches[0].resolve({ home: 7 });
  await sourced;
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 9, away: 2 }, 'the screen keeps the local tree');
  assert.deepEqual(t.calls.saved, [], 'and the stored tree is untouched');
  t.data.setLiveData({ ...t.session.data.get().liveData, away: 3 });
  assert.deepEqual(t.calls.saved, [['prod-1', { home: 9, away: 3 }]]);
});

test('the key read waits at most 30 s between tries, and disposal stops it (#3186)', async () => {
  const t = setup();
  t.data.published('slug-1');
  for (let i = 0; i < 7; i += 1) {
    t.answers.keys[i].reject(new Error('network'));
    await flush();
    await t.tick(30_000);
  }
  assert.equal(t.calls.keyReads.length, 8, '1, 2, 4, 8, 16 then 30 s: each falls inside a 30 s step');
  t.answers.keys[7].reject(new Error('network'));
  await flush();
  t.session.dispose();
  await t.tick(60_000);
  assert.equal(t.calls.keyReads.length, 8);
});

test('a mode change before the key reads drops the held edit and says so (#3186)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.data.setLiveData({ home: 1 });
  t.data.published('slug-2');
  assert.deepEqual(t.calls.notes, ['Production data not saved: the production changed before its data key was read.']);
  t.answers.keys[1].resolve('key-2');
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.deepEqual(t.calls.patched, []);
});

test('no backend: a published production reads no key and is local', () => {
  const t = setup({ backendConfigured: false });
  t.data.published('slug-1');
  assert.equal(t.session.data.get().dataKey, null);
  assert.deepEqual(t.calls.keyReads, []);
});

test('no backend: a published production starts from the stored local tree (#3238)', () => {
  const t = setup({ backendConfigured: false, local: { 'prod-1': { home: 9, away: 2 } } });
  t.data.published('slug-1');
  assert.deepEqual(t.session.data.get().liveData, { home: 9, away: 2 });
  t.data.setLiveData({ ...t.session.data.get().liveData, home: 4 });
  assert.deepEqual(t.calls.saved, [['prod-1', { home: 4, away: 2 }]]);
});

test('the key road: an owner edit is a PATCH naming its removals, and the answer is held', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.answers.fetches[0].resolve({ data: { home: 1, away: 0 } });
  await flush();

  t.data.setLiveData({ home: 2 });
  assert.deepEqual(t.session.data.get().liveData, { home: 2 }, 'optimistic');
  // The owner's own edit names its production, so it goes through the owner's door and airs while
  // Another system is paused (data-sources C5, migration 0100).
  assert.deepEqual(t.calls.patched, [['key-1', { home: 2, away: null }, 'prod-1']]);
  assert.deepEqual(t.calls.saved, [], 'published, nothing goes to localStorage');
  // A feed tick landed in the same moment: the server's merge is what stands.
  t.answers.patches[0].resolve({ home: 2, clock: '10:00' });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 2, clock: '10:00' });

  t.data.setLiveData({ home: 2, clock: '10:00' });
  assert.equal(t.calls.patched.length, 1, 'no change, no PATCH');
});

test('the key road: an edit inside a list also says its leaves by path, so a stale list cannot overwrite a feed (#885)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  const read = { drivers: [{ name: 'Ada', gap: '+0.1' }, { name: 'Cy', gap: '+1.0' }], title: 'A' };
  t.answers.fetches[0].resolve({ data: read });
  await flush();

  const next = { drivers: [{ name: 'Ada', gap: '+0.2' }, { name: 'Cy', gap: '+1.0' }], title: 'B' };
  t.data.setLiveData(next);
  // The whole patch rides along for a database without the addressed door (0149).
  assert.deepEqual(t.calls.patched, [[
    'key-1',
    { drivers: next.drivers, title: 'B' },
    'prod-1',
    { patch: { title: 'B' }, writes: [{ path: 'drivers.0.gap', value: '+0.2' }] },
  ]]);
  // The server's answer, holding the feed's newer figure, is what stands.
  const server = { drivers: [{ name: 'Ada', gap: '+0.2' }, { name: 'Cy', gap: '+1.5' }], title: 'B' };
  t.answers.patches[0].resolve(server);
  await flush();
  assert.deepEqual(t.session.data.get().liveData, server);
});

test('the key road: a refused PATCH says so and re-reads the server', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.answers.fetches[0].resolve({ data: { home: 1 } });
  await flush();
  t.data.setLiveData({ home: 5 });
  t.answers.patches[0].reject(new Error('over budget'));
  await flush();
  assert.deepEqual(t.calls.notes, ['Production data not saved: over budget']);
  assert.deepEqual(t.calls.fetched, ['key-1', 'key-1']);
  t.answers.fetches[1].resolve({ data: { home: 1 } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 1 });
});

test('the old list road (a database without the list door): a list press is one absolute write by slug, optimistic, and the answer is held', async () => {
  const t = await publishedWith({ board: ['A1'] }, { relative: false });
  const first = t.data.pressBound([{ path: 'board', add: 'B2' }]);
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { board: ['A1', 'B2'] }, 'the next press counts from this');
  assert.deepEqual(t.calls.slugPatched, [['slug-1', { board: ['A1', 'B2'] }]]);
  assert.deepEqual(t.calls.saved, [], 'a published tree never lands in localStorage');
  t.answers.slugPatches[0].resolve({ board: ['A1', 'B2'], away: 7 });
  assert.equal(await first, true);
  assert.deepEqual(t.session.data.get().liveData, { board: ['A1', 'B2'], away: 7 });

  assert.equal(await t.data.pressBound([{ path: 'board', add: 'A1' }]), true);
  assert.equal(t.calls.slugPatched.length, 1, 'no change is no call');
});

test('the old list road: a refused write says so and re-reads; unpublished, a list press saves locally', async () => {
  const t = await publishedWith({ board: ['A1'] }, { relative: false });
  const press = t.data.pressBound([{ path: 'board', add: 'B2' }]);
  await flush();
  t.answers.slugPatches[0].reject(new Error('no backend'));
  assert.equal(await press, false);
  assert.deepEqual(t.calls.notes, ['The shared value did not move: no backend']);
  assert.equal(t.calls.fetched.length, 2);

  const local = setup({ local: { 'prod-1': { board: ['A1'] } } });
  local.data.published(null);
  assert.equal(await local.data.pressBound([{ path: 'board', add: 'B2' }]), true);
  assert.deepEqual(local.calls.saved, [['prod-1', { board: ['A1', 'B2'] }]]);
  assert.deepEqual(local.calls.slugPatched, []);
});

test('a mode change re-seeds the tree and the baseline, and an answer from the old mode is ignored', async () => {
  const t = setup({ local: { 'prod-1': { home: 1 } } });
  const stopLocal = t.data.published(null);
  dispatchNow(t, { Score: { f0: 'home' } });
  assert.equal(t.sent.length, 1);
  stopLocal();
  assert.equal(t.storage.size, 0, 'the other-tab listener goes with its mode');

  const stopPublished = t.data.published('slug-1');
  assert.deepEqual(t.session.data.get(), { liveData: {}, dataKey: undefined, treeRead: false, unsent: 0 }, 'first publish: not yet known');
  stopPublished();
  t.data.published(null);
  t.answers.keys[0].resolve('key-1');
  await flush();
  assert.equal(t.session.data.get().dataKey, null, 'the published mode\'s late key does not land');
  assert.deepEqual(t.calls.fetched, []);
  dispatchNow(t, { Score: { f0: 'home' } });
  assert.equal(t.sent.length, 2, 'the new mode reconciles every bound field from scratch');
});

test('dispose: late answers change nothing, nothing more is sent, and the listener goes', async () => {
  const t = setup({ local: { 'prod-1': { home: 1 } } });
  t.data.published(null);
  assert.equal(t.storage.size, 1);
  t.session.dispose();
  assert.equal(t.storage.size, 0, 'disposal stops the mode');
  t.otherTab('prod-1', { home: 9 });
  assert.deepEqual(t.session.data.get().liveData, { home: 1 });
  dispatchNow(t, { Score: { f0: 'home' } });
  assert.deepEqual(t.sent, [], 'a disposed session sends nothing');
  assert.equal(typeof t.data.published('slug-1'), 'function');
  assert.deepEqual(t.calls.keyReads, [], 'a disposed session enters no mode');

  const p = await publishedWith({ home: 1 }, { relative: false });
  p.data.setLiveData({ home: 2 });
  const press = p.data.pressBound([{ path: 'board', add: 'B2' }]);
  await flush();
  p.session.dispose();
  p.answers.patches[0].resolve({ home: 20 });
  p.answers.slugPatches[0].reject(new Error('late'));
  await press;
  await flush();
  assert.deepEqual(p.session.data.get().liveData, { home: 2, board: ['B2'] }, 'the answers that came back after disposal are ignored');
  assert.deepEqual(p.calls.notes, [], 'and say nothing');
  assert.equal(p.calls.fetched.length, 1, 'nor re-read');
});

// ── The Sheet reader's writer (data-sources C1b): applySourcePatch ─────────────────────────────

test('the source writer, unpublished: merges onto the newest tree, saves it, and the dispatch sends one update', async () => {
  const t = setup({ local: { 'prod-1': { home: 4, sheet: { s1: { lines: 'old' } } } } });
  t.data.published(null);
  const b = { Ticker: { f0: 'sheet.s1.lines' }, Score: { f1: 'home' } };
  dispatchNow(t, b);
  t.sent.length = 0;
  const landed = await t.data.applySourcePatch({ sheet: { s1: { lines: 'one\ntwo' } } });
  assert.equal(landed, true);
  // A merge, never a replacement: the operator's own value is untouched.
  assert.deepEqual(t.session.data.get().liveData, { home: 4, sheet: { s1: { lines: 'one\ntwo' } } });
  assert.deepEqual(t.calls.saved.at(-1), ['prod-1', { home: 4, sheet: { s1: { lines: 'one\ntwo' } } }]);
  dispatchNow(t, b);
  assert.deepEqual(t.sent.map((s) => s.batches), [[[{ graphic: 'Ticker', msg: { t: 'update', data: { f0: 'one\ntwo' } } }]]]);
  // An empty list read writes "", which is a value: it goes on the wire and clears the field.
  await t.data.applySourcePatch({ sheet: { s1: { lines: '' } } });
  dispatchNow(t, b);
  assert.deepEqual(t.sent.at(-1).batches, [[{ graphic: 'Ticker', msg: { t: 'update', data: { f0: '' } } }]]);
});

test('the source writer, published: goes through the operator door by slug and holds the answer; a refusal is reported as not landed', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.answers.fetches[0].resolve({ data: { home: 1 } });
  await flush();
  const write = t.data.applySourcePatch({ sheet: { s1: { lines: 'a' } } });
  assert.deepEqual(t.calls.slugPatched, [['slug-1', { sheet: { s1: { lines: 'a' } } }]]);
  assert.deepEqual(t.calls.patched, [], 'never the owner key road: a reader is the operator');
  t.answers.slugPatches[0].resolve({ home: 1, sheet: { s1: { lines: 'a' } }, feed: 9 });
  assert.equal(await write, true);
  assert.deepEqual(t.session.data.get().liveData, { home: 1, sheet: { s1: { lines: 'a' } }, feed: 9 });

  const refused = t.data.applySourcePatch({ sheet: { s1: { lines: 'b' } } });
  t.answers.slugPatches[1].reject(new Error('unknown control slug'));
  assert.equal(await refused, false, 'the reader keeps its snapshot and tries again');
  assert.match(t.calls.notes.at(-1), /Sheet’s change was not written: unknown control slug/);
});

test('the source writer: an answer from an earlier mode is not landed, and an empty patch writes nothing', async () => {
  const t = setup();
  t.data.published('slug-1');
  const write = t.data.applySourcePatch({ sheet: { s1: { lines: 'a' } } });
  t.data.published(null); // unpublished meanwhile
  t.answers.slugPatches[0].resolve({ sheet: { s1: { lines: 'a' } } });
  assert.equal(await write, false);
  assert.deepEqual(t.session.data.get().liveData, {}, 'the old mode’s answer is not held');
  assert.equal(await t.data.applySourcePatch({}), true);
  assert.equal(t.calls.slugPatched.length, 1);
});

test('the source writer, published: a path the row does not bind yet is left out and reported, and the connections that work still land', async () => {
  const t = setup();
  t.data.published('slug-1');
  const write = t.data.applySourcePatch({ sheet: { s1: { values: { f0: 'A', f9: 'new' } } } });
  t.answers.slugPatches[0].reject(new Error('not a bound path: sheet.s1.values.f9'));
  await flush();
  assert.deepEqual(t.calls.slugPatched[1], ['slug-1', { sheet: { s1: { values: { f0: 'A' } } } }], 'the rest is sent again without it');
  t.answers.slugPatches[1].resolve({ sheet: { s1: { values: { f0: 'A' } } } });
  assert.deepEqual(await write, ['sheet.s1.values.f9']);
  assert.equal(t.calls.notes.length, 1);
  // The next write leaves it out at once, and a patch of only that path sends nothing.
  const next = t.data.applySourcePatch({ sheet: { s1: { values: { f0: 'B', f9: 'newer' } } } });
  assert.deepEqual(t.calls.slugPatched[2], ['slug-1', { sheet: { s1: { values: { f0: 'B' } } } }]);
  t.answers.slugPatches[2].resolve({ sheet: { s1: { values: { f0: 'B' } } } });
  assert.deepEqual(await next, ['sheet.s1.values.f9']);
  assert.deepEqual(await t.data.applySourcePatch({ sheet: { s1: { values: { f9: 'x' } } } }), ['sheet.s1.values.f9']);
  assert.equal(t.calls.slugPatched.length, 3);
  assert.equal(t.calls.notes.length, 1, 'said once');
});

test('the source writer: a refused path with spaces is left out whole, and is tried again after a minute (a republish keeps the slug)', async () => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const t = setup();
    t.data.published('slug-1');
    const write = t.data.applySourcePatch({ sheet: { s1: { values: { 'Home score': '3', Away: '1' } } } });
    t.answers.slugPatches[0].reject(new Error('not a bound path: sheet.s1.values.Home score'));
    await flush();
    assert.deepEqual(t.calls.slugPatched[1], ['slug-1', { sheet: { s1: { values: { Away: '1' } } } }]);
    t.answers.slugPatches[1].resolve({});
    assert.deepEqual(await write, ['sheet.s1.values.Home score']);
    // A minute on, the production was published again: the path is tried, and now it lands.
    now += 61_000;
    const later = t.data.applySourcePatch({ sheet: { s1: { values: { 'Home score': '4' } } } });
    assert.deepEqual(t.calls.slugPatched[2], ['slug-1', { sheet: { s1: { values: { 'Home score': '4' } } } }]);
    t.answers.slugPatches[2].resolve({ sheet: { s1: { values: { 'Home score': '4' } } } });
    assert.equal(await later, true);
    assert.equal(t.calls.notes.length, 1);
  } finally {
    Date.now = realNow;
  }
});

test('the source writer, published: a value the row refuses never enters the local tree, even when every path is refused', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.answers.fetches[0].resolve({ data: { match: 1 } });
  await flush();
  const write = t.data.applySourcePatch({ sheet: { s1: { values: { Score: '9' } } } });
  assert.deepEqual(t.session.data.get().liveData, { match: 1 }, 'nothing optimistic while the row decides');
  t.answers.slugPatches[0].reject(new Error('not a bound path: sheet.s1.values.Score'));
  assert.deepEqual(await write, ['sheet.s1.values.Score']);
  assert.deepEqual(t.session.data.get().liveData, { match: 1 }, 'PREVIEW and Take cannot see the refused value');
  assert.equal(t.calls.slugPatched.length, 1, 'nothing left to send');
});

test('a published lease write: the page holds only the server tree its own slug answered', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.answers.fetches[0].resolve({ data: { home: 1 } });
  await flush();
  t.data.holdServerTree('slug-1', { home: 1, sheet: { s1: { lines: 'a' } } });
  assert.deepEqual(t.session.data.get().liveData, { home: 1, sheet: { s1: { lines: 'a' } } });
  // An answer for another slug, or after the production left the slug, is not held.
  t.data.holdServerTree('slug-2', { other: 1 });
  t.data.published(null);
  t.data.holdServerTree('slug-1', { late: 1 });
  assert.equal(t.session.data.get().liveData.other, undefined);
  assert.equal(t.session.data.get().liveData.late, undefined);
});

test('published: a read that started earlier and answers later never puts the older tree back (E7.1)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  void t.data.refresh();
  assert.equal(t.answers.fetches.length, 2, 'the key\'s own read, then the refresh');
  t.answers.fetches[1].resolve({ data: { revision: 2 } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { revision: 2 });
  t.answers.fetches[0].resolve({ data: { revision: 1 } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { revision: 2 }, 'the slow read is older than the tree held');
  void t.data.refresh();
  t.answers.fetches[2].resolve({ data: { revision: 3 } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { revision: 3 }, 'a later read still lands');
});

/** Published with a key and a first tree held, the way a press or an owner edit finds the page. */
async function publishedWith(tree, opts) {
  const t = setup(opts);
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.answers.fetches[0].resolve({ data: tree });
  await flush();
  return t;
}

test('published: a press answer older than a read already held is passed over, and a later press still lands (#1572)', async () => {
  const t = await publishedWith({ board: ['A'] }, { relative: false });
  const press = t.data.pressBound([{ path: 'board', add: 'B' }]);
  await flush();
  void t.data.refresh(); // a feed row arrived after the press left
  t.answers.fetches[1].resolve({ data: { board: ['A', 'B'], away: 3 } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { board: ['A', 'B'], away: 3 });
  t.answers.slugPatches[0].resolve({ board: ['A', 'B'], away: 0 });
  assert.equal(await press, true, 'the press itself landed');
  assert.deepEqual(t.session.data.get().liveData, { board: ['A', 'B'], away: 3 }, 'the press answer is older than the read held');
  assert.equal(t.calls.fetched.length, 3, 'a write answer passed over is followed by a fresh read');
  t.answers.fetches[2].resolve({ data: { board: ['A', 'B'], away: 3 } });
  await flush();
  const next = t.data.pressBound([{ path: 'board', add: 'C' }]);
  await flush();
  t.answers.slugPatches[1].resolve({ board: ['A', 'B', 'C'], away: 3 });
  assert.equal(await next, true);
  assert.deepEqual(t.session.data.get().liveData, { board: ['A', 'B', 'C'], away: 3 });
});

test('published: an owner edit answer older than a read already held is passed over (#1572)', async () => {
  const t = await publishedWith({ home: 1 });
  t.data.setLiveData({ home: 5 });
  void t.data.refresh();
  t.answers.fetches[1].resolve({ data: { home: 5, clock: '10:01' } });
  await flush();
  t.answers.patches[0].resolve({ home: 5, clock: '10:00' });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 5, clock: '10:01' });
});

test('published: a write answer passed over reads again, since an unbound edit appends no row to start one (#1572)', async () => {
  const t = await publishedWith({ note: 'a' });
  void t.data.refresh(); // left before the edit landed: it answers the old value
  t.data.setLiveData({ note: 'b' });
  void t.data.refresh();
  t.answers.fetches[2].resolve({ data: { note: 'a' } });
  await flush();
  t.answers.patches[0].resolve({ note: 'b' });
  await flush();
  assert.equal(t.calls.fetched.length, 4, 'the passed-over answer asks again');
  t.answers.fetches[3].resolve({ data: { note: 'b' } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { note: 'b' });
  assert.equal(t.calls.fetched.length, 4, 'a read answer passed over asks nothing more');
});

test('published: an edit that changes nothing sends nothing and never passes over the first read (#1572)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.data.setLiveData({}); // Clear before the first read answered
  assert.equal(t.calls.patched.length, 0);
  t.answers.fetches[0].resolve({ data: { home: 1 } });
  await flush();
  assert.deepEqual(t.session.data.get(), { liveData: { home: 1 }, dataKey: 'key-1', treeRead: true, unsent: 0 });
});

test('published: a list press on the old road waits for a read already out and counts from it, so the read cannot undo it on screen (#1572)', async () => {
  const t = await publishedWith({ board: ['A'] }, { relative: false });
  void t.data.refresh();
  const press = t.data.pressBound([{ path: 'board', add: 'B' }]);
  await flush();
  assert.equal(t.calls.slugPatched.length, 0, 'never counted from a tree a read is about to replace');
  t.answers.fetches[1].resolve({ data: { board: ['A', 'X'] } });
  await flush();
  await t.tick(500);
  assert.deepEqual(t.calls.slugPatched.at(-1)[1], { board: ['A', 'X', 'B'] }, 'counted from the read');
  assert.deepEqual(t.session.data.get().liveData, { board: ['A', 'X', 'B'] });
  t.answers.slugPatches[0].resolve({ board: ['A', 'X', 'B'] });
  assert.equal(await press, true);
  assert.deepEqual(t.session.data.get().liveData, { board: ['A', 'X', 'B'] });
});

test('published: a read that left before a lease write\'s tree arrived cannot put the older tree back (#1572)', async () => {
  const t = await publishedWith({ home: 1, sheet: 'a' });
  void t.data.refresh();
  t.data.holdServerTree('slug-1', { home: 1, sheet: 'b' });
  t.answers.fetches[1].resolve({ data: { home: 1, sheet: 'a' } });
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 1, sheet: 'b' });
});

test('published: a lease write\'s tree before the first read answers is the server\'s tree, so presses are not refused (#1572)', async () => {
  const t = setup();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  t.data.holdServerTree('slug-1', { home: 1, sheet: 'b' });
  t.answers.fetches[0].resolve({ data: { home: 1, sheet: 'a' } });
  await flush();
  assert.deepEqual(t.session.data.get(), { liveData: { home: 1, sheet: 'b' }, dataKey: 'key-1', treeRead: true, unsent: 0 });
});

test('published, a poll reads the tree on its cadence until stopped; unpublished it reads nothing (E7.1)', async () => {
  const t = setup();
  const timers = [];
  t.io.every = (ms, run) => {
    const timer = { ms, run, live: true };
    timers.push(timer);
    return () => (timer.live = false);
  };
  const stopLocal = t.data.poll(5000);
  t.data.published(null);
  timers[0].run();
  assert.equal(t.calls.fetched.length, 0, 'an unpublished production has no tree to read');
  stopLocal();
  t.data.published('slug-1');
  t.answers.keys[0].resolve('key-1');
  await flush();
  const before = t.calls.fetched.length;
  const stop = t.data.poll(5000);
  assert.equal(timers[1].ms, 5000);
  timers[1].run();
  assert.equal(t.calls.fetched.length, before + 1);
  stop();
  assert.equal(timers[1].live, false);
  let wanted = false;
  t.data.poll(5000, () => wanted);
  timers[2].run();
  assert.equal(t.calls.fetched.length, before + 1, 'nothing to follow: no read');
  wanted = true;
  timers[2].run();
  assert.equal(t.calls.fetched.length, before + 2);
});

// ── A BOUND PRESS IS A RELATIVE OPERATION, LANDED ONCE (#2617; evidence/fix-2617.md) ──────────────

/** What the server took from one call: `path+by` or `path=text`, each with its id. */
const wire = (call) =>
  call[1].map((q) => `${q.id.slice(-2)}:${q.path}${'add' in q ? ` add ${q.add}` : 'remove' in q ? ` remove ${q.remove}` : 'by' in q ? `+${q.by}` : `=${q.text}`}`);
const idsOf = (call) => call[1].map((q) => q.id);
const retryError = () => Object.assign(new Error('canceling statement due to statement timeout'), { press: 'retry' });

test('stacked presses survive a failed call: nothing resets the tree or drops a press, and the resend carries each press once, by its id (R3, R4, R5)', async () => {
  const t = await publishedWith({ home: 4 });
  const fetchesBefore = t.answers.fetches.length;
  const first = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  // One call out at a time: the first press goes alone, the next two wait in order.
  const second = t.data.pressBound([{ path: 'home', by: 1 }]);
  const third = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  assert.equal(t.calls.adjusted.length, 1);
  assert.deepEqual(wire(t.calls.adjusted[0]), ['01:home+1']);
  assert.equal(t.session.data.get().unsent, 3);
  assert.deepEqual(t.session.data.get().liveData, { home: 4 }, 'a queued press is never in the tree (R5)');
  // The database is slow: the call fails with nothing recorded.
  t.answers.adjusts[0].reject(retryError());
  await flush();
  assert.deepEqual(t.session.data.get().liveData, { home: 4 }, 'a failure never resets the tree');
  assert.equal(t.session.data.get().unsent, 3, 'and never drops a press');
  assert.equal(t.answers.fetches.length, fetchesBefore, 'nor reads the tree over the queue');
  assert.equal(t.calls.adjusted.length, 1, 'the resend waits for its backoff');
  await t.tick(500);
  // The resend carries all three, the first with the SAME id: a call that did commit counts once.
  assert.deepEqual(wire(t.calls.adjusted[1]), ['01:home+1', '02:home+1', '03:home+1']);
  t.answers.adjusts[1].resolve({ data: { home: 7 }, landed: idsOf(t.calls.adjusted[1]), refused: [] });
  assert.deepEqual(await Promise.all([first, second, third]), [true, true, true]);
  assert.equal(t.session.data.get().unsent, 0);
  assert.deepEqual(t.session.data.get().liveData, { home: 7 }, 'the server\'s answer is the tree');
  assert.deepEqual(t.calls.notes, []);
});

test('the resend waits double each time, from half a second to eight, and a landing resets it (R4)', async () => {
  const t = await publishedWith({ home: 0 });
  void t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  const waits = [];
  for (let i = 0; i < 6; i += 1) {
    t.answers.adjusts[i].reject(retryError());
    await flush();
    const due = t.clock.timers.filter((x) => x.live).map((x) => x.due - t.clock.at);
    waits.push(Math.min(...due));
    await t.tick(waits[i]);
  }
  assert.deepEqual(waits, [500, 1000, 2000, 4000, 8000, 8000]);
  t.answers.adjusts[6].resolve({ data: { home: 1 }, landed: idsOf(t.calls.adjusted[6]), refused: [] });
  await flush();
  void t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[7].reject(retryError());
  await flush();
  assert.equal(Math.min(...t.clock.timers.filter((x) => x.live).map((x) => x.due - t.clock.at)), 500);
});

test('a call with no answer in 15 s is given up and sent again; an id already held is answered landed and counts once (R2, R3, R4)', async () => {
  const t = await publishedWith({ home: 0 });
  const pressing = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  const [, , signal] = t.calls.adjusted[0];
  await t.tick(15_000);
  assert.equal(signal.aborted, true, 'the attempt is cancelled');
  t.answers.adjusts[0].reject(Object.assign(new Error('AbortError'), { press: 'retry' }));
  await flush();
  await t.tick(500);
  assert.deepEqual(idsOf(t.calls.adjusted[1]), idsOf(t.calls.adjusted[0]));
  // The first had committed: the server holds its id and answers it landed, applied once.
  t.answers.adjusts[1].resolve({ data: { home: 1 }, landed: idsOf(t.calls.adjusted[1]), refused: [] });
  assert.equal(await pressing, true);
  assert.deepEqual(t.session.data.get().liveData, { home: 1 });
});

test('a refused press is dropped and said with its count, the rest land; a whole call refused drops its presses (R2, R4)', async () => {
  const t = await publishedWith({ home: 0, label: 'x' });
  const good = t.data.pressBound([{ path: 'home', by: 1 }]);
  const bad = t.data.pressBound([{ path: 'label', by: 1 }]);
  await flush();
  t.answers.adjusts[0].reject(retryError());
  await flush();
  await t.tick(500);
  const [a, b] = idsOf(t.calls.adjusted[1]);
  t.answers.adjusts[1].resolve({ data: { home: 1, label: 'x' }, landed: [a], refused: [{ id: b, reason: 'not a bound path: label' }] });
  assert.equal(await good, true);
  assert.equal(await bad, false);
  assert.deepEqual(t.calls.notes, ['1 press not moved: not a bound path: label']);
  assert.equal(t.session.data.get().unsent, 0);

  const next = t.data.pressBound([{ path: 'home', by: 1 }, { path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[2].reject(Object.assign(new Error('hosted control is switched off for this page'), { press: 'refused' }));
  assert.equal(await next, false);
  assert.equal(t.calls.notes[1], '2 presses not moved: hosted control is switched off for this page');
  assert.equal(t.session.data.get().unsent, 0);
});

test('an answer the read numbering passes over still settles its presses (R5)', async () => {
  const t = await publishedWith({ home: 4 });
  const pressing = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  void t.data.refresh();
  t.answers.fetches.at(-1).resolve({ data: { home: 6 } });
  await flush();
  t.answers.adjusts[0].resolve({ data: { home: 5 }, landed: idsOf(t.calls.adjusted[0]), refused: [] });
  assert.equal(await pressing, true);
  assert.equal(t.session.data.get().unsent, 0);
  assert.deepEqual(t.session.data.get().liveData, { home: 6 }, 'the older answer is passed over');
});

test('a press older than an hour is dropped, not sent, and said (R3)', async () => {
  const t = await publishedWith({ home: 0 });
  const pressing = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[0].reject(retryError());
  await flush();
  t.clock.at += 60 * 60_000;
  await t.tick(1);
  assert.equal(await pressing, false);
  assert.equal(t.calls.adjusted.length, 1);
  assert.deepEqual(t.calls.notes, ['1 press not moved: not sent within an hour.']);
  assert.equal(t.session.data.get().unsent, 0);
});

test('a new address drops the old one\'s presses and says so; a republish on the same slug keeps them (R9)', async () => {
  const t = await publishedWith({ home: 0 });
  const kept = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[0].reject(retryError());
  await flush();
  t.data.published('slug-1');
  await flush();
  assert.equal(t.session.data.get().unsent, 1);
  t.data.published('slug-2');
  assert.equal(await kept, false);
  assert.deepEqual(t.calls.notes, ['1 press not moved: the production is no longer published at that address (one already on its way may have landed).']);
  assert.equal(t.session.data.get().unsent, 0);
});

test('the session ending settles every queued press as not landed', async () => {
  const t = await publishedWith({ home: 0 });
  const pressing = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.session.dispose();
  assert.equal(await pressing, false);
});

test('unpublished, a relative press moves the local tree at once, in the leaf\'s own type', async () => {
  const t = setup({ local: { 'prod-1': { home: 4, label: '07', flag: true } } });
  t.data.published(null);
  assert.equal(await t.data.pressBound([{ path: 'home', by: 2 }, { path: 'label', by: 1 }, { path: 'away', by: 1 }]), true);
  assert.deepEqual(t.session.data.get().liveData, { home: 6, label: '8', flag: true, away: 1 });
  assert.equal(await t.data.pressBound([{ path: 'home', text: '0' }]), true);
  assert.equal(t.session.data.get().liveData.home, 0);
  assert.equal(t.calls.adjusted.length, 0);
});

test('a database without the relative door: each figure is computed once and resent unchanged until it lands (R10)', async () => {
  const t = await publishedWith({ home: 4 });
  const first = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[0].reject(Object.assign(new Error('Could not find the function'), { press: 'missing' }));
  await flush();
  const second = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  assert.deepEqual(t.calls.slugPatched.map(([, p]) => p), [{ home: 5 }], 'the first figure');
  t.answers.slugPatches[0].reject(Object.assign(new Error('the server did not answer'), { unanswered: true }));
  await flush();
  await t.tick(500);
  assert.deepEqual(t.calls.slugPatched.map(([, p]) => p), [{ home: 5 }, { home: 5 }], 'the same figure again, never 6 for the same press');
  t.answers.slugPatches[1].resolve({ home: 5 });
  assert.equal(await first, true);
  await flush();
  assert.deepEqual(t.calls.slugPatched.at(-1)[1], { home: 6 }, 'then the next press, from the server\'s answer');
  t.answers.slugPatches[2].resolve({ home: 6 });
  assert.equal(await second, true);
  assert.equal(t.calls.adjusted.length, 1, 'the relative door is not asked again');
});

test('a list press queued behind a press inside that list goes after it, as the list operation, and nothing is refused (#2631, was R1)', async () => {
  const t = await publishedWith({ board: { called: ['A1'], n: 0 } });
  const pressing = t.data.pressBound([{ path: 'board.n', by: 1 }]);
  await flush();
  const listing = t.data.pressBound([{ path: 'board.called', add: 'B2' }]);
  await flush();
  assert.equal(t.calls.slugPatched.length, 0, 'never an absolute write');
  assert.deepEqual(t.calls.notes, []);
  t.answers.adjusts[0].resolve({ data: { board: { called: ['A1'], n: 1 } }, landed: idsOf(t.calls.adjusted[0]), refused: [] });
  await flush();
  assert.deepEqual(t.calls.adjusted[1][1], [{ id: '00000000-0000-4000-8000-000000000002', path: 'board.called', add: 'B2', by: null, text: null }]);
  t.answers.adjusts[1].resolve({ data: { board: { called: ['A1', 'B2'], n: 1 } }, landed: idsOf(t.calls.adjusted[1]), refused: [] });
  assert.deepEqual(await Promise.all([pressing, listing]), [true, true]);
  assert.deepEqual(t.session.data.get().liveData, { board: { called: ['A1', 'B2'], n: 1 } });
});

test('a list press is sent as the operation with a press id, resent with the same id until it lands, and never recomputed from the tree (#2631)', async () => {
  const t = await publishedWith({ board: ['A'] });
  const pressing = t.data.pressBound([{ path: 'board', remove: 'A' }]);
  await flush();
  assert.deepEqual(wire(t.calls.adjusted[0]), ['01:board remove A']);
  assert.deepEqual(t.session.data.get().liveData, { board: ['A'] }, 'a queued press is never in the tree');
  t.answers.adjusts[0].reject(retryError());
  await flush();
  // The tree moves meanwhile: the press still says only what it does.
  void t.data.refresh();
  t.answers.fetches[1].resolve({ data: { board: ['B', 'A', 'A'] } });
  await flush();
  await t.tick(500);
  assert.deepEqual(t.calls.adjusted[1][1], [{ id: '00000000-0000-4000-8000-000000000001', path: 'board', remove: 'A', by: null, text: null }]);
  t.answers.adjusts[1].resolve({ data: { board: ['B', 'A'] }, landed: idsOf(t.calls.adjusted[1]), refused: [] });
  assert.equal(await pressing, true);
  assert.deepEqual(t.session.data.get().liveData, { board: ['B', 'A'] }, 'the server\'s answer is the tree');
  assert.equal(t.calls.slugPatched.length, 0);
  assert.deepEqual(t.calls.notes, []);
});

test('a database with 0125 and not 0137: a list press asks alone, and refused as "not a press" goes once as the absolute write, in its turn; other presses stay relative (#2631)', async () => {
  const t = await publishedWith({ board: ['A'], n: 0 });
  const pressing = t.data.pressBound([{ path: 'n', by: 1 }, { path: 'board', add: 'B' }, { path: 'board', text: '' }]);
  await flush();
  // Until an answer says the door has lists, the batch stops before a list press.
  assert.deepEqual(wire(t.calls.adjusted[0]), ['01:n+1']);
  t.answers.adjusts[0].resolve({ data: { board: ['A'], n: 1 }, landed: idsOf(t.calls.adjusted[0]), refused: [], lists: false });
  await flush();
  assert.deepEqual(wire(t.calls.adjusted[1]), ['02:board add B'], 'the list press asks alone');
  t.answers.adjusts[1].resolve({ data: { board: ['A'], n: 1 }, landed: [], refused: [{ id: idsOf(t.calls.adjusted[1])[0], reason: 'not a press' }], lists: false });
  await flush();
  assert.deepEqual(t.calls.notes, [], 'not said as a refusal');
  assert.deepEqual(t.calls.slugPatched, [['slug-1', { board: ['A', 'B'] }]], 'at once, counted from the server\'s answer');
  assert.equal(t.calls.adjusted.length, 2, 'the reset after it waits its turn');
  t.answers.slugPatches[0].resolve({ board: ['A', 'B'], n: 1 });
  await flush();
  assert.deepEqual(wire(t.calls.adjusted[2]), ['03:board='], 'then the reset, after the add');
  t.answers.adjusts[2].resolve({ data: { board: [], n: 1 }, landed: idsOf(t.calls.adjusted[2]), refused: [], lists: false });
  assert.equal(await pressing, true);

  const removing = t.data.pressBound([{ path: 'board', add: 'C' }]);
  await flush();
  assert.equal(t.calls.adjusted.length, 3, 'the relative door is not asked for a list again');
  assert.deepEqual(t.calls.slugPatched.at(-1)[1], { board: ['C'] });
  t.answers.slugPatches[1].resolve({ board: ['C'], n: 1 });
  assert.equal(await removing, true);
});

test('once an answer says the door has lists (0137 applied meanwhile), list presses go as the operation again (#2631)', async () => {
  const t = await publishedWith({ board: ['A'], n: 0 });
  void t.data.pressBound([{ path: 'board', add: 'B' }]);
  await flush();
  t.answers.adjusts[0].resolve({ data: { board: ['A'], n: 0 }, landed: [], refused: [{ id: idsOf(t.calls.adjusted[0])[0], reason: 'not a press' }], lists: false });
  await flush();
  t.answers.slugPatches[0].resolve({ board: ['A', 'B'], n: 0 });
  await flush();
  void t.data.pressBound([{ path: 'n', by: 1 }]);
  await flush();
  t.answers.adjusts[1].resolve({ data: { board: ['A', 'B'], n: 1 }, landed: idsOf(t.calls.adjusted[1]), refused: [], lists: true });
  await flush();
  void t.data.pressBound([{ path: 'n', by: 1 }, { path: 'board', remove: 'A' }]);
  await flush();
  assert.deepEqual(wire(t.calls.adjusted[2]), ['03:n+1', '04:board remove A'], 'one call, the list press with the rest');
  assert.equal(t.calls.slugPatched.length, 1);
});

test('with the list door, a list press the server refuses as "not a list" is dropped and said, and never switches the page to the old road (#2631)', async () => {
  const t = await publishedWith({ note: { a: 1 }, board: [] });
  const pressing = t.data.pressBound([{ path: 'note', add: 'x' }]);
  await flush();
  t.answers.adjusts[0].resolve({ data: { note: { a: 1 }, board: [] }, landed: [], refused: [{ id: idsOf(t.calls.adjusted[0])[0], reason: 'not a list: note' }], lists: true });
  assert.equal(await pressing, false);
  assert.deepEqual(t.calls.notes, ['1 press not moved: not a list: note']);
  void t.data.pressBound([{ path: 'board', add: 'B' }]);
  await flush();
  assert.equal(t.calls.adjusted.length, 2, 'the next list press goes as the operation');
  assert.equal(t.calls.slugPatched.length, 0);
});

test('the old list road gives up after the attempt\'s time, says so, and holds the next absolute write until that one settles (#2631 review)', async () => {
  const t = await publishedWith({ board: ['A'], n: 0 }, { relative: false });
  const hung = t.data.pressBound([{ path: 'board', add: 'B' }]);
  await flush();
  assert.equal(t.calls.slugPatched.length, 1);
  await t.tick(15_000);
  assert.equal(await hung, false);
  assert.match(t.calls.notes.at(-1), /^The shared value did not move: no answer, so it may still have moved/);
  // The read every failure makes answers; the next press still waits for the hung write to settle.
  t.answers.fetches.at(-1).resolve({ data: { board: ['A'], n: 0 } });
  await flush();
  const next = t.data.pressBound([{ path: 'n', by: 1 }]);
  await flush();
  assert.equal(t.calls.slugPatched.length, 1, 'never a new figure while the hung one may land');
  t.answers.slugPatches[0].resolve({ board: ['A', 'B'], n: 0 });
  await flush();
  await t.tick(8_000);
  assert.deepEqual(t.calls.slugPatched.at(-1)[1], { n: 1 });
  t.answers.slugPatches.at(-1).resolve({ board: ['A', 'B'], n: 1 });
  assert.equal(await next, true);
});

test('the old list road: a press that changes nothing writes nothing, and a leaf that is not a list is said, not overwritten (#2631 review)', async () => {
  const t = await publishedWith({ board: ['A'], note: { a: 1 } }, { relative: false });
  assert.equal(await t.data.pressBound([{ path: 'board', remove: 'Z' }, { path: 'fresh', remove: 'Z' }, { path: 'board', add: ' A ' }]), true);
  assert.equal(t.calls.slugPatched.length, 0);
  assert.equal(await t.data.pressBound([{ path: 'note', add: 'x' }]), false);
  assert.deepEqual(t.calls.notes, ['1 press not moved: not a list: note']);
  assert.deepEqual(t.session.data.get().liveData, { board: ['A'], note: { a: 1 } });
});

test('unpublished, a list press folds as the panel and the server fold it: no duplicate line, the last equal line removed, the list keeps its type', async () => {
  const t = setup({ local: { 'prod-1': { board: ['A', 'B', 'A'], nums: [7], note: { a: 1 } } } });
  t.data.published(null);
  const presses = [
    { path: 'board', remove: 'A' },
    { path: 'board', add: 'C' },
    { path: 'board', add: ' C ' },
    { path: 'board', remove: 'Z' },
    { path: 'nums', add: '9' },
    { path: 'fresh', add: 'K1' },
    { path: 'gone', remove: 'K1' },
    { path: 'note', add: 'x' },
  ];
  assert.equal(await t.data.pressBound(presses), true);
  assert.deepEqual(t.session.data.get().liveData, { board: ['A', 'B', 'C'], nums: [7, 9], fresh: ['K1'], note: { a: 1 } }, 'a remove on a missing leaf makes nothing, an object is left alone');
});

test('R10\'s figure is counted only from a tree read from the server, never from the {} a republish holds before its read (review of #2617)', async () => {
  const t = await publishedWith({ home: 54 });
  // A republish on the same slug: its tree is {} and unread until the key and the read answer.
  t.data.published('slug-1');
  await flush();
  assert.equal(t.session.data.get().treeRead, false);
  const pressing = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[0].reject(Object.assign(new Error('Could not find the function'), { press: 'missing' }));
  await flush();
  await t.tick(500);
  assert.equal(t.calls.slugPatched.length, 0, 'nothing counted from {}');
  t.answers.keys.at(-1).resolve('key-1');
  await flush();
  t.answers.fetches.at(-1).resolve({ data: { home: 54 } });
  await flush();
  await t.tick(8_000);
  assert.deepEqual(t.calls.slugPatched.map(([, p]) => p), [{ home: 55 }]);
  t.answers.slugPatches[0].resolve({ home: 55 });
  assert.equal(await pressing, true);
});

test('R10\'s call is given up after the attempt\'s time and resent with the same figure', async () => {
  const t = await publishedWith({ home: 4 });
  const pressing = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[0].reject(Object.assign(new Error('Could not find the function'), { press: 'missing' }));
  await flush();
  await t.tick(15_000);
  await t.tick(500);
  assert.deepEqual(t.calls.slugPatched.map(([, p]) => p), [{ home: 5 }, { home: 5 }]);
  t.answers.slugPatches[1].resolve({ home: 5 });
  assert.equal(await pressing, true);
});

test('an answer that settles none of its presses waits before asking again, and a press after the end settles at once', async () => {
  const t = await publishedWith({ home: 0 });
  const pressing = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[0].resolve({ data: { home: 0 }, landed: [], refused: [] });
  await flush();
  assert.equal(t.calls.adjusted.length, 1, 'no tight loop');
  await t.tick(500);
  assert.equal(t.calls.adjusted.length, 2);
  t.answers.adjusts[1].resolve({ data: { home: 1 }, landed: idsOf(t.calls.adjusted[1]), refused: [] });
  assert.equal(await pressing, true);
  t.session.dispose();
  assert.equal(await t.data.pressBound([{ path: 'home', by: 1 }]), false);
});

test('R10: a figure given up on but still on its way holds back every NEW figure until it settles, so it cannot land behind one (review of #2630)', async () => {
  const t = await publishedWith({ home: 4 });
  const first = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[0].reject(Object.assign(new Error('Could not find the function'), { press: 'missing' }));
  await flush();
  // The first attempt hangs and is given up after 15 s; its resend, the same 5, lands.
  await t.tick(15_000);
  await t.tick(500);
  assert.deepEqual(t.calls.slugPatched.map(([, p]) => p), [{ home: 5 }, { home: 5 }]);
  t.answers.slugPatches[1].resolve({ home: 5 });
  assert.equal(await first, true);
  // A second press: its 6 waits while the abandoned 5 may still commit.
  const second = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  await t.tick(8_000);
  assert.equal(t.calls.slugPatched.length, 2, 'no new figure behind an attempt still on its way');
  assert.equal(t.session.data.get().unsent, 1);
  t.answers.slugPatches[0].resolve({ home: 5 });
  await flush();
  await t.tick(8_000);
  assert.deepEqual(t.calls.slugPatched.at(-1)[1], { home: 6 });
  t.answers.slugPatches.at(-1).resolve({ home: 6 });
  assert.equal(await second, true);
});

test('R10: a given-up figure that never answers holds new figures back for at most a minute', async () => {
  const t = await publishedWith({ home: 4 });
  const first = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  t.answers.adjusts[0].reject(Object.assign(new Error('Could not find the function'), { press: 'missing' }));
  await flush();
  await t.tick(15_000);
  await t.tick(500);
  t.answers.slugPatches[1].resolve({ home: 5 });
  assert.equal(await first, true);
  // The first attempt never settles. A new press waits, but not past the minute.
  const second = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  for (let waited = 0; waited < 30_000; waited += 8_000) await t.tick(8_000);
  assert.equal(t.calls.slugPatched.length, 2, 'held while the database could still be writing it');
  for (let waited = 0; waited < 40_000; waited += 8_000) await t.tick(8_000);
  assert.deepEqual(t.calls.slugPatched.at(-1)[1], { home: 6 });
  t.answers.slugPatches.at(-1).resolve({ home: 6 });
  assert.equal(await second, true);
});

test('published: an operator write is optimistic until the server answers it or a read replaces it (#1760)', async () => {
  const t = await publishedWith({ home: 1 });
  t.data.setLiveData({ home: 2 });
  assert.equal(t.session.data.get().optimistic, true, 'shown at once, not the production\'s yet');
  t.answers.patches[0].resolve({ home: 2 });
  await flush();
  assert.deepEqual(t.session.data.get(), { liveData: { home: 2 }, dataKey: 'key-1', treeRead: true, unsent: 0 });
  // A refused write: the read after it settles the tree.
  t.data.setLiveData({ home: 3 });
  assert.equal(t.session.data.get().optimistic, true);
  t.answers.patches[1].reject(new Error('refused'));
  await flush();
  t.answers.fetches[1].resolve({ data: { home: 2 } });
  await flush();
  assert.deepEqual(t.session.data.get(), { liveData: { home: 2 }, dataKey: 'key-1', treeRead: true, unsent: 0 });
});

test('an agent\'s press that is given up leaves the queue, and a person\'s beside it goes (agent-operation R20)', async () => {
  const t = await publishedWith({ home: 4 });
  const limit = new AbortController();
  const person = t.data.pressBound([{ path: 'home', by: 1 }]);
  await flush();
  const agent = t.data.pressBound([{ path: 'home', by: 10 }], limit.signal);
  const later = t.data.pressBound([{ path: 'home', by: 1 }]);
  limit.abort();
  assert.equal(await t.data.pressBound([{ path: 'home', by: 5 }], limit.signal), false, 'none after it either');
  t.answers.adjusts[0].resolve({ data: { home: 5 }, landed: idsOf(t.calls.adjusted[0]), refused: [] });
  assert.deepEqual([await person, await agent], [true, false]);
  await flush();
  assert.deepEqual(wire(t.calls.adjusted[1]).map((w) => w.split(':')[1]), ['home+1']);
  t.answers.adjusts[1].resolve({ data: { home: 6 }, landed: idsOf(t.calls.adjusted[1]), refused: [] });
  assert.equal(await later, true);
  // Its own call out when it is given up, and that call then fails: gone at once, never sent again.
  const out = new AbortController();
  const mid = t.data.pressBound([{ path: 'home', by: 10 }], out.signal);
  await flush();
  out.abort();
  t.answers.adjusts[2].reject(retryError());
  assert.equal(await mid, false);
  assert.equal(t.session.data.get().unsent, 0);
  await t.tick(500);
  // One that waits for its turn after a failed call goes at once.
  const second = new AbortController();
  const alone = t.data.pressBound([{ path: 'home', by: 10 }], second.signal);
  await flush();
  t.answers.adjusts[3].reject(retryError());
  await flush();
  second.abort();
  assert.equal(await alone, false);
  assert.equal(t.session.data.get().unsent, 0);
  await t.tick(1_000);
  assert.equal(t.calls.adjusted.length, 4);
});
