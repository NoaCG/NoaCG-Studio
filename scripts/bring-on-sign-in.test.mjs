// "Sign in and bring this production" (#2948): which productions offer it, and the carry-over rule
// that makes only the noted production move, only on the account load that follows the sign-in.
// guards: src/components/home/bringOnSignIn.ts, src/components/home/signInBringNote.ts, src/components/home/useSignInBring.ts, src/components/home/bringProduction.ts
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

import { bootBring, bringFor, offersBring, readBringNote, readBringStash } from '../src/components/home/bringOnSignIn.ts';

const work = { graphics: [{}] };
const offer = (over = {}) => offersBring({ show: work, backendConfigured: true, authStatus: 'signed-out', library: null, ...over });

test('a signed-out production that holds work offers the bring', () => {
  assert.equal(offer(), true);
});

test('nothing else offers it: empty, a team, signed in, an account library, no backend, auth unresolved', () => {
  assert.equal(offer({ show: { graphics: [] } }), false);
  assert.equal(offer({ show: { graphics: [{}], teamId: 't1' } }), false);
  assert.equal(offer({ show: null }), false);
  assert.equal(offer({ authStatus: 'signed-in' }), false);
  assert.equal(offer({ authStatus: 'loading' }), false);
  assert.equal(offer({ library: 'account-a' }), false);
  assert.equal(offer({ backendConfigured: false }), false);
});

const note = { id: 'p1', token: 't-1', publish: false };

test('the account load that comes back to the noted production keeps the note', () => {
  assert.deepEqual(bootBring({ note, library: 'account-a', hash: '#/production/p1' }), note);
  assert.deepEqual(bootBring({ note, library: 'account-a', hash: '#/production/p1/data' }), note);
});

test('any other load spends it, so a later plain sign-in never brings anything', () => {
  // A signed-out load: the dialog was closed, or the page reloaded before a sign-in.
  assert.equal(bootBring({ note, library: null, hash: '#/production/p1' }), null);
  // An account load somewhere else (a sign-in redirect that lost the route).
  assert.equal(bootBring({ note, library: 'account-a', hash: '#/home' }), null);
  assert.equal(bootBring({ note, library: 'account-a', hash: '#/production/p2' }), null);
  assert.equal(bootBring({ note: null, library: 'account-a', hash: '#/production/p1' }), null);
});

test('a plain sign-in carries nothing over: no note, no move', () => {
  assert.equal(bringFor({ pending: null, routeId: 'p1', found: false, authoring: true }), null);
});

test('the noted production installs once the account may write and does not already hold it', () => {
  const at = (over = {}) => bringFor({ pending: note, routeId: 'p1', found: false, authoring: true, ...over });
  assert.deepEqual(at(), note);
  assert.equal(at({ authoring: false }), null);
  assert.equal(at({ found: true }), null);
  assert.equal(at({ routeId: 'p2' }), null);
});

/** The mover and the two stores it writes, bundled for Node over an in-memory localStorage. */
async function loadMover(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'bring-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = (file) => JSON.stringify(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src', file));
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, [
    `export * from ${src('components/home/bringProduction.ts')};`,
    `export { loadShows, upsertShow } from ${src('model/shows.ts')};`,
    `export { createGraphic, loadGraphics } from ${src('model/library.ts')};`,
    `export { loadLiveData, saveLiveData } from ${src('model/productionState.ts')};`,
  ].join('\n'));
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, 'mover.mjs');
  writeFileSync(file, output[0].code);
  const stored = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k), key: (i) => [...stored.keys()][i] ?? null, get length() { return stored.size; } };
  t.after(() => { globalThis.localStorage = previous; });
  return { ...(await import(pathToFileURL(file).href)), stored };
}

const design = (name, over = {}) => ({ name, type: 'lowerThird', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, html: '<div id="f0"></div>', css: '', js: '', fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }], settings: {}, assets: [], layers: [], ...over });

