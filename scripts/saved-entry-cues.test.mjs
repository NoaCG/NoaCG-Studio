// guards: src/model/shows.ts, src/model/library.ts
//
// A GRAPHIC'S SAVED ENTRIES BECOME RUNDOWN CUES (issue #783). Adding a graphic to a production turns
// each saved entry into a cue with its name and values; a graphic with none keeps its one default
// cue. A graphic that was in the production before gets its entries from the + Add menu, and an
// entry a cue already holds is never added twice.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, beforeEach } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'saved-entry-cues-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null,
  setItem: (k, v) => stored.set(k, String(v)),
  removeItem: (k) => stored.delete(k),
  key: (i) => [...stored.keys()][i] ?? null,
  get length() { return stored.size; },
};
const entryFile = path.join(dir, 'entry.ts');
writeFileSync(entryFile, [
  `export * from ${JSON.stringify(path.join(root, 'src/model/shows.ts'))};`,
  `export { createGraphic, updateGraphic, loadGraphics, newEntry } from ${JSON.stringify(path.join(root, 'src/model/library.ts'))};`,
].join('\n'));
const bundle = await rolldown({ input: entryFile, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const file = path.join(dir, 'store.mjs');
writeFileSync(file, output[0].code);
const store = await import(pathToFileURL(file).href);

beforeEach(() => stored.clear());

const template = {
  name: 'Strap', type: 'lower-third', html: '<div id="f0"></div>', css: '', js: '', assets: [], resolution: { width: 1920, height: 1080 }, fps: 50,
  fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Name' }, { field: 'f1', ftype: 'textfield', title: 'Role', value: 'Guest' }],
};
const anna = () => store.newEntry('Anna', { f0: 'Anna Andersson', f1: 'Presenter' });
const michael = () => store.newEntry('Michael', { f0: 'Michael Smith' });
const save = (entries) => store.createGraphic(template, { name: 'Strap', entries }).doc;
const production = () => store.createShowNamed('Show').id;
const read = (id) => store.loadShows().find((s) => s.id === id);
const rows = (id) => read(id).cues.map((c) => [c.label, c.values.f0, c.values.f1]);
const add = (id, doc, options) => {
  const { error } = store.addGraphicToShow(id, doc.template, { graphicId: doc.id, ...options });
  assert.equal(error, null);
};

test('each saved entry becomes a cue, in order, over the graphic\'s defaults', () => {
  const id = production();
  add(id, save([anna(), michael(), store.newEntry('  ', {})]));
  assert.deepEqual(rows(id), [['Anna', 'Anna Andersson', 'Presenter'], ['Michael', 'Michael Smith', 'Guest'], ['Strap', 'Name', 'Guest']]);
  assert.equal(new Set(read(id).cues.map((c) => c.id)).size, 3);
});

test('a graphic with no entries keeps its one default cue, and so does an audience pick', () => {
  const id = production();
  add(id, save([]));
  assert.deepEqual(rows(id), [['Strap', 'Name', 'Guest']]);
  const picked = production();
  add(picked, save([anna()]), { pick: {} });
  assert.deepEqual(rows(picked), [['Strap', 'Name', 'Guest']]);
  assert.equal(read(picked).graphics[0].pickSeed.cue, read(picked).cues[0].id);
});

test('with a folder held, every entry goes in it', () => {
  const id = production();
  add(id, store.createGraphic({ ...template, name: 'Bug' }, { name: 'Bug' }).doc);
  const { folderId } = store.addFolderFromSelection(id, [read(id).cues[0].id], 'Opening');
  add(id, save([anna(), michael()]), { into: folderId });
  assert.deepEqual(read(id).cues.map((c) => [c.label, c.folderId]), [['Bug', folderId], ['Anna', folderId], ['Michael', folderId]]);
});

test('an All together folder takes one cue of the graphic, so its Take stays possible', () => {
  const id = production();
  add(id, store.createGraphic({ ...template, name: 'Bug' }, { name: 'Bug' }).doc);
  const { folderId } = store.addFolderFromSelection(id, [read(id).cues[0].id], 'Opening');
  store.setFolderMode(id, folderId, 'together');
  const doc = save([anna(), michael()]);
  add(id, doc, { into: folderId });
  const folders = () => read(id).cues.map((c) => [c.label, c.folderId]);
  assert.deepEqual(folders(), [['Bug', folderId], ['Anna', folderId], ['Michael', undefined]]);
  store.updateGraphic(doc.id, { entries: [...doc.entries, store.newEntry('Sam', { f0: 'Sam Lee' })] });
  store.addSavedEntryCues(id, read(id).graphics[1].id, folderId);
  assert.deepEqual(folders().at(-1), ['Sam', undefined]);
});

test('a caller that writes its own cues gets one default cue, and the entries stay on offer', () => {
  const id = production();
  add(id, save([anna()]), { defaultCue: true });
  assert.deepEqual(rows(id), [['Strap', 'Name', 'Guest']]);
  assert.equal(store.savedEntriesToAdd(read(id), read(id).graphics[0].id, store.loadGraphics()).length, 1);
});

test('an entry named by its first letter alone takes the whole value as its name', () => {
  const id = production();
  add(id, save([store.newEntry('M', { f0: 'Michael Smith' }), store.newEntry('X', { f0: 'Maria Berg' })]));
  assert.deepEqual(rows(id).map(([label]) => label), ['Michael Smith', 'X']);
});

test('adding again lands no cue', () => {
  const id = production();
  const doc = save([anna()]);
  add(id, doc);
  store.updateGraphic(doc.id, { entries: [...doc.entries, michael()] });
  add(id, doc);
  assert.deepEqual(rows(id).map(([label]) => label), ['Anna']);
});

test('a graphic already in the production gets the entries no cue holds, once', () => {
  const id = production();
  const doc = save([]);
  add(id, doc);
  const pool = read(id).graphics[0].id;
  const missing = () => store.savedEntriesToAdd(read(id), pool, store.loadGraphics()).map((e) => e.label);
  assert.deepEqual(missing(), []);

  // Michael was already typed in by hand, under another name.
  store.addShowCue(id, pool, { label: 'Guest 1', values: { f0: 'Michael Smith' } });
  store.updateGraphic(doc.id, { entries: [anna(), michael()] });
  assert.deepEqual(missing(), ['Anna']);

  const added = store.addSavedEntryCues(id, pool);
  assert.equal(added.error, null);
  assert.deepEqual(rows(id).map(([label]) => label), ['Strap', 'Guest 1', 'Anna']);
  assert.deepEqual(added.cueIds, [read(id).cues[2].id]);

  // A cue edited since still holds its entry.
  store.updateShowCue(id, added.cueIds[0], { label: 'Anna A', values: { f0: 'Anna A', f1: 'Host' } });
  assert.deepEqual(missing(), []);
  assert.deepEqual(store.addSavedEntryCues(id, pool).cueIds, []);
  assert.equal(read(id).cues.length, 3);
});
