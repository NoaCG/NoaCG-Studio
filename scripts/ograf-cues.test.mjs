// guards: src/model/ografItem.ts, src/model/shows.ts, src/model/controlCue.ts, src/control/ografCues.ts, src/control/ografTally.ts, src/control/ografVerbs.ts, src/control/playoutLink.ts, src/control/playoutSlots.ts, src/control/takeBlockers.ts, src/control/bridgeWatch.ts, src/control/serverState.ts, src/control/serverPlayout.ts, src/control/ografSetup.ts, src/control/folderAir.ts, cli/src/playout/adapters/ograf.ts, cli/src/playout/server.ts
//
// OGRAF CUES (docs/work-specs/bridge-ograf-cues/spec.md, phase 2; issue #790): a graphic on an OGraf
// server, cued in the rundown. Pinned here against a modelled Bridge: the record, that nothing of such
// a cue reaches CasparCG, every row of the spec's on-air table by press and by reading, and what All
// out clears with one fault and with two. The Bridge's own half is cli/test/ograf.test.mjs. The last
// tests join the two: the page's rules over the real Bridge code and a fake OGraf server.

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import './lib/tsResolve.mjs';

const shows = await import('../src/model/shows.ts');
const { cueKind, casparRouted, isServerCue } = await import('../src/model/controlCue.ts');
const { OGRAF_NO_LAYER, settleOgrafCues, ografPlaceName, sourceMatches } = await import('../src/model/ografItem.ts');
const { answersForItself, ografAirWords, ografAllOutOffered, ografClears, ografCueIdentity, ografMayBeUp, ografMayReturn, ografMoveRefusal, ografNextMoves, ografPlacesToRead, ografServerRefusal } = await import('../src/control/ografCues.ts');
const { applyOgrafReading, OGRAF_RETURN_MS, OGRAF_UNSURE_MS } = await import('../src/control/ografTally.ts');
const { clearOgraf, runOgrafVerb } = await import('../src/control/ografVerbs.ts');
const { ografDataOf } = await import('../src/control/ografCues.ts');
const { act, actOgraf, connectOgraf, itemSlot, listOgraf, ografServerHeld, loadPlayoutSettings, readOgrafGraphic, readOgrafPlaces, savePlayoutSettings, MIN_PLAYOUT_V, PLAYOUT_DEFAULTS } = await import('../src/control/playoutLink.ts');
const { firstFreeOgrafPlace, ografAddress, ografPlaceOn, ografRendererFor, ografTargets } = await import('../src/control/ografSetup.ts');
const { typedErrorsByPath } = await import('../src/control/ografForm.ts');
const { slotAddress } = await import('../src/control/playoutSlots.ts');
const { serverCueOffRefusal, serverCueAdapterMismatch, takeBlockerFor, directBlocker, stepBlocker } = await import('../src/control/takeBlockers.ts');
const { serverFileReferences } = await import('../src/control/bridgeWatch.ts');
const { serverCueLive, serverLayers } = await import('../src/control/serverPlayout.ts');
const { folderAir, folderAirWords } = await import('../src/control/folderAir.ts');
const { createServerPlayoutStore } = await import('../src/control/serverPlayoutStore.ts');

const SERVER = 'http://gfx:8080';
const SETTINGS = { ...PLAYOUT_DEFAULTS, agentUrl: 'http://127.0.0.1:7357', agentToken: 'fixture-token', ograf: { baseUrl: SERVER } };
const manifest = (extra = {}) => ({
  $schema: 'https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json',
  id: 'strap', name: 'Strap', main: 'strap.mjs', supportsRealTime: true, supportsNonRealTime: false, stepCount: 1,
  schema: { type: 'object', properties: { name: { type: 'string', title: 'Name', default: 'Ada' }, runs: { type: 'integer', title: 'Runs', default: 3 } } },
  ...extra,
});
const place = (layer, rendererId = 'studio-a') => ({ rendererId, renderTarget: { layerId: String(layer) }, rendererName: 'Studio A', targetName: `Layer ${layer}` });
const item = (id, layer, extra = {}) => ({ id, adapter: 'ograf', kind: 'template', name: id, layer: OGRAF_NO_LAYER, ograf: { ...place(layer), manifest: manifest({ id, ...extra }) } });
const cue = (id, sourceId, extra = {}) => ({ id, sourceId, source: 'ograf', label: id, values: {}, ...extra });
const addressOf = (i) => slotAddress(itemSlot(SETTINGS, i));

function withStorage(run) {
  const old = globalThis.localStorage;
  const stored = new Map();
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };
  try { return run(stored); } finally { globalThis.localStorage = old; }
}

// ── The record ───────────────────────────────────────────────────────────────────────────────

const PRODUCTION = (extra = {}) => ({ id: 'p1', name: 'P', createdAt: 1, updatedAt: 1, graphics: [], cues: [], ...extra });
const seeded = (stored, show) => stored.set('spx-gfx-shows', JSON.stringify([show]));
const readBack = () => shows.loadShows().find((s) => s.id === 'p1');

test('adding a graphic makes its item and a cue with typed defaults; again, one more cue on the same item', () => withStorage((stored) => {
  seeded(stored, PRODUCTION());
  const first = shows.addOgrafGraphic('p1', { id: 'strap', name: 'Strap', manifest: manifest(), place: place(2) });
  assert.equal(first.error, null);
  const show = readBack();
  assert.equal(show.playoutItems.length, 1);
  const [added] = show.playoutItems;
  assert.deepEqual({ ...added, id: 'x', ograf: { ...added.ograf, manifest: 'm' } }, { id: 'x', adapter: 'ograf', kind: 'template', name: 'strap', layer: OGRAF_NO_LAYER, ograf: { ...place(2), manifest: 'm' } });
  assert.equal(show.cues[0].source, 'ograf');
  assert.deepEqual(show.cues[0].typed.values, { name: 'Ada', runs: 3 }, 'real JSON types, from the manifest');
  assert.equal(ografPlaceName(added), 'Studio A · Layer 2');

  shows.setCueTypedValues('p1', show.cues[0].id, () => ({ name: 'Grace', runs: 7 }));
  const wider = manifest({ schema: { type: 'object', properties: { name: { type: 'string' }, team: { type: 'string', default: 'Home' } } } });
  const second = shows.addOgrafGraphic('p1', { id: 'strap', name: 'Strap', manifest: wider, place: place(9) });
  assert.equal(second.error, null);
  const after = readBack();
  assert.equal(after.playoutItems.length, 1);
  assert.equal(after.cues.length, 2);
  assert.deepEqual(after.playoutItems[0].ograf.renderTarget, { layerId: '2' }, 'the item keeps its place');
  assert.deepEqual(after.cues.find((c) => c.id === show.cues[0].id).typed.values, { name: 'Grace', team: 'Home' }, 'a value whose field still exists is kept');
}));

test('a value left out on purpose stays out, on the same definition and on a newer one', () => withStorage((stored) => {
  seeded(stored, PRODUCTION());
  shows.addOgrafGraphic('p1', { id: 'strap', manifest: manifest() });
  const [first] = readBack().cues;
  shows.setCueTypedValues('p1', first.id, () => ({ name: 'Grace' }));
  shows.addOgrafGraphic('p1', { id: 'strap', manifest: manifest() });
  const values = () => readBack().cues.find((c) => c.id === first.id).typed.values;
  assert.deepEqual(values(), { name: 'Grace' });
  const wider = manifest();
  wider.schema.properties.team = { type: 'string', default: 'Home' };
  assert.equal(shows.setOgrafManifest('p1', readBack().playoutItems[0].id, wider).error, null);
  assert.deepEqual(values(), { name: 'Grace', team: 'Home' });
}));

test('a graphic that cannot be cued is not added, with the reason; a place needs a render target', () => withStorage((stored) => {
  seeded(stored, PRODUCTION());
  const add = (m) => shows.addOgrafGraphic('p1', { id: 'strap', manifest: m }).error;
  assert.match(add(manifest({ supportsRealTime: false })), /not for live use/);
  assert.match(add(manifest({ description: 'x'.repeat(70_000) })), /larger than 64 KB/);
  assert.match(add(null), /cannot be read/);
  assert.equal(readBack().cues.length, 0);
  assert.equal(add(manifest()), null, 'and one with no place is added, to choose it in the rundown');
  const [added] = readBack().playoutItems;
  assert.equal(serverCueOffRefusal(readBack().cues[0], false, false, added), 'Choose where this plays.');
  assert.equal(shows.setOgrafPlace('p1', added.id, { ...place(1), renderTarget: {} }, null).error, 'Choose where this plays.');
  assert.equal(shows.setOgrafPlace('p1', added.id, place(1), 'Take Strap off first.').error, 'Take Strap off first.');
  assert.equal(readBack().playoutItems[0].ograf.rendererId, undefined);
  assert.equal(shows.setOgrafPlace('p1', added.id, place(1), null).error, null);
  assert.equal(ografPlaceName(readBack().playoutItems[0]), 'Studio A · Layer 1');
}));

test('the settings keep the server in this browser, and drop one with no address', () => withStorage(() => {
  savePlayoutSettings({ ograf: { baseUrl: ` ${SERVER} `, rendererId: 'studio-a' } });
  assert.deepEqual(loadPlayoutSettings().ograf, { baseUrl: SERVER, rendererId: 'studio-a' });
  savePlayoutSettings({ ograf: { baseUrl: ' ' } });
  assert.equal(loadPlayoutSettings().ograf, undefined);
}));

test('a place has one address whatever order its keys are in, and two places never share one', () => {
  const at = (renderTarget) => slotAddress({ adapter: 'ograf', rendererId: 'r', renderTarget });
  assert.equal(at({ a: 1, b: 'x' }), at({ b: 'x', a: 1 }));
  assert.notEqual(at({ a: 1 }), at({ a: '1' }));
  assert.notEqual(at({ a: 'x b="y"' }), at({ a: 'x', b: 'y' }));
});

// ── AC-1: nothing of an OGraf cue goes to CasparCG ───────────────────────────────────────────

const strap = item('strap', 1);
const board = item('board', 2, { stepCount: 5 });
const contextOf = (cues, items, extra = {}) => ({
  cues, items, folders: [], members: new Map(), places: new Map(), ownership: { onAir: {}, sequences: {} },
  settings: SETTINGS, ability: null, casparOn: false, bridgeDown: false,
  itemOf: (c) => shows.playoutItemOf({ playoutItems: items }, c), graphicOf: () => null,
  slots: { itemSlot, folderSlot: () => ({ adapter: 'casparcg', channel: 1, layer: 10 }) }, ...extra,
});

