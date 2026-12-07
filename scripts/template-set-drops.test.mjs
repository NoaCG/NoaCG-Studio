// guards: src/model/templateSet.ts, src/control/addAgainDrops.ts
//
// A SET SAVED INTO A PRODUCTION ASKS WHAT UPDATE ASKS (issue #3137, after #2412). A kit or package
// saved into a production that holds one of its graphics replaces that copy, so a design that drops
// a field a cue uses is named first, in Update's words, before anything is written. Nothing dropped,
// nothing asked. Bundled for Node over an in-memory localStorage.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'template-set-drops-'));
after(() => rmSync(dir, { recursive: true, force: true }));

async function load() {
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(
    entry,
    `export { createShowNamed, addGraphicToShow, setShowCues, loadShows } from ${JSON.stringify(path.join(root, 'src/model/shows.ts'))};\n` +
      `export { loadGraphics } from ${JSON.stringify(path.join(root, 'src/model/library.ts'))};\n` +
      `export { saveTemplateSetToProduction, setPoolItems } from ${JSON.stringify(path.join(root, 'src/model/templateSet.ts'))};\n` +
      `export { dropsOnAdd } from ${JSON.stringify(path.join(root, 'src/control/addAgainDrops.ts'))};\n`,
  );
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, 'set.mjs');
  writeFileSync(file, output[0].code);
  const stored = new Map();
  globalThis.localStorage ??= {
    getItem: (k) => stored.get(k) ?? null,
    setItem: (k, v) => stored.set(k, String(v)),
    removeItem: (k) => stored.delete(k),
    key: (i) => [...stored.keys()][i] ?? null,
    get length() { return stored.size; },
  };
  return import(pathToFileURL(file).href);
}
const store = await load();

const name = { field: 'f0', ftype: 'textfield', title: 'Name', value: '' };
const role = { field: 'f1', ftype: 'textfield', title: 'Role', value: '' };
const template = (n, fields) => ({ name: n, type: 'lower-third', html: '', css: '', js: '', assets: [], fields, resolution: { width: 1920, height: 1080 }, fps: 50 });

/** A production holding a "Strap" whose cue airs a Role, linked to `graphicId` or to nothing. */
function production(graphicId = null) {
  const show = store.createShowNamed(`Show ${Math.random()}`);
  assert.equal(store.addGraphicToShow(show.id, template('Strap', [name, role]), { graphicId }).error, null);
  const strap = store.loadShows().find((s) => s.id === show.id).graphics[0];
  assert.equal(store.setShowCues(show.id, [{ sourceId: strap.id, label: 'Ada', values: { f0: 'Ada', f1: 'Host' } }]).error, null);
  return show;
}
const pooled = (id) => store.loadShows().find((s) => s.id === id).graphics;

test('a set whose design drops a field a cue airs is named before anything is written', async () => {
  const show = production();
  const set = [template('Strap', [name]), template('Score', [])];
  const records = store.loadGraphics().length;
  assert.equal(store.dropsOnAdd(show.id, store.setPoolItems(set)), 'Strap: Update drops Role from 1 cue.');
  assert.equal(store.loadGraphics().length, records, 'asking writes no library record');
  assert.deepEqual(pooled(show.id)[0].template.fields.map((f) => f.field), ['f0', 'f1']);
  // Saved anyway, the copy is replaced: this is the replace the question stands in front of.
  await store.saveTemplateSetToProduction(set, 'Set', { kind: 'existing', id: show.id });
  assert.deepEqual(pooled(show.id).map((g) => g.name), ['Strap', 'Score']);
  assert.deepEqual(pooled(show.id)[0].template.fields.map((f) => f.field), ['f0']);
});

test('a set that drops nothing asks nothing', () => {
  const show = production();
  // Keeps every field.
  assert.equal(store.dropsOnAdd(show.id, store.setPoolItems([template('Strap', [name, role])])), null);
  // Holds no graphic of the production's.
  assert.equal(store.dropsOnAdd(show.id, store.setPoolItems([template('Score', [])])), null);
  // A linked copy of another library graphic is never replaced by a new record of the same name.
  const linked = production('lib-strap');
  assert.equal(store.dropsOnAdd(linked.id, store.setPoolItems([template('Strap', [name])])), null);
  // A new production holds nothing.
  assert.equal(store.dropsOnAdd('no-such-production', store.setPoolItems([template('Strap', [name])])), null);
});

test('a reused record finds its own copy by its library link, under the name the set gives it', () => {
  const show = production('lib-strap');
  const items = store.setPoolItems([template('Strap', [name])], [{ id: 'lib-strap', template: template('Strap v2', [name]) }]);
  assert.deepEqual(items.map((i) => [i.graphicId, i.template.name]), [['lib-strap', 'Strap']]);
  assert.equal(store.dropsOnAdd(show.id, items), 'Update drops Role from 1 cue.');
});
