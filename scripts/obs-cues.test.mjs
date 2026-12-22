// guards: src/control/obsCues.ts, src/control/serverPlayout.ts, src/model/shows.ts, src/control/playoutLink.ts, src/control/takeBlockers.ts, src/control/bridgeWatch.ts, src/control/serverVerbs.ts
//
// OBS CUES (docs/work-specs/bridge-obs-adapter/spec.md, Setup step 5; issue #3064): a NoaCG graphic
// already in OBS, picked From OBS... and cued in the rundown. Pinned here, against a faked Bridge:
// the list the picker shows, the OBS item and its slot, each cue verb sent to the OBS target on that
// slot, the refusals, and that a production without OBS items is stored exactly as before. The
// Bridge half (the verbs as obs-websocket requests) is cli/test/obs.test.mjs; the picker flow is
// e2e/playout-cues.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const obsCues = await import('../src/control/obsCues.ts');
const { obsCueRefusal, sameObsItem } = obsCues;
const { addPlayoutItems, loadShows, productionPlayoutSystem, setPlayoutItemChannel, setPlayoutItemLayer } = await import('../src/model/shows.ts');
const { actObsCue, itemSlot, listObsGraphics, MIN_PLAYOUT_V, PLAYOUT_DEFAULTS } = await import('../src/control/playoutLink.ts');
const { serverCueOffRefusal, serverCueAdapterMismatch } = await import('../src/control/takeBlockers.ts');
const { serverFileReferences } = await import('../src/control/bridgeWatch.ts');
const { runAndRecord } = await import('../src/control/serverVerbs.ts');
const { throughPlaces } = await import('../src/control/serverPlayout.ts');
const { rundownView } = await import('../src/model/rundownRows.ts');
const { createServerPlayoutStore } = await import('../src/control/serverPlayoutStore.ts');
const { NO_OWNERSHIP } = await import('../src/control/serverState.ts');
const { slotAddress } = await import('../src/control/playoutSlots.ts');

const SETTINGS = { ...PLAYOUT_DEFAULTS, agentUrl: 'http://127.0.0.1:7357', agentToken: 'fixture-token', obs: { scene: 'Game' } };
const lower = { id: 'o1', adapter: 'obs', kind: 'template', name: 'Lower third', layer: 0, obs: { scene: 'Game', source: 'Lower' }, fields: [{ field: 'f0', title: 'Name', value: '' }] };
const cue = (id, sourceId) => ({ id, sourceId, source: 'playout', label: id, values: {} });

function withStorage(run) {
  const old = globalThis.localStorage;
  const stored = new Map();
  globalThis.localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, String(value)),
    removeItem: (key) => stored.delete(key),
  };
  try {
    return run(stored);
  } finally {
    globalThis.localStorage = old;
  }
}

/** A faked Bridge: each route answers from `routes`, and every request is kept. */
function fakeBridge(t, routes) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, body, authorization: options.headers.authorization });
    if (path === '/health') return Response.json({ agent: 'noacg-bridge', v: MIN_PLAYOUT_V, adapters: ['casparcg', 'obs'] });
    const answer = routes[path];
    assert.ok(answer, `unexpected ${path}`);
    return Response.json(typeof answer === 'function' ? answer(body) : answer);
  });
  return requests;
}

const slotRow = (source) => ({ source, shown: true, producer: 'html', page: `http://127.0.0.1:8000/${source}.html`, generation: 0 });

test('the picker lists the NoaCG graphics of the studio scene, one per source, and nothing in another scene', async (t) => {
  const requests = fakeBridge(t, {
    '/list': { ok: true, v: 2, items: [
      { name: 'Lower third', label: 'Lower', kind: 'template' },
      { name: 'Lower third', label: 'Lower 2', kind: 'template' },
      { name: 'Score', label: 'Score (other scene)', kind: 'template' },
    ] },
    '/state': { ok: true, v: 2, scene: 'Game', session: 'b1', observedAt: 1, onProgram: true, onPreview: false, slots: [slotRow('Lower'), slotRow('Lower 2'), slotRow('NoaCG show')] },
  });
  const { result, graphics } = await listObsGraphics(SETTINGS);
  assert.equal(result.state, 'ok');
  assert.deepEqual(graphics, [{ graphic: 'Lower third', source: 'Lower', scene: 'Game' }, { graphic: 'Lower third', source: 'Lower 2', scene: 'Game' }]);
  assert.deepEqual(requests.map((r) => [r.path, r.body]), [
    ['/list', { target: { adapter: 'obs' }, kind: 'template' }],
    ['/state', { target: { adapter: 'obs' }, scene: 'Game' }],
  ]);
  assert.equal(requests[0].authorization, 'Bearer fixture-token');
});