test('AC-1: the five places that take an unknown adapter for CasparCG name OGraf', async () => {
  const c = cue('c', 'strap');
  const caspar = { id: 't', kind: 'template', name: 'T', layer: 20 };
  assert.equal(cueKind(c), 'server');
  assert.equal(casparRouted(strap), false);
  assert.equal(casparRouted({ adapter: 'later' }), false, 'nor is a system this build does not know');
  // 1 itemSlot: the renderer's own place, and one that names none where none is chosen.
  assert.deepEqual(itemSlot(SETTINGS, strap), { adapter: 'ograf', rendererId: 'studio-a', renderTarget: { layerId: '1' } });
  assert.deepEqual(itemSlot(SETTINGS, { ...strap, ograf: { manifest: manifest() } }), { adapter: 'ograf', rendererId: '', renderTarget: {} });
  // 2 serverCueOffRefusal: the same answer whichever server the production uses.
  for (const [casparOn, vmixOn] of [[false, false], [true, false], [false, true]]) {
    assert.equal(serverCueOffRefusal(c, casparOn, vmixOn, strap), null);
    assert.match(serverCueOffRefusal(c, casparOn, vmixOn, strap, true, false), /Connect an OGraf server/);
    assert.match(serverCueOffRefusal(c, casparOn, vmixOn, null), /was removed/, 'never CasparCG’s, even with its item gone');
  }
  // 3 serverFileReferences: no file either server is asked to list.
  for (const vmix of [false, true]) assert.deepEqual(serverFileReferences([c, cue('d', 'gone')], [strap], vmix).refs, []);
  // 4 the send: this road refuses the slot before it asks anything.
  let asked = 0;
  const fetchWas = globalThis.fetch;
  globalThis.fetch = async () => { asked += 1; throw new Error('sent'); };
  try {
    assert.equal((await act(SETTINGS, { verb: 'out', slot: itemSlot(SETTINGS, strap) })).state, 'config');
  } finally { globalThis.fetch = fetchWas; }
  assert.equal(asked, 0);
  // 5 productionPlayoutSystem: a production of OGraf cues only keeps the system it had.
  const only = PRODUCTION({ playoutItems: [strap], cues: [c] });
  assert.equal(shows.productionPlayoutSystem(only, false, null), shows.productionPlayoutSystem(PRODUCTION(), false, null));
  assert.notEqual(shows.productionPlayoutSystem(PRODUCTION({ playoutItems: [caspar], cues: [{ ...cue('t1', 't'), source: 'playout' }] }), false, null), shows.productionPlayoutSystem(only, false, null));
  // A cue and an item that disagree about the server are neither's.
  assert.equal(shows.playoutItemOf({ playoutItems: [strap] }, { ...c, source: 'playout' }), null);
  assert.equal(shows.playoutItemOf({ playoutItems: [caspar] }, cue('c', 't')), null);
  assert.equal(sourceMatches(c, strap), true);
});

test('AC-1: a `source` this build does not know sends nothing by any road, and saving keeps it', () => withStorage((stored) => {
  const later = { ...cue('c', 'x'), source: 'later-system', later: { deep: [1, { b: 2 }] } };
  const laterItem = { id: 'x', adapter: 'later-system', kind: 'template', name: 'strap', layer: OGRAF_NO_LAYER, place: { any: 'thing' } };
  const show = PRODUCTION({ playoutItems: [laterItem], cues: [later, { ...cue('m', 'm1'), source: 'playout' }] });
  assert.equal(isServerCue(later), false);
  assert.equal(shows.playoutItemOf(show, later), null, 'no item, so no server verb, All out or panel press has anything to send');
  const ctx = contextOf(show.cues, show.playoutItems, { casparOn: true });
  assert.ok(takeBlockerFor(later, ctx));
  assert.ok(directBlocker(later, ctx, SETTINGS));
  assert.ok(stepBlocker(later, ctx));
  assert.deepEqual(serverFileReferences([later], [laterItem], false).refs, []);
  seeded(stored, show);
  assert.equal(shows.updateShowCueChecked('p1', 'm', { label: 'M2' }).error ?? null, null);
  const kept = readBack();
  assert.equal(kept.cues.find((c) => c.id === 'm').label, 'M2');
  assert.deepEqual(kept.cues.find((c) => c.id === 'c'), later);
  assert.deepEqual(kept.playoutItems[0], laterItem);
}));

test('a Take does not wait for CasparCG or vMix, and is refused with the reason when it cannot go', () => {
  const c = cue('c', 'strap');
  const ctx = contextOf([c], [strap], { bridgeDown: true, bridgeAnswers: true });
  assert.equal(takeBlockerFor(c, ctx), null);
  assert.equal(stepBlocker(c, ctx), null);
  assert.equal(directBlocker(c, ctx, SETTINGS), null);
  assert.equal(answersForItself(c, ctx.itemOf), true);
  assert.equal(serverCueAdapterMismatch(c, { ...ctx, vmixOn: true }), null, 'it plays beside vMix too');
  assert.match(takeBlockerFor(c, { ...ctx, ografOn: false }), /Connect an OGraf server/);
  const wrong = cue('w', 'strap', { typed: { ...typedOf(strap), values: { name: 4 } } });
  assert.ok(takeBlockerFor(wrong, ctx), 'data that does not fit is refused before anything goes');
  assert.ok(directBlocker(wrong, ctx, SETTINGS));
});

function typedOf(i) {
  return withStorage((stored) => {
    seeded(stored, PRODUCTION());
    shows.addOgrafGraphic('p1', { id: i.name, manifest: i.ograf.manifest });
    return readBack().cues[0].typed;
  });
}

test('an All-together folder with two cues on one place names the place', () => {
  const folder = { id: 'f', name: 'F', mode: 'together' };
  const other = { ...item('other', 1) };
  const cues = [cue('a', 'strap', { folderId: 'f' }), cue('b', 'other', { folderId: 'f' })];
  const ctx = contextOf(cues, [strap, other], { folders: [folder], members: new Map([['f', cues]]) });
  assert.match(takeBlockerFor(folder, ctx), /both play on Studio A · Layer 1.*another place/);
  assert.equal(takeBlockerFor(folder, { ...ctx, items: [strap, board], cues: [cues[0], cue('b', 'board', { folderId: 'f' })], members: new Map([['f', [cues[0], cue('b', 'board', { folderId: 'f' })]]]), itemOf: (c) => (c.sourceId === 'strap' ? strap : board) }), null);
});

// ── A modelled Bridge and its server ─────────────────────────────────────────────────────────

/** What one server holds, and what the Bridge remembers of its own takes. `fault` answers the next
 *  act of a verb its way: refused, uncertain (done), lost (not done), cleared, loaded. */
function model() {
  const m = { showing: new Set(), places: new Map(), mine: new Map(), session: 's1', n: 0, fault: {}, down: false, sent: [], hold: null };
  const at = (slot) => slotAddress(slot);
  const ok = (extra = {}) => ({ state: 'ok', detail: 'Connected.', session: m.session, ...extra });
  const fail = (extra = {}) => ({ state: 'server', detail: 'The renderer said no.', session: m.session, ograf: {}, ...extra });
  m.act = async (_settings, server, action, stopped) => {
    if (m.health) await m.health(action);
    const why = stopped();
    if (why) return { state: 'config', detail: why };
    const address = at(action.slot);
    m.sent.push({ verb: action.verb, address, server, action });
    if (m.hold) await m.hold(action);
    const fault = m.fault[action.verb];
    if (fault === 'refused') return fail();
    if (fault === 'lost') return fail({ uncertain: true });
    if (fault === 'unloaded') return fail({ uncertain: true, ograf: { unloaded: true } });
    const held = m.mine.get(address);
    const wrong = action.expectedInstance && held && held.instance !== action.expectedInstance;
    let answer;
    if (action.verb === 'take') {
      m.places.delete(address); m.mine.delete(address); m.showing.delete(address);
      if (fault === 'cleared') return fail({ ograf: { cleared: true } });
      const instance = `i${++m.n}`;
      // The Bridge's id for its take is never the server's id for the graphic.
      m.places.set(address, { graphic: action.item.name, graphicInstanceId: `gi-${instance}` });
      m.showing.add(address);
      m.mine.set(address, { instance, slot: action.slot, graphic: action.item.name, cueId: action.cueId, ...(m.steps ? { step: 0 } : {}), ...(fault === 'loaded' ? { unconfirmed: true } : {}) });
      if (fault === 'loaded') return fail({ instance, ograf: { cleared: true, loaded: true } });
      answer = ok({ instance, ograf: m.steps ? { step: 0 } : {} });
    } else if (action.verb === 'clear') {
      if (m.gone?.has(address)) return fail({ ograf: { notFound: true } });
      m.showing.delete(address);
      m.places.delete(address); m.mine.delete(address);
      answer = ok({ ograf: {} });
    } else if (action.verb === 'out') {
      if (wrong) return fail({ ograf: { notFound: true } });
      // A graphic taken off can stay loaded, and this one does.
      const there = m.places.get(address);
      if (held) held.stopped = true;
      if (held || there?.graphic === action.item.name) m.showing.delete(address);
      answer = ok({ ograf: {} });
    } else {
      if (!held || wrong) return fail({ ograf: { notFound: true } });
      if (action.verb === 'next' && m.steps) {
        held.step += 1;
        if (held.step >= m.steps) { held.ended = true; answer = ok({ ograf: { ended: true } }); } else answer = ok({ ograf: { step: held.step } });
      } else answer = ok({ ograf: {} });
    }
    return fault === 'uncertain' ? fail({ uncertain: true }) : answer;
  };
  m.restart = () => { m.mine.clear(); m.session = `s${++m.n}`; };
  m.read = (slots, unread = new Set()) => m.down ? { server: SERVER, slots, places: null } : {
    server: SERVER, slots, session: m.session,
    // Every place asked for, then every other where this Bridge still holds a take.
    places: [...slots, ...[...m.mine].filter(([address]) => !slots.some((s) => at(s) === address)).map(([, held]) => held.slot)].map((slot) => {
      const address = at(slot);
      if (m.gone?.has(address)) return { slot, read: true, graphics: [] };
      if (unread.has(address)) return { slot, read: false };
      const there = m.places.get(address);
      const held = m.mine.get(address);
      const alive = held && there?.graphicInstanceId === `gi-${held.instance}`;
      return { slot, read: true, graphics: there ? [there] : [], ...(alive ? { ...held, slot } : {}) };
    }),
  };
  return m;
}