test('the whole production moves: every kind of cue, shortcut, typed value, folder, source and setting (#4116)', async (t) => {
  const { carryProduction, installProduction, loadShows, upsertShow, createGraphic, loadGraphics, loadLiveData, saveLiveData, stored } = await loadMover(t);
  const strap = createGraphic(design('Strap'), {
    name: 'Strap',
    entries: [{ id: 'entry-1', label: 'Anna', values: { f0: 'Anna' }, updatedAt: '2026-12-01T00:00:00.000Z' }],
    fromPack: { packId: 'pack-1', version: 1 },
  }).doc;
  const at = '2026-12-02T00:00:00.000Z';
  const pooled = (id, name, over = {}) => ({ id, name, type: 'lowerThird', savedAt: at, designAt: at, template: design(name), ...over });
  const show = {
    id: 'p1', name: 'Friday', version: 2, updatedAt: at,
    graphics: [
      pooled('g1', 'Strap', { graphicId: strap.id, layer: 21, adjust: { v: 1, x: 40 } }),
      // The same library graphic in an OBS scene, unchanged, and a copy whose design was edited since.
      pooled('g2', 'Strap · Wide', { graphicId: strap.id, layer: 22, sceneCopyOf: 'g1', sceneRole: 'on-demand' }),
      pooled('g3', 'Strap · Close', { graphicId: strap.id, layer: 23, template: design('Strap · Close', { css: 'b{}' }) }),
      pooled('g4', 'Pictures', { type: 'picture', layer: 5, template: design('Pictures', { type: 'picture' }) }),
    ],
    cues: [
      { id: 'c1', sourceId: 'g1', label: 'Anna', values: { f0: 'Anna' }, entryId: 'entry-1', hotkey: 'v', imageFit: 'stretch', auto: { after: 5, then: 'next' }, folderId: 'fo1', alsoIn: ['fo2'], adjust: { v: 1, scale: 1.2 } },
      { id: 'c2', sourceId: 'g2', label: 'Typed', values: { f0: 'x' }, typed: { v: 1, schema: 'later', values: { score: 3 } }, typedArgs: { v: 1, args: { a: true } }, folderId: 'fo2', delayMs: 500 },
      { id: 'c3', source: 'playout', sourceId: 'clip', label: 'Opener', values: {}, hotkey: 'shift+f', playback: { end: 'loop', levelDb: -6 } },
      { id: 'c4', source: 'ograf', sourceId: 'server-graphic', label: 'Server', values: {} },
      { id: 'c5', source: 'control', sourceId: 'c5', label: 'Lights', values: {}, control: { v: 1, kind: 'osc', destinationId: 'desk', address: '/go', args: [] } },
    ],
    folders: [{ id: 'fo1', name: 'Open', mode: 'through', obsScene: true }, { id: 'fo2', name: 'Wide', mode: 'together', obsScene: true }],
    playoutItems: [{ id: 'clip', kind: 'media', name: 'OPENER', layer: 10, channel: 2 }],
    oscDestinations: [{ id: 'desk', name: 'Desk', host: '10.0.0.5', port: 8000 }],
    obsScenes: true,
    datasets: [{ id: 'd1', name: 'Teams', kind: 'teams', columns: [], rows: [] }],
    data: { guest: { name: 'Seed' } },
    bindings: { Strap: { f0: 'guest.name' } },
    sources: [{ id: 's1', kind: 'feed', label: 'News', config: { url: 'https://example.com/feed' } }],
    graphicColors: { g1: '#ff0000' },
    rundownColors: { output: '#ff0000' },
    look: { primary: '#123456' }, lookApplied: true, loudnessTarget: -16, outputSetup: { v: 1, destinations: [] },
    hostPicks: { g2: true }, resultTarget: 'g3', resultCues: { q1: 'c1' }, questions: [{ id: 'q1', kind: 'choice', text: 'Who?', options: [] }],
    joinPage: { title: 'Join' },
    somethingLater: { kept: true },
  };
  // What belongs to the signed-out library or to a publish, and must not follow.
  upsertShow({ ...structuredClone(show), brandId: 'brand-there', hostedSlug: 'h', outputSlug: 'o', joinSlug: 'j', presenterSlug: 'p', publishedAt: at, publishedRecord: 'x', outputOpenedAt: at, ownReaderStops: ['Strap'] });
  saveLiveData('p1', { guest: { name: 'As it runs' } });
  const original = structuredClone(loadShows()[0]);

  // Written to the slot as text on one page load, read back in another library on the next.
  const carried = JSON.parse(JSON.stringify(await carryProduction(loadShows()[0])));
  const signedOut = new Map(stored);
  stored.clear();
  const { show: made, liveDataKept } = await installProduction(carried);
  assert.equal(liveDataKept, true);

  assert.deepEqual(loadShows().map((s) => s.id), [made.id]);
  const [kept] = loadShows();
  assert.notEqual(kept.id, 'p1');
  const links = kept.graphics.map((g) => g.graphicId);
  assert.deepEqual({
    ...kept,
    id: 'p1',
    updatedAt: at,
    graphics: kept.graphics.map((g) => (g.graphicId ? { ...g, graphicId: strap.id } : g)),
  }, show);

  // Its graphics are records of the new library, one per design, with their entries and stamp.
  const library = loadGraphics();
  assert.equal(links[0], links[1]);
  assert.notEqual(links[0], links[2]);
  assert.equal(links[3], undefined);
  assert.deepEqual(library.map((d) => [d.id, d.name]), [[links[0], 'Strap'], [links[2], 'Strap · Close']]);
  assert.deepEqual(library[0].entries.map((e) => e.id), ['entry-1']);
  assert.deepEqual(library[0].fromPack, { packId: 'pack-1', version: 1 });
  assert.deepEqual(loadLiveData(made.id), { guest: { name: 'As it runs' } });

  // No room for the shared data: the production is saved, and the answer says so.
  stored.clear();
  const { setItem } = globalThis.localStorage;
  globalThis.localStorage.setItem = (k, v) => { if (k === 'spx-gfx-production-data') throw new Error('full'); setItem(k, v); };
  const full = await installProduction(carried);
  globalThis.localStorage.setItem = setItem;
  assert.equal(full.liveDataKept, false);
  assert.deepEqual(loadShows().map((s) => s.id), [full.show.id]);

  // The original stays in the signed-out library as it was.
  stored.clear();
  for (const [key, value] of signedOut) stored.set(key, value);
  assert.deepEqual(loadShows()[0], original);
});

test('an unreadable note or a package for another request is nothing', () => {
  assert.equal(readBringNote(null), null);
  assert.equal(readBringNote('not json'), null);
  assert.equal(readBringNote('{"id":"p1"}'), null);
  assert.deepEqual(readBringNote('{"id":"p1","token":"t-1","publish":true}'), { id: 'p1', token: 't-1', publish: true });
  const production = { show: { id: 'p1', graphics: [] }, library: {}, sounds: [], liveData: {} };
  const stash = JSON.stringify({ token: 't-1', production });
  assert.deepEqual(readBringStash(stash, 't-1'), production);
  // Another tab filled the one slot since: its token does not match this note's.
  assert.equal(readBringStash(stash, 't-2'), null);
  assert.equal(readBringStash(null, 't-1'), null);
  assert.equal(readBringStash('{', 't-1'), null);
  // What an earlier build wrote there, before a deploy landed between the two page loads.
  assert.equal(readBringStash('{"token":"t-1","pack":"{}","settings":{}}', 't-1'), null);
});