test('a list that is not whole is said, never shown in part; with OBS not set up nothing is asked', async (t) => {
  const requests = fakeBridge(t, {
    '/list': { ok: true, v: 2, items: [{ name: 'Lower third', kind: 'template' }] },
    '/state': { ok: true, v: 2, scene: 'Game', session: 'b1', observedAt: 1, onProgram: true, onPreview: false, slots: [slotRow('Lower')] },
  });
  const bad = await listObsGraphics(SETTINGS);
  assert.equal(bad.graphics, undefined);
  assert.equal(bad.result.detail, 'NoaCG Bridge did not return a valid OBS list. Try again.');
  assert.equal(requests.length, 2);

  const unset = await listObsGraphics({ ...SETTINGS, obs: undefined });
  assert.equal(unset.result.state, 'config');
  assert.equal(requests.length, 2);
});

test('a refusal from OBS reaches the picker as the Bridge said it', async (t) => {
  const refused = { ok: false, v: 2, error: { hop: 'target', code: 'unreachable', detail: 'OBS is not answering on port 4455. Start OBS.', setup: 'not-running' } };
  fakeBridge(t, { '/list': refused, '/state': refused });
  const { result, graphics } = await listObsGraphics(SETTINGS);
  assert.equal(graphics, undefined);
  assert.equal(result.detail, 'OBS is not answering on port 4455. Start OBS.');
});

test('an OBS item plays on its own scene and source', () => {
  assert.deepEqual(itemSlot(SETTINGS, lower), { adapter: 'obs', scene: 'Game', source: 'Lower' });
  // A CasparCG item is where it always was.
  assert.deepEqual(itemSlot(SETTINGS, { adapter: 'casparcg', kind: 'template', layer: 21, channel: 2 }), { adapter: 'casparcg', channel: 2, layer: 21 });
});

test('each cue verb goes to the OBS target on the cue\'s slot, through the one server verb', async (t) => {
  const requests = fakeBridge(t, { '/act': (body) => ({ ok: true, v: 2, raw: 'sent', generation: requests.length, session: 'b1', ...(body.action.verb === 'take' ? { instance: `b1.${requests.length}` } : {}) }) });
  const cues = [cue('c1', 'o1')];
  const items = [lower];
  const { members } = rundownView({ cues, folders: [] });
  const rundown = { cues, items, folders: [], members, places: throughPlaces(cues, items, []), itemOf: (c) => items.find((i) => i.id === c.sourceId) ?? null, slots: { itemSlot, folderSlot: () => ({ adapter: 'casparcg', channel: 1, layer: 10 }) } };
  const store = createServerPlayoutStore();
  store.apply((parts) => ({ ...parts, ownership: NO_OWNERSHIP }));
  let sendable = true;
  const io = {
    act: async (settings, action, current = () => true) => (await actObsCue(settings, action, () => current() && sendable)) ?? { state: 'config', detail: 'cancelled' },
    loadSettings: () => SETTINGS,
    now: () => 1,
    wake: () => {},
    flush: async () => {},
    cueView: () => ({ values: { f0: 'Ana' } }),
  };
  const run = (verb) => runAndRecord(store, io, { cue: cues[0], item: lower, verb, label: verb, blocked: null, readable: false, rundown });

  const take = await run('take');
  assert.equal(take.ok, true, take.note);
  assert.equal(take.note, '✓ take: Lower third on Game / Lower');
  assert.deepEqual(store.ownership.get().onAir.o1.slot, { adapter: 'obs', scene: 'Game', source: 'Lower' });
  for (const verb of ['update', 'next', 'out']) assert.equal((await run(verb)).ok, true, verb);
  assert.deepEqual(store.ownership.get().onAir, {});

  const slot = { adapter: 'obs', scene: 'Game', source: 'Lower' };
  assert.deepEqual(requests.map((r) => r.body), [
    { target: { adapter: 'obs' }, action: { verb: 'take', item: { kind: 'template', name: 'Lower third' }, slot, data: { f0: 'Ana' }, cueId: 'c1' } },
    { target: { adapter: 'obs' }, action: { verb: 'update', slot, data: { f0: 'Ana' } } },
    { target: { adapter: 'obs' }, action: { verb: 'next', slot, item: { kind: 'template', name: 'Lower third' } } },
    { target: { adapter: 'obs' }, action: { verb: 'out', slot, item: { kind: 'template', name: 'Lower third' } } },
  ]);

  // Clear is the Bridge's own verb on the same slot, sent as one action.
  assert.equal((await actObsCue(SETTINGS, { verb: 'clear', slot }, () => true)).state, 'ok');
  assert.deepEqual(requests.at(-1).body, { target: { adapter: 'obs' }, action: { verb: 'clear', slot } });

  // Once the cue may no longer send (its source moved, the page went away), nothing goes.
  sendable = false;
  const before = requests.length;
  assert.equal((await run('take')).ok, false);
  assert.equal(requests.length, before);
});