function rig({ cues, items, settings = SETTINGS, bridge = model(), showId = 'p1' }) {
  const store = createServerPlayoutStore();
  const r = { store, bridge, cues, items, now: 1000, settings, wakes: 0 };
  const io = {
    act: (...a) => bridge.act(...a), alive: () => true, loadSettings: () => r.settings, now: () => r.now,
    wake: () => { r.wakes += 1; }, flush: async () => {}, dataOf: ografDataOf,
  };
  r.press = (verb, id, extra = {}) => {
    const c = r.cues.find((x) => x.id === id);
    const i = r.items.find((x) => x.id === c.sourceId);
    return runOgrafVerb(store, io, { showId, cue: c, item: i, verb, label: verb, blocked: null, ...extra });
  };
  r.allOut = () => clearOgraf(store, io, r.items);
  r.own = () => store.ownership.get();
  r.ask = () => {
    const slots = ografPlacesToRead(r.own(), r.items, r.settings.ograf?.baseUrl).map((p) => p.slot);
    return { asked: r.own().ograf, slots };
  };
  r.fold = ({ asked }, reading) => store.apply((parts) => applyOgrafReading(parts, reading, { showId, cues: r.cues, items: r.items, now: r.now, asked }));
  r.read = (unread) => { const q = r.ask(); r.fold(q, bridge.read(q.slots, unread)); };
  /** Each cue's words, for the cues that are up. */
  r.up = () => Object.fromEntries(r.cues.flatMap((c) => {
    const i = r.items.find((x) => x.id === c.sourceId) ?? null;
    return serverCueLive(r.own().onAir, i, c) ? [[c.id, ografAirWords(r.own().onAir[i.id], i)]] : [];
  }));
  /** A page opened again on the same Bridge. */
  r.reload = () => rig({ cues: r.cues, items: r.items, settings: r.settings, bridge, showId });
  return r;
}

const ONE = () => ({ cues: [cue('a', 'strap'), cue('b', 'other'), cue('q', 'board')], items: [strap, item('other', 1), board] });
const verbsSent = (r) => r.bridge.sent.map((s) => s.verb);

// ── AC-3: every row of the on-air table ──────────────────────────────────────────────────────

test('AC-3 Take: ON AIR, and the other cue on that place leaves; after a page reload it is ON AIR again', async () => {
  const r = rig(ONE());
  const taken = await r.press('take', 'a');
  assert.equal(taken.ok, true);
  assert.equal(taken.note, '✓ take: a on Studio A · Layer 1');
  assert.deepEqual(r.bridge.sent[0].action, { verb: 'take', slot: itemSlot(SETTINGS, strap), item: { kind: 'template', name: 'strap' }, data: { name: 'Ada', runs: 3 }, cueId: ografCueIdentity('p1', 'a', 'strap') });
  assert.deepEqual(r.up(), { a: 'ON AIR' });
  await r.press('take', 'b');
  assert.deepEqual(r.up(), { b: 'ON AIR' });
  r.read();
  assert.deepEqual(r.up(), { b: 'ON AIR' });
  const again = r.reload();
  again.read();
  assert.deepEqual(again.up(), { b: 'ON AIR' });
  await again.press('out', 'b');
  assert.deepEqual(again.up(), {});
});

test('AC-3 a Take that fails: refused before the clear nothing changes; after it both leave; loaded says so', async () => {
  const r = rig(ONE());
  await r.press('take', 'a');
  r.bridge.fault.take = 'refused';
  const refused = await r.press('take', 'b');
  assert.equal(refused.ok, false);
  assert.match(refused.note, /The renderer said no/);
  assert.deepEqual(r.up(), { a: 'ON AIR' });
  r.bridge.fault.take = 'loaded';
  const loaded = await r.press('take', 'b');
  assert.match(loaded.note, /loaded and may be on air: The renderer said no/);
  assert.deepEqual(r.up(), { b: 'Loaded, may be on air' });
  r.read();
  assert.deepEqual(r.up(), { b: 'Loaded, may be on air' }, 'as the Bridge says it too');
  const reloaded = r.reload();
  reloaded.read();
  assert.deepEqual(reloaded.up(), { b: 'Loaded, may be on air' });
  r.bridge.fault.take = 'cleared';
  await r.press('take', 'a');
  assert.deepEqual(r.up(), {});
  assert.equal(ografMayBeUp(r.own()), false);
});

test('AC-3 a Take with no clear answer: both cues are not confirmed, nothing is sent again, and a reading settles it', async () => {
  for (const [fault, settled] of [['uncertain', { b: 'ON AIR' }], ['lost', { a: 'ON AIR' }]]) {
    const r = rig(ONE());
    await r.press('take', 'a');
    r.bridge.fault.take = fault;
    const said = await r.press('take', 'b');
    assert.equal(said.uncertain, true);
    assert.match(said.note, /sent but not confirmed/);
    assert.deepEqual(r.up(), { a: 'Not confirmed', b: 'Not confirmed' });
    assert.deepEqual(verbsSent(r), ['take', 'take']);
    r.bridge.fault = {};
    r.read();
    assert.deepEqual(r.up(), settled);
    assert.equal(r.bridge.sent.length, 2, 'a reading sends nothing');
  }
});

test('a Take that fails at the clear was never on its way: only what was there is in doubt', async () => {
  const r = rig(ONE());
  r.bridge.fault.take = 'unloaded';
  const said = await r.press('take', 'q');
  assert.match(said.note, /sent but not confirmed/);
  assert.deepEqual(r.up(), {});
  // A place typed in wrong answers so every time and can never be read: it is chosen again at once.
  r.read(new Set([addressOf(board)]));
  assert.equal(ografMoveRefusal(r.own(), board, r.cues), null);
  assert.equal(ografServerRefusal(r.own(), r.cues), null);

  r.bridge.fault = {};
  await r.press('take', 'a');
  r.bridge.fault.take = 'unloaded';
  await r.press('take', 'b');
  assert.deepEqual(r.up(), { a: 'Not confirmed' });
  assert.match(ografMoveRefusal(r.own(), strap, r.cues), /off first/);
  r.read();
  assert.deepEqual(r.up(), { a: 'ON AIR' });
});

test('a Take that fails at the clear where a graphic was just lost leaves All out able to reach it', async () => {
  const r = rig(ONE());
  await r.press('take', 'a');
  r.bridge.gone = new Set([addressOf(strap)]);
  r.read();
  assert.deepEqual(r.up(), {});
  // The renderer is back with its graphic, and no reading has seen it yet.
  r.bridge.gone = null;
  r.bridge.fault.take = 'unloaded';
  await r.press('take', 'b');
  assert.equal(ografAllOutOffered(r.own(), r.items), true);
  await r.allOut();
  assert.equal(r.bridge.sent.at(-1).verb, 'clear');
});

test('an unanswered clear does not keep All out lit for good once its cue has left the rundown', async () => {
  const r = rig({ cues: [cue('a', 'strap')], items: [strap] });
  await r.press('take', 'a');
  r.bridge.fault.clear = 'lost';
  await r.allOut();
  r.bridge.places.clear(); r.bridge.mine.clear();
  r.cues = []; r.items = [];
  r.read();
  assert.equal(ografAllOutOffered(r.own(), r.items), true);
  r.now += OGRAF_UNSURE_MS;
  r.read();
  assert.equal(ografAllOutOffered(r.own(), r.items), false);
});

test('an unanswered clear on a place that cannot be read holds its graphic there for 30 s, not for good', async () => {
  const r = rig(ONE());
  const unread = new Set([addressOf(strap)]);
  r.read(unread);
  r.bridge.fault.clear = 'lost';
  await r.allOut();
  r.read(unread);
  assert.match(ografMoveRefusal(r.own(), strap, r.cues), /last press is settled/);
  r.now += OGRAF_UNSURE_MS;
  r.read(unread);
  assert.equal(ografMoveRefusal(r.own(), strap, r.cues), null);
  assert.equal(ografAllOutOffered(r.own(), r.items), true, 'All out still clears it');
});

test('AC-3 a Take of another cue of the same graphic with no clear answer leaves both not confirmed', async () => {
  const r = rig({ cues: [cue('a', 'strap'), cue('a2', 'strap')], items: [strap] });
  await r.press('take', 'a');
  r.bridge.fault.take = 'lost';
  await r.press('take', 'a2');
  assert.deepEqual(r.up(), { a: 'Not confirmed', a2: 'Not confirmed' });
  r.bridge.fault = {};
  await r.press('out', 'a');
  assert.deepEqual(r.up(), {});
});

test('AC-3 Update stays ON AIR and goes only to the instance taken; Next steps, and past the last step it leaves', async () => {
  const r = rig(ONE());
  r.bridge.steps = 5;
  await r.press('take', 'q');
  assert.deepEqual(r.up(), { q: 'Step 1 of 5' });
  assert.equal((await r.press('update', 'q')).ok, true);
  assert.deepEqual({ ...r.bridge.sent.at(-1).action, data: undefined }, { verb: 'update', slot: itemSlot(SETTINGS, board), data: undefined, expectedInstance: 'i1' });
  await r.press('next', 'q');
  assert.deepEqual(r.up(), { q: 'Step 2 of 5' });
  const reloaded = r.reload();
  reloaded.read();
  assert.deepEqual(reloaded.up(), { q: 'Step 2 of 5' });
  for (let i = 0; i < 4; i += 1) await r.press('next', 'q');
  assert.deepEqual(r.up(), {});
  r.read();
  assert.deepEqual(r.up(), {}, 'ended, though the server still lists it');
  const sent = r.bridge.sent.length;
  assert.equal((await r.press('next', 'q')).ok, false);
  assert.equal((await r.press('update', 'q')).note, 'update was not sent: This graphic is no longer on the server.');
  assert.equal(r.bridge.sent.length, sent);
});

test('AC-3 with no step number, only a Next pressed on the last step ends it; else the step is unknown', async () => {
  const r = rig(ONE());
  await r.press('take', 'q');
  assert.deepEqual(r.up(), { q: 'ON AIR, step unknown' });
  await r.press('next', 'q');
  assert.deepEqual(r.up(), { q: 'ON AIR, step unknown' });
  // The step is known to be the last, and the answer to Next names none.
  r.store.apply((parts) => ({ ...parts, ownership: { ...parts.ownership, onAir: { board: { ...parts.ownership.onAir.board, ograf: { ...parts.ownership.onAir.board.ograf, step: 4 } } } } }));
  await r.press('next', 'q');
  assert.deepEqual(r.up(), {});
});

