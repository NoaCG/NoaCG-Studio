// guards: src/community/packSources.ts, src/components/community/SubmitPackSheet.tsx
//
// A COMMUNITY PACK LEAVES LIKE AN EXPORT (live-publishing designs/G1.md section 3, issue #2413). A
// pack made from a personal production is settled against the cloud's record first, the way the
// show export and the move to a team are, so the shelf gets the production's copy and never a
// design an older page pulled from the maker's newer library record. The sheet passes the app's
// `settleProductionForSend`; here the settle is that function's write, `settleShowCopies` over the
// cloud's copies, without the cloud read or the durable commit around it.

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
const dir = mkdtempSync(path.join(tmpdir(), 'community-pack-settle-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const template = (name, html) => ({
  name, type: 'lower-third', html, css: '', js: '', assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }],
  resolution: { width: 1920, height: 1080 }, fps: 50,
});

async function withStore(run) {
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, [
    `export * from ${JSON.stringify(path.join(root, 'src/model/shows.ts'))};`,
    `export { createGraphic, updateGraphic, loadGraphics } from ${JSON.stringify(path.join(root, 'src/model/library.ts'))};`,
    `export { packSources, settledPackSource } from ${JSON.stringify(path.join(root, 'src/community/packSources.ts'))};`,
  ].join('\n'));
  const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const file = path.join(dir, `store-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, output[0].code);
  const stored = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => stored.get(k) ?? null,
    setItem: (k, v) => stored.set(k, String(v)),
    removeItem: (k) => stored.delete(k),
    key: (i) => [...stored.keys()][i] ?? null,
    get length() { return stored.size; },
  };
  try {
    return await run(await import(pathToFileURL(file).href));
  } finally {
    globalThis.localStorage = previous;
  }
}

const read = (store, id) => store.loadShows().find((s) => s.id === id);

/** A personal production whose copy (the cloud holds it) an older page then overwrote, unstamped,
 *  with the maker's newer library design. Answers the production and the cloud's copies. */
function pulledProduction(store) {
  const { doc } = store.createGraphic(template('Strap', '<p>production copy</p>'), { name: 'Strap', folder: 'Quiz' });
  const show = store.createShowNamed('Quiz night');
  assert.equal(store.addGraphicToShow(show.id, doc.template, { graphicId: doc.id }).error, null);
  const cloud = read(store, show.id).graphics;
  store.updateGraphic(doc.id, { template: template('Strap', '<p>newer library design</p>') });
  const pulled = { ...cloud[0], template: template('Strap', '<p>newer library design</p>'), savedAt: new Date(Date.now() + 1000).toISOString() };
  delete pulled.designAt;
  store.upsertShows([{ ...read(store, show.id), graphics: [pulled] }]);
  return { show, cloud };
}

test('a production pack carries the production\'s copy, not the maker\'s newer library design', async () => {
  await withStore(async (store) => {
    const { show, cloud } = pulledProduction(store);
    const source = store.packSources().find((s) => s.id === `production:${show.id}`);
    assert.equal(source.graphics[0].template.html, '<p>newer library design</p>', 'as stored, the pulled design');
    const asked = [];
    const settled = await store.settledPackSource(source, async (id) => {
      asked.push(id);
      return store.settleShowCopies(id, cloud).error;
    });
    assert.deepEqual(asked, [show.id]);
    assert.deepEqual(settled.graphics.map((g) => g.key), source.graphics.map((g) => g.key));
    assert.equal(settled.graphics[0].template.html, '<p>production copy</p>');
    assert.equal(read(store, show.id).graphics[0].template.html, '<p>production copy</p>', 'settled on this device too');
  });
});

test('a folder passes as it is, and a settle that could not check stops the send', async () => {
  await withStore(async (store) => {
    const { show } = pulledProduction(store);
    const folder = store.packSources().find((s) => s.kind === 'folder');
    assert.equal(await store.settledPackSource(folder, async () => assert.fail('a folder is not settled')), folder);
    const production = store.packSources().find((s) => s.id === `production:${show.id}`);
    await assert.rejects(store.settledPackSource(production, async () => 'The production could not be checked against the cloud. Try again.'), /could not be checked/);
  });
});
