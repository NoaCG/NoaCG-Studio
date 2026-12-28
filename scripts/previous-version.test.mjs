// guards: src/model/library.ts, src/model/project.ts, src/backend/assets.ts, src/backend/previousVersion.ts
//
// THE VERSION AN AGENT REPLACED (#4849): one copy on the record, put back by a swap. What a mistake
// here costs is saved work, so these are the ways it could be lost: a second press, a record that
// moved, a slow clock, a copy handed on by Duplicate, a kept picture that cannot be fetched or
// stored. The database's half is migration 0205's self-check and api/_lib/me/graphicReplace.test.ts;
// the row, the drafts and the productions are e2e/library-productions.spec.ts.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'previous-version-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const kept = new Map();
globalThis.window = new EventTarget();
delete globalThis.BroadcastChannel; // an open channel would keep this process alive
globalThis.localStorage = {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => kept.set(k, String(v)),
  removeItem: (k) => kept.delete(k),
  key: (i) => [...kept.keys()][i] ?? null,
  get length() { return kept.size; },
};
/** What the stubbed sync controller does: a pass, and fetching the stored files. */
const cloud = globalThis.previousVersionCloud = { syncNow: async () => {}, withStoredFiles: async (v) => v };
const entry = path.join(dir, 'entry.ts');
const from = (file) => JSON.stringify(path.join(root, 'src', file).replaceAll('\\', '/'));
writeFileSync(entry, `export * as library from ${from('model/library.ts')};\nexport * as assets from ${from('backend/assets.ts')};\nexport * as previous from ${from('backend/previousVersion.ts')};\nexport * as project from ${from('model/project.ts')};`);
const controller = {
  name: 'sync-controller',
  resolveId: (id) => (id === './syncController' ? '\0sync' : null),
  load: (id) => (id === '\0sync' ? 'export const syncNow = () => globalThis.previousVersionCloud.syncNow(); export const withStoredFiles = (v) => globalThis.previousVersionCloud.withStoredFiles(v);' : null),
};
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [controller, rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(path.join(dir, 'model.mjs'), output[0].code);
const { library, assets, previous, project } = await import(pathToFileURL(path.join(dir, 'model.mjs')).href);

const LATER = '2030-01-01T00:00:00.000Z';
const template = (html, extra = {}) => ({ name: 'Strap', type: 'lower-third', html, css: '', js: '', assets: [], fields: [], layers: [], resolution: { width: 1920, height: 1080 }, fps: 50, ...extra });
/** A graphic an agent wrote `v2` over, stamped ahead of this clock. */
function replaced(more = {}) {
  const { doc } = library.createGraphic(template('v1'), { name: 'Strap' });
  const agent = {
    ...doc, folder: 'Shows', entries: [{ id: 'e', label: 'Guest', values: { f0: 'Anna' }, updatedAt: LATER }],
    template: template('v2'), baseline: template('v2'), origin: { tool: 'noacg-cli', design: { code: 'v2', files: [] } }, updatedAt: LATER,
    previous: { template: template('v1'), replacedAt: LATER }, ...more,
  };
  library.upsertGraphic(agent);
  return library.graphicById(doc.id);
}
beforeEach(() => {
  cloud.syncNow = async () => {};
  cloud.withStoredFiles = async (v) => v;
});

test('restoring swaps the two designs, and restoring again undoes it', () => {
  const g = replaced();
  const { doc, error } = library.restoreGraphicVersion(g.id, g.previous);
  assert.equal(error, null);
  assert.deepEqual([doc.template.html, doc.previous.template.html, doc.previous.origin.tool], ['v1', 'v2', 'noacg-cli']);
  assert.deepEqual([doc.name, doc.folder, doc.entries], [g.name, g.folder, g.entries], 'what is not the design stays');
  assert.equal('baseline' in doc || 'origin' in doc, false, 'the kept version had neither, so the replacement\'s do not stay on it');
  assert.ok(doc.updatedAt > LATER, 'later than the version it replaces, on a clock that runs behind');
  assert.equal(doc.previous.replacedAt, doc.updatedAt);
  const back = library.restoreGraphicVersion(g.id, doc.previous).doc;
  assert.deepEqual([back.template.html, back.baseline.html, back.origin.tool, back.previous.template.html], ['v2', 'v2', 'noacg-cli', 'v1']);
  assert.equal(back.origin.design, undefined, 'a person chose it: an agent\'s --update meets it as edited');
  assert.equal('previous' in back.previous, false, 'one copy, never a chain');
});

test('a second press, and a version replaced meanwhile, write nothing', () => {
  const g = replaced();
  library.restoreGraphicVersion(g.id, g.previous);
  const once = JSON.stringify(library.graphicById(g.id));
  assert.match(library.restoreGraphicVersion(g.id, g.previous).error, /changed meanwhile/);
  assert.equal(JSON.stringify(library.graphicById(g.id)), once);
});

test('a deleted graphic and a community pack graphic are not restored', () => {
  const g = replaced();
  library.deleteGraphic(g.id);
  assert.match(library.restoreGraphicVersion(g.id, g.previous).error, /no longer exists/);
  assert.equal(library.loadAllGraphics().find((d) => d.id === g.id).previous, undefined, 'the tombstone carries no design');
  const locked = replaced({ fromPack: { id: 'pack', version: 1 } });
  assert.ok(library.restoreGraphicVersion(locked.id, locked.previous).error);
});

test('an ordinary save keeps the kept version, and a duplicate starts without one', () => {
  const g = replaced();
  assert.equal(library.updateGraphic(g.id, { template: template('v3') }).doc.previous.template.html, 'v1');
  assert.equal(library.duplicateGraphic(g.id).doc.previous, undefined);
});

const PIC = `data:image/png;base64,${'QUJD'.repeat(2000)}`;
const OLD = `data:image/png;base64,${'REVG'.repeat(2000)}`;
const file = (data) => [{ path: 'a.png', data, kind: 'image' }];
const withFiles = () => ({ name: 'Strap', template: template('v2', { assets: file(PIC) }), previous: { template: template('v1', { assets: file(OLD) }), replacedAt: LATER } });

test('the kept version\'s files are stored too, and stay references when read', async () => {
  const store = new Map();
  const row = await assets.externalizeAssets(withFiles(), 'user', async (key, data) => { store.set(key, data); }, false, true);
  assert.equal(store.size, 2);
  assert.equal(JSON.stringify(row).includes('data:image'), false);
  const asked = [];
  const read = await assets.rehydrateAssets(row, async (key) => { asked.push(key); return store.get(key); });
  assert.equal(read.template.assets[0].data, PIC);
  assert.deepEqual(read.previous, row.previous);
  assert.equal(asked.length, 1, 'an old picture costs a sync nothing');
  // Sent back up as it was read: the references are kept, and nothing is uploaded for them.
  const again = await assets.externalizeAssets(read, 'user', async (key, data) => { store.set(key, data); }, false, true);
  assert.deepEqual(again, row);
});

test('a kept file the storage refuses stays inside, one it did not answer for is tried again', async () => {
  const body = withFiles();
  const row = await assets.externalizeAssets(body, 'user', async (key, data) => { if (data === OLD) throw new assets.AssetRefused('over quota'); }, false, true);
  assert.match(row.template.assets[0].data, /^spx-storage:/);
  assert.deepEqual(row.previous, body.previous);
  await assert.rejects(assets.externalizeAssets(body, 'user', async (key, data) => { if (data === PIC) throw new assets.AssetRefused('over quota'); }, false, true), 'its own file still counts');
  await assert.rejects(assets.externalizeAssets(body, 'user', async (key, data) => { if (data === OLD) throw new Error('no answer'); }, false, true));
});

const REF = 'spx-storage:user/0a1b2c3d';
test('a restore waits for the kept files, and is refused without one of them', async () => {
  const g = replaced({ previous: { template: template('v1', { assets: file(REF) }), replacedAt: LATER } });
  cloud.withStoredFiles = async (v) => ({ ...v, template: { ...v.template, assets: file(OLD) } });
  assert.equal((await previous.readyPreviousVersion(g.id, LATER)).version.template.assets[0].data, OLD);
  cloud.syncNow = async () => { throw new Error('offline'); };
  assert.ok((await previous.readyPreviousVersion(g.id, LATER)).version, 'a pass that fails does not stop it');
  cloud.withStoredFiles = async () => { throw new Error('gone'); };
  assert.match((await previous.readyPreviousVersion(g.id, LATER)).error, /could not be fetched/);
  const emptied = replaced({ previous: { template: template('v1', { assets: file('') }), replacedAt: LATER } });
  assert.match((await previous.readyPreviousVersion(emptied.id, LATER)).error, /could not be fetched/);
});

test('a version another save took the place of during the sync is not restored', async () => {
  const g = replaced();
  cloud.syncNow = async () => library.upsertGraphic({ ...g, previous: { template: template('v2'), replacedAt: '2030-01-02T00:00:00.000Z' } });
  assert.match((await previous.readyPreviousVersion(g.id, LATER)).error, /changed meanwhile/);
});

test('a restore detaches the drafts of its graphic, not those of an earlier conflicted copy', () => {
  const heard = [];
  project.onGraphicSuperseded((lost) => heard.push(lost));
  project.graphicSuperseded('graphic', { id: 'copy', template: template('v1') });
  project.graphicSuperseded('graphic', null, true);
  project.graphicSuperseded('graphic');
  assert.deepEqual(heard, [['graphic'], ['graphic'], ['graphic', 'copy']]);
});