test('AC-3 a graphic with no steps says Taken, also after a reload; Next is for a graphic with more to show', async () => {
  const fire = item('fire', 3, { stepCount: 0 });
  const free = item('free', 4, { stepCount: -1 });
  const r = rig({ cues: [cue('f', 'fire'), cue('e', 'free'), cue('a', 'strap')], items: [fire, free, strap] });
  for (const id of ['f', 'e', 'a']) await r.press('take', id);
  assert.deepEqual(r.up(), { f: 'Taken', e: 'ON AIR, step unknown', a: 'ON AIR' });
  const again = r.reload();
  again.read();
  assert.deepEqual(again.up(), { f: 'Taken', e: 'ON AIR, step unknown', a: 'ON AIR' });
  const moves = (i) => ografNextMoves(again.own().onAir[i.id], i);
  assert.deepEqual([fire, free, strap].map(moves), [false, true, false]);
});

test('AC-3 an uncertain Next or Out is not confirmed, and Out still goes', async () => {
  for (const verb of ['next', 'out']) {
    const r = rig(ONE());
    r.bridge.steps = 5;
    await r.press('take', 'q');
    r.bridge.fault[verb] = 'lost';
    await r.press(verb, 'q');
    assert.deepEqual(r.up(), { q: 'Not confirmed' });
    r.bridge.fault = {};
    assert.equal((await r.press('out', 'q')).ok, true);
    assert.deepEqual(r.up(), {});
  }
});

test('AC-3 a renderer closed, reloaded or taken by another controller: the cue leaves at the next reading', async () => {
  for (const change of [(p, a) => p.delete(a), (p, a) => p.set(a, { graphic: 'someone-else', graphicInstanceId: 'z' }), (p, a) => p.set(a, { graphicInstanceId: 'z' })]) {
    const r = rig(ONE());
    await r.press('take', 'a');
    change(r.bridge.places, addressOf(strap));
    r.read();
    assert.deepEqual(r.up(), {});
    assert.equal(ografMayBeUp(r.own()), false);
  }
});

test('AC-3 the Bridge restarted: loaded, may be on air, until Take, Out or All out; its page may be a new one', async () => {
  for (const reload of [false, true]) for (const end of ['take', 'out', 'all']) {
    const first = rig(ONE());
    await first.press('take', 'a');
    first.bridge.restart();
    const r = reload ? first.reload() : first;
    r.read();
    assert.deepEqual(r.up(), { a: 'Loaded, may be on air' });
    const before = r.bridge.sent.length;
    assert.equal((await r.press('update', 'a')).ok, false);
    assert.equal((await r.press('next', 'a')).ok, false);
    assert.equal(r.bridge.sent.length, before, 'neither goes to an instance this Bridge did not load');
    if (end === 'all') assert.deepEqual(await r.allOut(), []);
    else assert.equal((await r.press(end, 'a')).ok, true);
    assert.deepEqual(r.up(), end === 'take' ? { a: 'ON AIR' } : {});
  }
});

test('AC-3 a server that names no graphic, after a Bridge restart: the cue stands as loaded', async () => {
  const r = rig(ONE());
  await r.press('take', 'a');
  r.bridge.restart();
  r.bridge.places.set(addressOf(strap), { graphicInstanceId: 'gi-i1' });
  r.read();
  assert.deepEqual(r.up(), { a: 'Loaded, may be on air' });
});

test('AC-3 after both restarted, a graphic with several cues has each as the one that may be up', async () => {
  const both = { cues: [cue('a', 'strap'), cue('a2', 'strap')], items: [strap] };
  const first = rig(both);
  await first.press('take', 'a2');
  first.bridge.restart();
  const r = first.reload();
  r.read();
  assert.deepEqual(r.up(), { a: 'Loaded, may be on air', a2: 'Loaded, may be on air' });
  await r.press('out', 'a2');
  assert.deepEqual(r.up(), {});
});

test('AC-3 a reading asked for before a press, or during one, says nothing about that place', async () => {
  const r = rig(ONE());
  const early = r.ask();
  const old = r.bridge.read(early.slots);
  await r.press('take', 'a');
  r.fold(early, old);
  assert.deepEqual(r.up(), { a: 'ON AIR' });
  const between = r.ask();
  const there = r.bridge.read(between.slots);
  let let_go;
  r.bridge.hold = () => new Promise((resolve) => { let_go = resolve; });
  const out = r.press('out', 'a');
  r.fold(between, there);
  const during = r.ask();
  r.bridge.hold = null;
  let_go();
  await out;
  r.fold(during, there);
  assert.deepEqual(r.up(), {});
  r.read();
  assert.deepEqual(r.up(), {});
});

test('AC-3 answers that come back out of order: the newest press stands', async () => {
  const r = rig(ONE());
  const holds = [];
  r.bridge.hold = () => new Promise((resolve) => holds.push(resolve));
  const first = r.press('take', 'a');
  const second = r.press('take', 'b');
  holds[1]();
  await second;
  holds[0]();
  await first;
  assert.deepEqual(r.up(), { b: 'ON AIR' });
  assert.equal(r.own().ograf[addressOf(strap)].out, 0);
});

test('AC-3 a failed reading keeps the last known state, whole or for one place', async () => {
  const r = rig(ONE());
  r.bridge.steps = 5;
  await r.press('take', 'a');
  await r.press('take', 'q');
  r.bridge.places.clear();
  r.bridge.down = true;
  r.read();
  assert.deepEqual(r.up(), { a: 'ON AIR', q: 'Step 1 of 5' });
  r.bridge.down = false;
  r.read(new Set([addressOf(board)]));
  assert.deepEqual(r.up(), { q: 'Step 1 of 5' });
  assert.equal(r.bridge.sent.length, 2);
});

test('AC-3 a cue taken in another browser is ON AIR here; another production’s is not, and is never cleared', async () => {
  const r = rig(ONE());
  const elsewhere = r.reload();
  await elsewhere.press('take', 'a');
  r.read();
  assert.deepEqual(r.up(), { a: 'ON AIR' });
  const other = rig({ ...ONE(), bridge: r.bridge, showId: 'p2' });
  await other.press('take', 'a');
  r.read();
  assert.deepEqual(r.up(), {});
  assert.deepEqual(ografClears(r.own(), r.items, SERVER, r.now), [], 'every place was read and none holds anything of this production');
});

test('AC-3 an Update meant for this cue never reaches the graphic another browser put there since', async () => {
  const r = rig(ONE());
  await r.press('take', 'a');
  await r.reload().press('take', 'b');
  const said = await r.press('update', 'a');
  assert.equal(said.note, 'update was not sent: This graphic is no longer on the server.');
});

// ── AC-4: All out, Out, and the place ────────────────────────────────────────────────────────

const FAULTS = {
  'its cue was removed': { apply: (r) => { r.cues = r.cues.filter((c) => c.id !== 'a'); } },
  'the page was reloaded': { page: true },
  'the Bridge was restarted': { apply: (r) => r.bridge.restart() },
  'its Take was not confirmed': { take: 'uncertain' },
  'readings fail': { apply: (r) => { r.bridge.down = true; } },
};

test('AC-4 All out clears the live place once and no other, with each fault and with each two of them', async () => {
  const names = Object.keys(FAULTS);
  for (const [i, one] of names.entries()) for (const two of names.slice(i)) {
    const pair = new Set([one, two]);
    const what = [...pair].join(', and ');
    let r = rig(ONE());
    // Another controller's graphic, on a place the rundown uses, is not this production's to clear.
    r.bridge.places.set(addressOf(board), { graphic: 'someone-else', graphicInstanceId: 'z' });
    // And one on a place the rundown does not name is never touched.
    r.bridge.places.set(addressOf(item('x', 8)), { graphic: 'someone-else', graphicInstanceId: 'y' });
    r.read();
    for (const name of pair) if (FAULTS[name].take) r.bridge.fault.take = FAULTS[name].take;
    await r.press('take', 'a');
    r.bridge.fault = {};
    for (const name of pair) FAULTS[name].apply?.(r);
    if (pair.has('the page was reloaded')) r = r.reload();
    r.read();
    const before = r.bridge.sent.length;
    assert.deepEqual(await r.allOut(), [], what);
    const cleared = r.bridge.sent.slice(before);
    const unread = pair.has('readings fail');
    assert.deepEqual(cleared.map((s) => [s.verb, s.address]), unread
      // Nothing could say these are empty, so every place the rundown names is cleared, each once.
      ? [['clear', addressOf(strap)], ['clear', addressOf(board)]]
      : [['clear', addressOf(strap)]], what);
    assert.equal(r.bridge.showing.size, 0, what);
    assert.equal(r.bridge.places.has(addressOf(strap)), false, what);
    assert.equal(r.bridge.places.has(addressOf(item('x', 8))), true, what);
    assert.deepEqual(r.up(), {}, what);
  }
});

test('AC-4 with the cue removed and both the page and the Bridge started again, its graphic is still found', async () => {
  const first = rig({ cues: [cue('a', 'strap'), cue('q', 'board')], items: [strap, board] });
  await first.press('take', 'a');
  first.cues = first.cues.filter((c) => c.id !== 'a');
  const reloaded = first.reload();
  reloaded.read();
  assert.deepEqual(reloaded.up(), {});
  assert.equal(ografMayBeUp(reloaded.own()), true, 'All out is lit');
  assert.match(ografServerRefusal(reloaded.own(), reloaded.cues), /All out first/);
  first.bridge.restart();
  const r = first.reload();
  r.read();
  await r.allOut();
  assert.equal(r.bridge.places.size, 0);
});

test('AC-4 All out clears a place whose Take is still out, or was not confirmed, though a reading finds it empty', async () => {
  const r = rig(ONE());
  r.read();
  let go;
  r.bridge.hold = (action) => (action.verb === 'take' ? new Promise((resolve) => { go = resolve; }) : undefined);
  const take = r.press('take', 'a');
  assert.deepEqual(ografClears(r.own(), r.items, SERVER, r.now).map((c) => slotAddress(c.slot)), [addressOf(strap)]);
  go();
  await take;
  await r.press('out', 'a');
  r.bridge.hold = null;
  r.bridge.fault.take = 'lost';
  await r.press('take', 'a');
  r.read();
  assert.deepEqual(r.up(), {}, 'nothing is there');
  assert.equal(ografClears(r.own(), r.items, SERVER, r.now).length, 1, 'and it may still land');
  assert.match(ografMoveRefusal(r.own(), strap, r.cues, r.now), /All out/, 'so its place and the server stay');
  assert.match(ografServerRefusal(r.own(), r.cues, r.now), /All out/);
  r.now += OGRAF_UNSURE_MS;
  r.read();
  assert.deepEqual(ografClears(r.own(), r.items, SERVER, r.now), []);
  assert.equal(ografMoveRefusal(r.own(), strap, r.cues, r.now), null);
  assert.equal(ografServerRefusal(r.own(), r.cues, r.now), null);
});