test('an OBS verb with no clear answer is said as uncertain and never sent again', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls += 1; return new Response('{"ok":true,"v":2}', { status: 200 }); });
  const result = await actObsCue(SETTINGS, { verb: 'out', slot: { adapter: 'obs', scene: 'Game', source: 'Lower' } }, () => true);
  assert.equal(result.uncertain, true);
  assert.equal(calls, 1);
  assert.equal((await actObsCue(SETTINGS, { verb: 'out', slot: { adapter: 'casparcg', channel: 1, layer: 20 } }, () => true)).state, 'config');
  assert.equal(calls, 1);
});

test('an OBS cue is refused only for OBS reasons, whatever the CasparCG or vMix switch says', () => {
  const c = cue('c1', 'o1');
  for (const [casparOn, vmixOn] of [[true, false], [false, true], [false, false]]) {
    assert.equal(serverCueOffRefusal(c, casparOn, vmixOn, lower, true), null);
    assert.equal(serverCueAdapterMismatch(c, { itemOf: () => lower, casparOn, vmixOn, obsOn: true }), null);
  }
  assert.equal(serverCueOffRefusal(c, true, false, lower, false), 'Set up OBS in Settings > Playout to take this cue.');
  // A CasparCG cue says what it always said.
  assert.equal(serverCueOffRefusal(c, false, false, { ...lower, adapter: 'casparcg' }, true), 'CasparCG is off for this production.');

  assert.equal(obsCueRefusal('take', lower, { scene: 'Game' }, 'NoaCG show', true), null);
  assert.equal(obsCueRefusal('take', lower, undefined, 'NoaCG show', true), 'Set up OBS in Settings > Playout to take this cue.');
  // A graphic on air never stays there for want of the setting: Out still goes to its source.
  assert.equal(obsCueRefusal('out', lower, undefined, 'NoaCG show', true), null);
  assert.equal(obsCueRefusal('out', lower, { scene: 'Game' }, 'NoaCG show', false), 'Pair NoaCG Bridge first (Playout settings).');
  for (const verb of ['take', 'out']) {
    assert.match(obsCueRefusal(verb, { ...lower, obs: { scene: 'Game', source: 'NoaCG show' } }, { scene: 'Game' }, 'NoaCG show', true), /is the production output in OBS/);
  }
  assert.equal(obsCueRefusal('take', { ...lower, obs: { scene: 'Other', source: 'NoaCG show' } }, { scene: 'Game' }, 'NoaCG show', true), null);
  assert.match(obsCueRefusal('take', { ...lower, obs: undefined }, { scene: 'Game' }, null, true), /no OBS source/);
  assert.equal(obsCueRefusal('take', { ...lower, adapter: 'casparcg' }, undefined, null, false), null);

  assert.equal(sameObsItem(lower, lower), true);
  assert.equal(sameObsItem({ ...lower, obs: { scene: 'Game', source: 'Lower 2' } }, lower), false);
  assert.equal(sameObsItem(undefined, lower), false);
});

test('an OBS cue is no server file, and says nothing about which server the production uses', () => {
  const items = [lower, { id: 'c', adapter: 'casparcg', kind: 'template', name: 'STRAP', layer: 21 }];
  const cues = [cue('a', 'o1'), cue('b', 'c')];
  assert.deepEqual(serverFileReferences(cues, items, false).refs, ['c']);
  assert.deepEqual(serverFileReferences(cues, items, true).refs, []);
  assert.equal(productionPlayoutSystem({ playoutItems: [lower], cues: [cue('a', 'o1')] }, false, null), null);
  assert.equal(productionPlayoutSystem({ playoutItems: items, cues }, false, null), 'casparcg');
});