test('AC-4 the clears go together, a renderer that never answers holds none of them, and one that fails is named', async () => {
  const third = item('third', 3);
  const r = rig({ cues: [cue('a', 'strap'), cue('q', 'board'), cue('t', 'third')], items: [strap, board, third] });
  for (const id of ['a', 'q', 't']) await r.press('take', id);
  r.bridge.sent.length = 0;
  r.bridge.hold = (action) => (slotAddress(action.slot) === addressOf(strap) ? new Promise(() => {}) : undefined);
  void r.allOut();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(r.bridge.sent.map((s) => s.verb), ['clear', 'clear', 'clear']);
  assert.deepEqual(r.up(), { a: 'ON AIR' });
  const s = rig(ONE());
  s.read();
  await s.press('take', 'a');
  s.bridge.fault.clear = 'lost';
  assert.deepEqual(await s.allOut(), ['Studio A · Layer 1 did not clear: The renderer said no.']);
  assert.deepEqual(s.up(), { a: 'Not confirmed' });
  s.bridge.fault = {};
  assert.deepEqual(await s.allOut(), []);
  assert.deepEqual(s.up(), {});
});

test('AC-4 no clear, Out or Take is ever sent without a whole render target', async () => {
  const none = { ...strap, ograf: { rendererId: 'studio-a', renderTarget: {}, manifest: manifest() } };
  const r = rig({ cues: [cue('a', 'strap')], items: [none] });
  for (const verb of ['take', 'out', 'update', 'next']) assert.equal((await r.press(verb, 'a')).ok, false);
  await r.allOut();
  assert.equal(r.bridge.sent.length, 0);
  for (const verb of ['take', 'out', 'clear']) {
    const said = await actOgraf(SETTINGS, SERVER, { verb, slot: { adapter: 'ograf', rendererId: 'studio-a', renderTarget: {} }, item: { kind: 'template', name: 'strap' } });
    assert.equal(said.state, 'config');
  }
});

test('AC-4 the place and the server do not change while a cue is up or not confirmed; Out goes where it was taken', async () => {
  const r = rig(ONE());
  assert.equal(ografMoveRefusal(r.own(), strap, r.cues), null);
  for (const fault of [undefined, 'uncertain', 'loaded']) {
    r.bridge.fault.take = fault;
    await r.press('take', 'a');
    assert.equal(ografMoveRefusal(r.own(), strap, r.cues), 'Take a off first.');
    assert.equal(ografServerRefusal(r.own(), r.cues), 'Take a off first.');
    assert.equal(ografMoveRefusal(r.own(), board, r.cues), null, 'another graphic’s place may change');
  }
  // Another tab changed both all the same: this page still knows where the cue is.
  r.settings = { ...SETTINGS, ograf: { baseUrl: 'http://elsewhere' } };
  r.items = r.items.map((i) => (i.id === 'strap' ? { ...i, ograf: { ...i.ograf, ...place(7) } } : i));
  await r.press('out', 'a');
  assert.deepEqual([r.bridge.sent.at(-1).server, r.bridge.sent.at(-1).address], [SERVER, addressOf(strap)]);
  assert.equal(ografMoveRefusal(r.own(), r.items[0], r.cues), null);
});

test('a cue whose place changed under it is taken off there before it goes up on the new one', async () => {
  const r = rig(ONE());
  await r.press('take', 'a');
  r.items = r.items.map((i) => (i.id === 'strap' ? { ...i, ograf: { ...i.ograf, ...place(7) } } : i));
  r.bridge.fault.out = 'refused';
  assert.equal((await r.press('take', 'a')).ok, false);
  assert.deepEqual(verbsSent(r), ['take', 'out']);
  r.bridge.fault = {};
  assert.equal((await r.press('take', 'a')).ok, true);
  assert.deepEqual([...r.bridge.showing], [addressOf(r.items[0])]);
});

test('a refused Take and data that does not fit send nothing', async () => {
  const r = rig({ cues: [cue('a', 'strap', { typed: { ...typedOf(strap), values: { name: 'x', runs: 'many' } } })], items: [strap] });
  assert.equal((await r.press('take', 'a', { blocked: 'Because.' })).note, 'take was not sent: Because.');
  assert.equal((await r.press('take', 'a')).ok, false);
  assert.equal(r.bridge.sent.length, 0);
  assert.deepEqual(r.own().onAir, {});
});

// ── The link to the Bridge ───────────────────────────────────────────────────────────────────

function fakeBridge(t, routes, features = ['ograf-cues']) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/health') return Response.json({ agent: 'noacg-bridge', v: MIN_PLAYOUT_V, version: '1', adapters: ['ograf'], features });
    requests.push({ path, body: JSON.parse(options.body), authorization: options.headers.authorization });
    const answer = routes[path];
    if (answer instanceof Error) throw answer;
    return typeof answer === 'string' ? new Response(answer) : Response.json(answer);
  });
  return requests;
}
const TAKE = { verb: 'take', slot: itemSlot(SETTINGS, strap), item: { kind: 'template', name: 'strap' }, data: {} };

test('an action goes once to the OGraf target; every answer that is not clear is unconfirmed', async (t) => {
  const routes = { '/act': { ok: true, v: MIN_PLAYOUT_V, session: 's', generation: 2, instance: 'i', step: 1 } };
  const requests = fakeBridge(t, routes);
  const ok = await actOgraf(SETTINGS, SERVER, TAKE);
  assert.deepEqual([ok.state, ok.instance, ok.session, ok.ograf], ['ok', 'i', 's', { step: 1 }]);
  assert.deepEqual(requests, [{ path: '/act', body: { target: { adapter: 'ograf', baseUrl: SERVER }, action: TAKE }, authorization: 'Bearer fixture-token' }]);
  routes['/act'] = { ok: true, v: MIN_PLAYOUT_V, session: 's', ended: true };
  assert.deepEqual((await actOgraf(SETTINGS, SERVER, { verb: 'next', slot: TAKE.slot })).ograf, { ended: true });
  routes['/act'] = { ok: false, v: MIN_PLAYOUT_V, session: 's', instance: 'i', error: { hop: 'target', code: 'refused', detail: 'No.', cleared: true, loaded: true } };
  const loaded = await actOgraf(SETTINGS, SERVER, TAKE);
  assert.deepEqual([loaded.state, loaded.uncertain, loaded.instance, loaded.ograf], ['server', undefined, 'i', { cleared: true, loaded: true }]);
  const uncertain = (extra) => ({ ok: false, v: MIN_PLAYOUT_V, session: 's', error: { hop: 'target', code: 'uncertain', detail: 'Look.', ...extra } });
  routes['/act'] = uncertain({});
  assert.equal((await actOgraf(SETTINGS, SERVER, TAKE)).ograf.unloaded, true, 'it failed at the clear');
  assert.equal((await actOgraf(SETTINGS, SERVER, { verb: 'out', slot: TAKE.slot })).ograf.unloaded, undefined);
  routes['/act'] = uncertain({ cleared: true });
  assert.equal((await actOgraf(SETTINGS, SERVER, TAKE)).ograf.unloaded, undefined, 'it failed after it');
  routes['/act'] = { ok: false, error: { hop: 'target', code: 'not-found', detail: 'Gone.' } };
  assert.equal((await actOgraf(SETTINGS, SERVER, { verb: 'out', slot: TAKE.slot })).ograf.notFound, true);
  for (const unclear of [new Error('reset'), 'not json', '', { ok: false }, { ok: false, error: { hop: 'target', code: 'uncertain', detail: 'Look.' } }, []]) {
    routes['/act'] = unclear;
    const before = requests.length;
    assert.equal((await actOgraf(SETTINGS, SERVER, TAKE)).uncertain, true, JSON.stringify(unclear));
    assert.equal(requests.length, before + 1, 'and is never sent again');
  }
});

test('a Bridge from before OGraf cues is not given a Take, and still gets Out and a clear', async (t) => {
  const requests = fakeBridge(t, { '/act': { ok: true, v: MIN_PLAYOUT_V, session: 's' } }, ['ograf-types']);
  const said = await actOgraf(SETTINGS, SERVER, TAKE);
  assert.equal(said.state, 'outdated');
  assert.match(said.detail, /^Update NoaCG Bridge/);
  assert.equal(requests.length, 0);
  for (const verb of ['out', 'clear']) assert.equal((await actOgraf(SETTINGS, SERVER, { verb, slot: TAKE.slot })).state, 'ok');
  assert.equal(requests.length, 2);
});

test('a reading asks for the places by name, and one that is not whole is a failed reading', async (t) => {
  const slots = [TAKE.slot, itemSlot(SETTINGS, board)];
  const routes = { '/state': { ok: true, v: MIN_PLAYOUT_V, session: 's', places: [
    { slot: slots[0], generation: 1, read: true, graphics: [{ graphicInstanceId: 'x' }], instance: 'i', graphic: 'strap', cueId: 'c', step: 2, unconfirmed: true },
    { slot: slots[1], read: false, error: { code: 'unreachable' } }, { nonsense: 1 },
  ] } };
  const requests = fakeBridge(t, routes);
  const { reply } = await readOgrafPlaces(SETTINGS, SERVER, slots);
  assert.deepEqual(requests[0].body, { target: { adapter: 'ograf', baseUrl: SERVER }, slots });
  assert.deepEqual(reply, { server: SERVER, slots, session: 's', places: [{ slot: slots[0], read: true, graphics: [{ graphicInstanceId: 'x' }], instance: 'i', graphic: 'strap', cueId: 'c', step: 2, unconfirmed: true }, { slot: slots[1], read: false }] });
  for (const bad of [{ ok: true, places: [] }, { ok: true, session: 's' }, { ok: false, error: { hop: 'target', code: 'unreachable', detail: 'x' } }, new Error('x')]) {
    routes['/state'] = bad;
    assert.equal((await readOgrafPlaces(SETTINGS, SERVER, slots)).reply.places, null);
  }
});