test('From OBS... adds an OBS item per source, with no channel or layer to move', () => withStorage(() => {
  const stored = [{ id: 'p1', name: 'Finals', version: 2, updatedAt: '2026-12-01T00:00:00.000Z', graphics: [], cues: [] }];
  globalThis.localStorage.setItem('spx-gfx-shows', JSON.stringify(stored));
  const pick = (source) => ({ kind: 'template', adapter: 'obs', name: 'Lower third', obs: { scene: 'Game', source }, fields: [] });
  const first = addPlayoutItems('p1', [pick('Lower'), pick('Lower 2')]);
  assert.equal(first.error, null);
  const again = addPlayoutItems('p1', [pick('Lower')]);
  const show = loadShows().find((s) => s.id === 'p1');
  assert.equal(show.playoutItems.length, 2, 'the same source again reuses its item');
  assert.deepEqual(show.playoutItems.map((item) => ({ ...item, id: 'x' })), [
    { kind: 'template', adapter: 'obs', name: 'Lower third', obs: { scene: 'Game', source: 'Lower' }, fields: [], id: 'x', layer: 0 },
    { kind: 'template', adapter: 'obs', name: 'Lower third', obs: { scene: 'Game', source: 'Lower 2' }, fields: [], id: 'x', layer: 0 },
  ]);
  assert.equal(show.cues.length, 3);
  assert.equal(show.cues[2].sourceId, show.playoutItems[0].id);
  assert.equal(again.cueIds.length, 1);
  const id = show.playoutItems[0].id;
  setPlayoutItemChannel('p1', id, 3);
  setPlayoutItemLayer('p1', id, 30);
  assert.deepEqual(loadShows().find((s) => s.id === 'p1').playoutItems[0], show.playoutItems[0]);
}));

test('a saved production without OBS items loads and saves byte for byte as before', () => withStorage((storage) => {
  // Two productions as an earlier build saved them: CasparCG and vMix items, cues on them.
  const before = [
    {
      id: 'p1', name: 'News', version: 2, updatedAt: '2026-11-01T00:00:00.000Z', graphics: [],
      playoutItems: [
        { id: 'i1', adapter: 'casparcg', kind: 'template', name: 'HOUSE/STRAP', layer: 21, channel: 1, fields: [{ field: 'f0', title: 'Name', value: '' }] },
        { id: 'i2', kind: 'media', name: 'GIORNO', layer: 10, mediaKind: 'movie', frames: 1500, fps: 25 },
        { id: 'i3', adapter: 'vmix', kind: 'media', name: 'Replays/Opening.mp4', layer: 0, mediaKind: 'movie' },
      ],
      cues: [cue('c1', 'i1'), cue('c2', 'i2'), cue('c3', 'i3')],
    },
    { id: 'p2', name: 'Other', version: 2, updatedAt: '2026-11-02T00:00:00.000Z', graphics: [], cues: [] },
  ];
  const bytes = JSON.stringify(before);
  storage.set('spx-gfx-shows', bytes);
  assert.deepEqual(loadShows().find((s) => s.id === 'p1'), before[0]);

  // A save of the other production rewrites this one as it was.
  assert.equal(addPlayoutItems('p2', [{ kind: 'template', adapter: 'obs', name: 'Lower third', obs: { scene: 'Game', source: 'Lower' } }]).error, null);
  const after = JSON.parse(storage.get('spx-gfx-shows'));
  assert.equal(JSON.stringify(after.find((s) => s.id === 'p1')), JSON.stringify(before[0]));

  // Picking a CasparCG template it already has reuses the item, byte for byte, and grows no `obs`.
  addPlayoutItems('p1', [{ kind: 'template', adapter: 'casparcg', name: 'HOUSE/STRAP', channel: 1 }]);
  const p1 = JSON.parse(storage.get('spx-gfx-shows')).find((s) => s.id === 'p1');
  assert.equal(JSON.stringify(p1.playoutItems), JSON.stringify(before[0].playoutItems));
  assert.equal(p1.cues.length, 4);
}));

test('an All out accepted before the page went away still cuts its OBS cues; nothing else sends from a gone page', () => {
  const maySend = obsCues.obsCueMaySend;
  assert.equal(typeof maySend, 'function');
  assert.equal(maySend({ pageAlive: true, acceptedAllOut: false, saved: lower, pressed: lower }), true);
  assert.equal(maySend({ pageAlive: false, acceptedAllOut: false, saved: lower, pressed: lower }), false);
  assert.equal(maySend({ pageAlive: false, acceptedAllOut: true, saved: lower, pressed: lower }), true);
  // Even then, only to the source the cue still names.
  assert.equal(maySend({ pageAlive: false, acceptedAllOut: true, saved: { ...lower, obs: { scene: 'Game', source: 'Lower 2' } }, pressed: lower }), false);
});