test('one graphic’s manifest is read by its id, and refused when it cannot be cued', async (t) => {
  const routes = { '/graphic': { ok: true, v: MIN_PLAYOUT_V, manifest: manifest() } };
  const requests = fakeBridge(t, routes);
  assert.deepEqual((await readOgrafGraphic(SETTINGS, 'strap')).manifest, manifest());
  assert.deepEqual(requests[0].body, { target: { adapter: 'ograf', baseUrl: SERVER }, name: 'strap' });
  routes['/graphic'] = { ok: true, v: MIN_PLAYOUT_V, manifest: manifest({ supportsRealTime: false }) };
  assert.match((await readOgrafGraphic(SETTINGS, 'strap')).result.detail, /not for live use/);
});

// ── Rare orders of events ────────────────────────────────────────────────────────────────────

test('an Out pressed while the same cue’s next Take is on its way takes off what that Take puts up', async () => {
  const r = rig(ONE());
  await r.press('take', 'a');
  let go;
  r.bridge.hold = (action) => (action.verb === 'take' ? new Promise((resolve) => { go = resolve; }) : undefined);
  const again = r.press('take', 'a');
  await new Promise((resolve) => setImmediate(resolve));
  const other = rig(ONE());
  go();
  // The Bridge runs one after the other, so the Out finds the new instance.
  const out = r.press('out', 'a');
  await Promise.all([again, out]);
  assert.equal(r.bridge.sent.at(-1).action.expectedInstance, undefined);
  assert.deepEqual(r.up(), {});
  assert.equal(r.bridge.showing.size, 0);
  // An Out of a cue whose place another graphic is on its way to goes nowhere.
  other.bridge.hold = () => new Promise(() => {});
  void other.press('take', 'b');
  assert.equal((await other.press('out', 'a')).ok, false);
  assert.equal(other.bridge.sent.length, 1);
});

test('an Out never stops a graphic another browser took there after a Bridge restart', async () => {
  const r = rig(ONE());
  await r.press('take', 'a');
  r.bridge.restart();
  r.read();
  assert.deepEqual(r.up(), { a: 'Loaded, may be on air' });
  await r.reload().press('take', 'b');
  assert.equal((await r.press('out', 'a')).ok, false);
  assert.equal(r.bridge.showing.size, 1);
  r.read();
  assert.deepEqual(r.up(), { b: 'ON AIR' });
});

test('a graphic taken off stays off though the server still lists it, also once the Bridge restarts', async () => {
  for (const restart of ['before', 'after']) {
    const r = rig(ONE());
    await r.press('take', 'a');
    if (restart === 'before') { r.bridge.restart(); r.read(); }
    assert.equal((await r.press('out', 'a')).ok, true);
    r.read();
    if (restart === 'after') r.bridge.restart();
    for (let i = 0; i < 3; i += 1) r.read();
    assert.deepEqual(r.up(), {}, restart);
    assert.deepEqual(ografClears(r.own(), r.items, SERVER, r.now), [], restart);
    // Taken again from another browser, and that Bridge restarted: it may be up.
    await r.reload().press('take', 'a');
    r.bridge.restart();
    r.read();
    assert.deepEqual(r.up(), { a: 'Loaded, may be on air' }, restart);
  }
});

test('a renderer that loses its connection for a moment: the cue leaves and comes back, and no press locks it off', async () => {
  const r = rig(ONE());
  r.read();
  await r.press('take', 'a');
  r.bridge.gone = new Set([addressOf(strap)]);
  const act = r.bridge.act;
  r.bridge.act = async () => ({ state: 'server', detail: 'The renderer is not connected. Nothing was sent.', session: 's1', ograf: { notFound: true } });
  const out = await r.press('out', 'a');
  assert.equal(out.ok, false);
  assert.match(out.note, /not connected/);
  assert.deepEqual(r.up(), { a: 'ON AIR' }, 'nothing was sent, so nothing is known to have changed');
  assert.equal((await r.allOut()).length, 1);
  assert.deepEqual(r.up(), { a: 'ON AIR' });
  r.read();
  assert.deepEqual(r.up(), {});
  assert.equal(ografMayReturn(r.own(), r.now), true, 'its return is looked for as often as while it was up');
  r.bridge.gone = null;
  r.bridge.act = act;
  r.read();
  assert.deepEqual(r.up(), { a: 'ON AIR' });
  assert.equal(ografMayReturn(r.own(), r.now), false);
  r.bridge.gone = new Set([addressOf(strap)]);
  r.read();
  assert.equal(ografMayReturn(r.own(), r.now + OGRAF_RETURN_MS), false, 'and not for ever');
  r.bridge.gone = null;
  r.read();
  await r.press('out', 'a');
  r.read();
  assert.equal(ografMayReturn(r.own(), r.now), false, 'an Out is not a loss');
});

test('a lost graphic that returns after its cue has moved to another place is found, and All out ends it', async () => {
  for (const restarted of [true, false]) {
    const r = rig({ cues: [cue('a', 'strap')], items: [strap] });
    await r.press('take', 'a');
    r.bridge.gone = new Set([addressOf(strap)]);
    r.read();
    assert.equal(ografMoveRefusal(r.own(), strap, r.cues), null, 'a renderer that died does not hold its cues');
    if (restarted) r.bridge.restart();
    r.items = [item('strap', 9)];
    r.read();
    assert.equal(ografAllOutOffered(r.own(), r.items), false);
    r.bridge.gone = null;
    r.read();
    assert.equal(ografAllOutOffered(r.own(), r.items), true);
    r.read();
    assert.equal(ografAllOutOffered(r.own(), r.items), true, 'for as long as it is there');
    r.bridge.gone = new Set([addressOf(strap)]);
    r.read();
    r.bridge.gone = null;
    r.read();
    assert.equal(ografAllOutOffered(r.own(), r.items), true, 'and when its renderer drops once more');
    await r.allOut();
    r.read();
    assert.equal(ografAllOutOffered(r.own(), r.items), false);
    assert.equal(r.bridge.showing.size, 0);
  }
});

test('a graphic the server does not name, on a place one of ours was lost from, is not taken for ours', async () => {
  const r = rig({ cues: [cue('a', 'strap')], items: [strap] });
  await r.press('take', 'a');
  r.bridge.gone = new Set([addressOf(strap)]);
  r.read();
  r.bridge.gone = null;
  r.bridge.mine.clear();
  r.bridge.places.set(addressOf(strap), { graphicInstanceId: 'other' });
  r.read();
  assert.equal(ografAllOutOffered(r.own(), r.items), false);
});

test('a second loss on a place keeps the first one in mind', async () => {
  const r = rig({ cues: [cue('a', 'strap'), cue('b', 'other')], items: [strap, item('other', 1)] });
  await r.press('take', 'a');
  const there = r.bridge.places.get(addressOf(strap));
  r.bridge.gone = new Set([addressOf(strap)]);
  r.read();
  r.items = [item('strap', 9), item('other', 1)];
  r.bridge.fault.take = 'lost';
  await r.press('take', 'b');
  r.read();
  r.bridge.restart();
  r.bridge.places.set(addressOf(strap), there);
  r.bridge.gone = null;
  r.read();
  r.now += OGRAF_UNSURE_MS;
  r.read();
  assert.equal(ografAllOutOffered(r.own(), r.items), true);
});

test('a place a graphic was lost from is read until its time has passed, and no longer', async () => {
  const r = rig({ cues: [cue('a', 'strap')], items: [strap] });
  await r.press('take', 'a');
  r.bridge.gone = new Set([addressOf(strap)]);
  r.read();
  r.items = [item('strap', 9)];
  assert.equal(r.ask().slots.length, 2);
  r.now += OGRAF_RETURN_MS;
  r.read();
  assert.equal(r.ask().slots.length, 1);
});

test('All out finds a graphic whose cue and item are both gone, through a reload or a Bridge restart', async () => {
  for (const fault of ['reload', 'restart', 'restart, twice read']) {
    const first = rig(ONE());
    await first.press('take', 'a');
    first.cues = first.cues.filter((c) => c.id !== 'a');
    first.items = first.items.filter((i) => i.id !== 'strap');
    if (fault !== 'reload') first.bridge.restart();
    const r = fault === 'reload' ? first.reload() : first;
    r.read();
    if (fault === 'restart, twice read') r.read();
    assert.equal(ografMayBeUp(r.own()), true, fault);
    const before = r.bridge.sent.length;
    assert.deepEqual(await r.allOut(), [], fault);
    assert.deepEqual(r.bridge.sent.slice(before).map((s) => [s.verb, s.address]), [['clear', addressOf(strap)]], fault);
    r.read();
    assert.equal(ografMayBeUp(r.own()), false, fault);
  }
});

test('All out is offered while a place of the rundown cannot be read, and not before anything was asked', async () => {
  const r = rig(ONE());
  assert.equal(ografAllOutOffered(r.own(), r.items), false);
  r.bridge.down = true;
  r.read();
  assert.equal(ografAllOutOffered(r.own(), r.items), true);
  r.bridge.down = false;
  r.read();
  assert.equal(ografAllOutOffered(r.own(), r.items), false);
});

test('nothing goes on air after All out: a Take, an Update or a Next that had not gone yet never goes', async () => {
  for (const verb of ['take', 'update', 'next']) {
    const r = rig(ONE());
    r.bridge.steps = 5;
    if (verb !== 'take') await r.press('take', 'q');
    let go;
    r.bridge.health = (action) => (action.verb === verb ? new Promise((resolve) => { go = resolve; }) : undefined);
    const pressed = r.press(verb, 'q');
    await r.allOut();
    go();
    assert.match((await pressed).note, /All out was pressed after it/);
    assert.deepEqual(r.bridge.showing.size, 0, verb);
    assert.deepEqual(r.up(), {}, verb);
  }
  // The Take that first takes the cue off its old place, too.
  const r = rig(ONE());
  await r.press('take', 'a');
  r.items = r.items.map((i) => (i.id === 'strap' ? { ...i, ograf: { ...i.ograf, ...place(7) } } : i));
  let go;
  r.bridge.hold = (action) => (action.verb === 'out' ? new Promise((resolve) => { go = resolve; }) : undefined);
  const moving = r.press('take', 'a');
  await new Promise((resolve) => setImmediate(resolve));
  await r.allOut();
  go();
  assert.equal((await moving).ok, false);
  assert.equal(r.bridge.showing.size, 0);
});

test('presses reach the Bridge as they were made: one a newer press overtook never goes', async () => {
  const slowFirst = (r) => {
    const waits = [];
    r.bridge.health = () => (waits.length ? undefined : new Promise((resolve) => waits.push(resolve)));
    return () => waits[0]();
  };
  // A Re-take, then Out, whose request gets there first.
  const r = rig(ONE());
  await r.press('take', 'a');
  let release = slowFirst(r);
  const retake = r.press('take', 'a');
  assert.equal((await r.press('out', 'a')).ok, true);
  release();
  assert.match((await retake).note, /a newer press on this place replaced it/);
  r.read();
  assert.deepEqual(r.up(), {});
  assert.equal(r.bridge.showing.size, 0);
  // Two Takes on one place.
  const two = rig(ONE());
  release = slowFirst(two);
  const older = two.press('take', 'a');
  await two.press('take', 'b');
  release();
  assert.equal((await older).ok, false);
  assert.equal(two.bridge.places.get(addressOf(strap)).graphic, 'other');
  assert.deepEqual(two.up(), { b: 'ON AIR' });
  // An Out, then a new Take: the Out must not take that one off.
  const three = rig(ONE());
  await three.press('take', 'a');
  release = slowFirst(three);
  const out = three.press('out', 'a');
  await three.press('take', 'a');
  release();
  await out;
  assert.deepEqual(three.up(), { a: 'ON AIR' });
  assert.equal(three.bridge.showing.size, 1);
});

test('Out of one cue leaves another cue of the same graphic alone', async () => {
  const TWO = () => ({ cues: [cue('a', 'strap'), cue('b', 'strap')], items: [strap] });
  const hold = (r) => {
    let go;
    r.bridge.health = (action) => (action.verb === 'take' ? new Promise((resolve) => { go = resolve; }) : undefined);
    return () => go();
  };
  // Out of a Take that has not left the page: it never goes, and the cue that is up stays.
  const r = rig(TWO());
  await r.press('take', 'a');
  let release = hold(r);
  const take = r.press('take', 'b');
  const off = await r.press('out', 'b');
  assert.deepEqual([off.ok, off.note], [true, '✓ out: its Take was stopped before it was sent.']);
  release();
  assert.equal((await take).ok, false);
  r.read();
  assert.deepEqual([r.up(), verbsSent(r)], [{ a: 'ON AIR' }, ['take']]);
  // Out of the cue that is up while the other's Take is on its way: it names its own playback.
  const two = rig(TWO());
  await two.press('take', 'a');
  release = hold(two);
  const next = two.press('take', 'b');
  const out = two.press('out', 'a');
  release();
  await Promise.all([next, out]);
  const sent = two.bridge.sent.filter((x) => x.verb === 'out').map((x) => !!x.action.expectedInstance);
  assert.deepEqual(sent, [true]);
});

test('Out of a Take still on its way over another cue waits for its answer: refused, the other cue stays; taken, it comes off', async () => {
  for (const refuses of [true, false]) {
    const r = rig({ cues: [cue('a', 'strap'), cue('b', 'strap')], items: [strap] });
    await r.press('take', 'a');
    let go;
    const { act } = r.bridge;
    r.bridge.act = async (settings, server, action, stopped) => {
      if (action.verb !== 'take') return act(settings, server, action, stopped);
      if (stopped()) return { state: 'config', detail: 'not sent' };
      await new Promise((resolve) => { go = resolve; });
      return refuses ? { state: 'server', detail: 'refused', ograf: {} } : act(settings, server, action, () => null);
    };
    const take = r.press('take', 'b');
    await new Promise((resolve) => setTimeout(resolve));
    const off = r.press('out', 'b');
    await new Promise((resolve) => setTimeout(resolve));
    assert.deepEqual(verbsSent(r), ['take'], 'it waits');
    go();
    assert.deepEqual([(await take).ok, (await off).ok], [!refuses, true]);
    r.read();
    assert.deepEqual(r.up(), refuses ? { a: 'ON AIR' } : {});
  }
});

test('an Out that waited for its Take never takes off a newer Take of that place, sent or not; behind a refused one it goes', async () => {
  for (const [next, sentYet, refuses] of [['b', true, false], ['b', false, false], ['c', true, false], ['c', true, true]]) {
    const r = rig({ cues: [cue('a', 'strap'), cue('b', 'strap'), cue('c', 'strap')], items: [strap] });
    await r.press('take', 'a');
    const gates = [];
    const { act } = r.bridge;
    r.bridge.act = async (settings, server, action, stopped) => {
      if (action.verb !== 'take') return act(settings, server, action, stopped);
      const nth = gates.length;
      const ready = nth === 0 || sentYet;
      if (ready && stopped()) return { state: 'config', detail: 'not sent' };
      await new Promise((resolve) => { gates[nth] = resolve; });
      if (!ready && stopped()) return { state: 'config', detail: 'not sent' };
      return nth === 1 && refuses ? { state: 'server', detail: 'refused', ograf: {} } : act(settings, server, action, () => null);
    };
    const tick = () => new Promise((resolve) => setTimeout(resolve));
    const first = r.press('take', 'b');
    await tick();
    const off = r.press('out', 'b');
    await tick();
    const newer = r.press('take', next);
    await tick();
    gates[0]();
    await first;
    await tick();
    assert.deepEqual(verbsSent(r), ['take', 'take'], 'it waits for the newer one too');
    gates[1]();
    assert.deepEqual([(await newer).ok, (await off).ok], [!refuses, true]);
    r.read();
    assert.deepEqual(r.up(), refuses ? {} : { [next]: 'ON AIR' }, `${next} ${sentYet} ${refuses}`);
  }
});

test('All out leaves another production’s graphic that came after this one’s unconfirmed Take', async () => {
  const r = rig(ONE());
  r.read();
  r.bridge.fault.take = 'lost';
  await r.press('take', 'a');
  r.bridge.fault = {};
  r.read();
  await rig({ ...ONE(), bridge: r.bridge, showId: 'p2' }).press('take', 'a');
  r.read();
  assert.deepEqual(await r.allOut(), []);
  assert.equal(r.bridge.showing.size, 1);
});

test('All out still clears where another production’s older graphic stands and this one’s unanswered Take may yet land', async () => {
  for (const readBefore of ['its take', 'an empty place', '']) {
    const r = rig(ONE());
    if (readBefore === 'an empty place') r.read();
    await rig({ ...ONE(), bridge: r.bridge, showId: 'p2' }).press('take', 'a');
    if (readBefore === 'its take') r.read();
    r.bridge.fault.take = 'lost';
    await r.press('take', 'a');
    r.bridge.fault = {};
    r.read();
    r.read();
    assert.deepEqual(ografClears(r.own(), r.items, SERVER, r.now).map((c) => slotAddress(c.slot)), [addressOf(strap)]);
  }
});

test('an Out is not lost to a newer Take that the server then refuses', async () => {
  const r = rig(ONE());
  await r.press('take', 'a');
  let release;
  r.bridge.health = (action) => (action.verb === 'out' ? new Promise((resolve) => { release = resolve; }) : undefined);
  const out = r.press('out', 'a');
  r.bridge.fault.take = 'refused';
  assert.equal((await r.press('take', 'b')).ok, false);
  release();
  assert.equal((await out).ok, true);
  assert.equal(r.bridge.showing.size, 0);
  assert.deepEqual(r.up(), {});
});

// ── Setting up a server and choosing a place ─────────────────────────────────────────────────

const RENDERER = {
  id: 'studio-a', name: 'Studio A', answered: true,
  renderTargetSchema: { type: 'object', properties: { layerId: { type: 'string', title: 'Layer', enum: ['1', '2', '3'] } }, required: ['layerId'] },
  targets: [1, 2, 3].map((n) => ({ renderTarget: { layerId: String(n) }, name: `Layer ${n}` })),
};
const CHANNELS = {
  id: 'studio-b', name: 'Studio B', answered: true,
  renderTargetSchema: { type: 'object', properties: { channel: { type: 'integer', title: 'Channel' }, side: { type: 'string', enum: ['l', 'r'], gddOptions: { labels: { l: 'Left', r: 'Right' } } } }, required: ['channel', 'side'] },
  targets: [{ renderTarget: { channel: 1, side: 'l' }, name: 'In use' }],
};

test('an address is read as a URL, with or without its scheme', () => {
  assert.equal(ografAddress(' 192.168.1.20:8080 '), 'http://192.168.1.20:8080');
  assert.equal(ografAddress('gfx.local/api/'), 'http://gfx.local/api');
  assert.equal(ografAddress('https://gfx.example'), 'https://gfx.example');
  for (const bad of ['', '  ', 'not an address', 'ftp://gfx', 'http://user:pass@gfx', 'gfx:8080/?a=1']) assert.equal(ografAddress(bad), null, bad);
});

test('the only renderer is chosen by itself, and a chosen one stays while it is away', () => {
  assert.equal(ografRendererFor(undefined, false, [RENDERER]), 'studio-a');
  assert.equal(ografRendererFor(undefined, false, [RENDERER, CHANNELS]), undefined);
  assert.equal(ografRendererFor('studio-b', true, [RENDERER]), 'studio-b');
  assert.equal(ografRendererFor('studio-b', false, [RENDERER]), 'studio-a');
});

test('a graphic gets the first free place, or the last when none is; a place filled in by hand is never given', () => {
  const layer = (...taken) => firstFreeOgrafPlace(RENDERER, taken.map((n) => item(`g${n}`, n)))?.renderTarget.layerId;
  assert.equal(layer(), '1');
  assert.equal(layer(1, 3), '2');
  assert.equal(layer(1, 2, 3), '3');
  assert.deepEqual(firstFreeOgrafPlace(RENDERER, [item('g1', 1)], 'g1'), place(1));
  // Its listed places are only those in use, so none is offered as free.
  assert.equal(ografTargets(CHANNELS).kind, 'form');
  assert.equal(firstFreeOgrafPlace(CHANNELS, []), null);
  const loose = { ...CHANNELS, renderTargetSchema: { ...CHANNELS.renderTargetSchema, required: [] } };
  assert.deepEqual([...typedErrorsByPath(ografTargets(loose).node, { channel: 1 }).keys()], ['side']);
  assert.equal(ografPlaceOn(CHANNELS, { channel: 2, side: 'r' }).targetName, 'Channel 2, Right');
});

test('data that does not fit names the field as its form does, not by the manifest’s key', () => {
  const graphic = item('strap', 1, { schema: { type: 'object', properties: { f0: { type: 'integer', title: 'Goals', maximum: 9 }, f01: { type: 'integer', maximum: 9 } } } });
  const start = ografDataOf({}, graphic).typed;
  assert.equal(ografDataOf({ typed: { ...start, values: { f0: 20, f01: 1 } } }, graphic).reason, 'Goals: above the maximum 9.');
  assert.equal(ografDataOf({ typed: { ...start, values: { f0: 1, f01: 20 } } }, graphic).reason, 'f01: above the maximum 9.');
});