test('a Take OBS may have done without an answer is held as up, so Out and All out still reach its source', async (t) => {
  let answer = { ok: true, v: 2, raw: 'sent', generation: 1, session: 'b1', instance: 'b1.1' };
  const requests = fakeBridge(t, { '/act': () => answer });
  const cues = [cue('c1', 'o1')];
  const items = [lower];
  const { members } = rundownView({ cues, folders: [] });
  const rundown = { cues, items, folders: [], members, places: throughPlaces(cues, items, []), itemOf: (c) => items.find((i) => i.id === c.sourceId) ?? null, slots: { itemSlot, folderSlot: () => ({ adapter: 'casparcg', channel: 1, layer: 10 }) } };
  const store = createServerPlayoutStore();
  store.apply((parts) => ({ ...parts, ownership: NO_OWNERSHIP }));
  const io = { act: async (s, action) => (await actObsCue(s, action, () => true)) ?? { state: 'config', detail: 'x' }, loadSettings: () => SETTINGS, now: () => 1, wake: () => {}, flush: async () => {}, cueView: () => ({ values: {} }) };
  const run = (verb) => runAndRecord(store, io, { cue: cues[0], item: lower, verb, label: verb, blocked: null, readable: false, rundown });

  answer = { ok: true, v: 2 }; // an answer that says nothing clear
  const take = await run('take');
  assert.equal(take.ok, false);
  assert.equal(take.uncertain, true);
  assert.match(take.note, /sent but not confirmed/);
  assert.deepEqual(store.ownership.get().onAir.o1?.slot, { adapter: 'obs', scene: 'Game', source: 'Lower' });

  answer = { ok: true, v: 2, raw: 'sent', generation: 2, session: 'b1' };
  assert.equal((await run('out')).ok, true);
  assert.deepEqual(requests.at(-1).body.action, { verb: 'out', slot: { adapter: 'obs', scene: 'Game', source: 'Lower' }, item: { kind: 'template', name: 'Lower third' } });
  assert.deepEqual(store.ownership.get().onAir, {});
});

test('an OBS verb that never reached a Bridge that is not running is said as not sent, and held as nothing', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  // The page's origin, which the unreachable sentence reads: a local page needs no permission.
  const before = globalThis.window;
  globalThis.window = { location: { origin: 'http://127.0.0.1:5174', host: '127.0.0.1:5174' } };
  t.after(() => { globalThis.window = before; });
  const result = await actObsCue(SETTINGS, { verb: 'take', item: { kind: 'template', name: 'Lower third' }, slot: { adapter: 'obs', scene: 'Game', source: 'Lower' } }, () => true);
  assert.equal(result.state, 'bridge');
  assert.match(result.detail, /Start NoaCG Bridge/);
  assert.equal(result.uncertain, undefined);
});

test('an Out OBS refuses leaves the cue up, with its generation to be read again', async () => {
  const slot = { adapter: 'obs', scene: 'Game', source: 'Lower' };
  const cues = [cue('c1', 'o1')];
  const { members } = rundownView({ cues, folders: [] });
  const rundown = { cues, items: [lower], folders: [], members, places: throughPlaces(cues, [lower], []), itemOf: () => lower, slots: { itemSlot, folderSlot: () => ({ adapter: 'casparcg', channel: 1, layer: 10 }) } };
  const store = createServerPlayoutStore();
  store.apply((parts) => ({ ...parts, ownership: { ...NO_OWNERSHIP, onAir: { o1: { cueId: 'c1', slot } }, generations: { [slotAddress(slot)]: { generation: 0, session: 'b2' } } } }));
  const io = { act: async () => ({ state: 'server', detail: 'refused' }), loadSettings: () => SETTINGS, now: () => 1, wake: () => {}, flush: async () => {}, cueView: () => ({ values: {} }) };
  const out = await runAndRecord(store, io, { cue: cues[0], item: lower, verb: 'out', label: 'Out', blocked: null, readable: false, rundown });
  assert.equal(out.ok, false);
  assert.equal(store.ownership.get().onAir.o1.cueId, 'c1');
  assert.deepEqual(store.ownership.get().generations, {});
});