test('a renderer whose schema cannot be read offers no place: the ones it reports are in use', () => {
  const unread = { ...RENDERER, renderTargetSchema: { properties: { channel: { type: 'integer' } }, minProperties: 1 }, targets: [{ renderTarget: { channel: 1 }, name: 'In use' }] };
  assert.notEqual(ografTargets(unread)?.kind, 'list');
  assert.equal(firstFreeOgrafPlace(unread, []), null);
  assert.equal(firstFreeOgrafPlace({ ...unread, renderTargetSchema: undefined }, []), null);
});

test('a cue added while its graphic took no data gets the defaults of the definition that does', () => withStorage((stored) => {
  seeded(stored, PRODUCTION());
  const { schema, ...bare } = manifest();
  assert.equal(shows.addOgrafGraphic('p1', { id: 'strap', name: 'Strap', manifest: bare, place: place(2) }).error, null);
  assert.ok(schema);
  assert.equal(readBack().cues[0].typed, undefined);
  assert.equal(shows.setOgrafManifest('p1', readBack().playoutItems[0].id, manifest()).error, null);
  assert.deepEqual(readBack().cues[0].typed.values, { name: 'Ada', runs: 3 });
  // The same when the cue and the definition came from two browsers of a team.
  const merged = structuredClone(readBack());
  delete merged.cues[0].typed;
  settleOgrafCues(merged);
  assert.deepEqual(merged.cues[0].typed.values, { name: 'Ada', runs: 3 });
}));

test('PROGRAM names the place a graphic was taken to, though it was moved since, and says when it is not sure', () => {
  const moved = item('strap', 3);
  const at = (state) => ({ strap: { cueId: 'a', slot: itemSlot(SETTINGS, item('strap', 1)), ograf: { state } } });
  const [taken] = serverLayers(at('air'), [moved], [cue('a', 'strap')]);
  assert.deepEqual([taken.where, taken.unsure], ['studio-a · 1', undefined]);
  const [maybe] = serverLayers(at('unconfirmed'), [item('strap', 1)], [cue('a', 'strap')]);
  assert.deepEqual([maybe.where, maybe.unsure], ['Studio A · Layer 1, not confirmed', true]);
});

test('a folder never counts a graphic only loaded or not confirmed as on air', () => {
  const words = (states, mode = 'together') => {
    const ids = Object.keys(states);
    const onAir = Object.fromEntries(ids.flatMap((id, i) => (states[id] ? [[id, { cueId: id, slot: itemSlot(SETTINGS, item(id, i + 1)), ograf: { state: states[id] } }]] : [])));
    const air = folderAir({ folders: [{ id: 'f', name: 'F', mode }], cues: ids.map((id) => cue(id, id, { folderId: 'f' })), items: ids.map((id, i) => item(id, i + 1)), ownership: { onAir, unidentified: [] }, liveCue: {}, graphicName: () => null });
    return folderAirWords(air.f, 0);
  };
  assert.deepEqual(words({ a: 'air', b: 'air' }).tag, 'ON AIR');
  assert.deepEqual(words({ a: 'air', b: 'loaded' }), { tag: '1 OF 2 ON AIR', tone: 'part', title: '1 of the 2 cues of this folder is on air. Out takes it off. 1 cue may be on air. Look at the output.' });
  assert.deepEqual([words({ a: 'unconfirmed', b: null }).tag, words({ a: 'unconfirmed', b: null }).tone], ['May be on air', 'unsent']);
});

// ── The page's rules over the real Bridge ────────────────────────────────────────────────────

/** The Bridge's own source in one file: Node alone does not run all of its TypeScript. */
let bridgeModule;
const bridgeCode = () => (bridgeModule ??= (async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ograf-cues-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const from = (file) => JSON.stringify(fileURLToPath(new URL(`../cli/src/playout/${file}`, import.meta.url)));
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, `export { createBridgeServer } from ${from('server.ts')};\nexport { createOgrafAdapter } from ${from('adapters/ograf.ts')};\n`);
  const bundle = await rolldown({ input: entry, platform: 'node', logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, 'bridge.mjs');
  writeFileSync(file, output[0].code);
  return import(pathToFileURL(file).href);
})());

/** The real Bridge in this process and a fake OGraf server behind it. `restart` is the Bridge started
 *  again at the same address, remembering nothing. */
async function realBridge(t, options = {}) {
  const { createBridgeServer, createOgrafAdapter } = await bridgeCode();
  const { startFakeOgrafServer } = await import('../e2e/fixtures/ograf-server/server.mjs');
  const fake = await startFakeOgrafServer({
    graphics: ['strap', 'other', 'board'].map((id) => manifest({ id, name: id === 'strap' ? 'Strap' : id, stepCount: id === 'board' ? 1 : 3 })),
    renderers: [RENDERER], ...options,
  });
  let server;
  let port = 0;
  const start = async () => {
    server = createBridgeServer({ token: 'fixture-token', origins: [], adapters: [createOgrafAdapter({ timeoutMs: 1000 })], version: 'test' }, () => {});
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    port = server.address().port;
  };
  const stop = () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); };
  await start();
  t.after(async () => { await stop(); await fake.close(); });
  const settings = { ...SETTINGS, agentUrl: `http://127.0.0.1:${port}`, ograf: { baseUrl: fake.url, rendererId: 'studio-a' } };
  return { fake, settings, act: actOgraf, restart: async () => { await stop(); await start(); } };
}

/** The page's rules on that Bridge: a reading is the page's own question and its own fold. */
function joined(bridge, extra = {}) {
  const r = rig({ cues: [cue('a', 'strap'), cue('b', 'other'), cue('q', 'board')], items: [item('strap', 1, { name: 'Strap', stepCount: 3 }), item('other', 1, { stepCount: 3 }), item('board', 2)], settings: bridge.settings, bridge, ...extra });
  r.look = async () => {
    const q = r.ask();
    const { reply } = await readOgrafPlaces(r.settings, r.settings.ograf.baseUrl, q.slots);
    r.fold(q, reply);
    return r.up();
  };
  return r;
}
const showing = (fake) => fake.instances.filter((i) => i.step >= 0).map((i) => `${i.graphicId} ${i.renderTarget.layerId}`);

test('joined: Take, Update, Next and Out over the real Bridge say what the server holds, after a page reload too', async (t) => {
  const bridge = await realBridge(t);
  const r = joined(bridge);
  assert.equal((await r.press('take', 'a')).ok, true);
  assert.deepEqual(r.up(), { a: 'Step 1 of 3' });
  assert.deepEqual(showing(bridge.fake), ['strap 1']);
  assert.equal((await r.press('next', 'a')).ok, true);
  assert.deepEqual(await r.look(), { a: 'Step 2 of 3' });

  const page = joined(bridge);
  assert.deepEqual(await page.look(), { a: 'Step 2 of 3' });
  assert.equal((await page.press('update', 'a')).ok, true);
  // Another cue on the place replaces it, and Out takes that one off.
  assert.equal((await page.press('take', 'b')).ok, true);
  assert.deepEqual(await page.look(), { b: 'Step 1 of 3' });
  assert.deepEqual(showing(bridge.fake), ['other 1']);
  assert.equal((await page.press('out', 'b')).ok, true);
  assert.deepEqual(await page.look(), {});
  assert.deepEqual(showing(bridge.fake), []);
});

test('joined: the Bridge or the renderer started again, and All out still leaves nothing up', async (t) => {
  const bridge = await realBridge(t);
  const r = joined(bridge);
  await r.press('take', 'a');
  await r.press('take', 'q');
  await bridge.restart();
  // A reading over the connection the old Bridge dropped fails, and says nothing.
  await r.look();
  // The new Bridge remembers no take, and the server still holds both.
  assert.deepEqual(await r.look(), { a: 'Loaded, may be on air', q: 'Loaded, may be on air' });
  await r.allOut();
  assert.deepEqual(showing(bridge.fake), []);
  assert.deepEqual(await r.look(), {});

  await r.press('take', 'a');
  bridge.fake.reload();
  assert.deepEqual(await r.look(), {});
});

test('joined: a play whose answer never comes is not confirmed, is sent once, and Out takes it off', async (t) => {
  const bridge = await realBridge(t);
  const r = joined(bridge);
  bridge.fake.fault('playAction', 'hang');
  assert.equal((await r.press('take', 'q')).ok, false);
  assert.equal(bridge.fake.requests.filter((q) => q.path.endsWith('/playAction')).length, 1);
  assert.ok(ografMayBeUp(r.own(), r.items.find((i) => i.id === 'board')), 'it may be up');
  bridge.fake.clearFaults();
  assert.equal((await r.press('out', 'q')).ok, true);
  assert.deepEqual(showing(bridge.fake), []);
});

test('joined: Connect finds the server with no scheme and under /api, and says what is wrong at a wrong address', async (t) => {
  const bridge = await realBridge(t, { prefix: '/api/ograf/v1' });
  const typed = bridge.fake.url.replace('http://', '');
  const { server } = await connectOgraf(bridge.settings, typed);
  assert.equal(server.baseUrl, `${bridge.fake.url}/api`);
  assert.deepEqual(server.graphics.map((g) => g.name), ['Strap', 'other', 'board']);
  assert.deepEqual(server.renderers.map((r) => r.name), ['Studio A']);
  const nowhere = await connectOgraf(bridge.settings, `${typed}/elsewhere`);
  assert.equal(nowhere.server, undefined);
  assert.match(nowhere.result.detail, /^There is no OGraf server at /);

  // The server stays while this Bridge holds a graphic there.
  const settings = { ...bridge.settings, ograf: { baseUrl: server.baseUrl, rendererId: 'studio-a' } };
  const { library } = await listOgraf(settings);
  assert.equal(await ografServerHeld(settings, library), null);
  const r = joined({ ...bridge, settings });
  await r.press('take', 'a');
  assert.equal(await ografServerHeld(settings, library), 'Take Strap off first.');
  // A renderer too slow to read still holds it; a server that does not answer at all does not.
  bridge.fake.fault('target', 'hang');
  assert.equal(await ografServerHeld(settings, library), 'Take Strap off first.');
  bridge.fake.fault('server', 'drop');
  assert.equal(await ografServerHeld(settings, library), null);
  bridge.fake.clearFaults();
  await r.press('out', 'a');
  assert.equal(await ografServerHeld(settings, library), null);
});
