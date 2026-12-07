// guards: src/model/shows.ts
//
// A production table's columns (#3025): a removed column's values go with it, its key is never
// minted again, and a column added later starts empty instead of showing them again.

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
const dir = mkdtempSync(path.join(tmpdir(), 'dataset-columns-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null,
  setItem: (k, v) => stored.set(k, String(v)),
  removeItem: (k) => stored.delete(k),
  key: (i) => [...stored.keys()][i] ?? null,
  get length() { return stored.size; },
};
const bundle = await rolldown({ input: path.join(root, 'src/model/shows.ts'), platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const file = path.join(dir, 'shows.mjs');
writeFileSync(file, output[0].code);
const shows = await import(pathToFileURL(file).href);

/** A production with a four-column table and one row filled in every column. */
function table() {
  const show = shows.createShowNamed(`P ${Math.random()}`);
  const { datasetId } = shows.addShowDataset(show.id, 'generic');
  const ds = () => shows.loadShows().find((s) => s.id === show.id).datasets.find((d) => d.id === datasetId);
  while (ds().columns.length < 4) shows.addDatasetColumn(show.id, datasetId, 'More');
  const keys = ds().columns.map((c) => c.key);
  const rowId = ds().rows[0].id;
  shows.updateDatasetRow(show.id, datasetId, rowId, Object.fromEntries(keys.map((k) => [k, `value ${k}`])));
  return { show, datasetId, ds, keys };
}

test('a column added after the last one was removed starts empty (#3025)', () => {
  const { show, datasetId, ds, keys } = table();
  const last = keys.at(-1);
  shows.removeDatasetColumn(show.id, datasetId, last);
  assert.equal(ds().rows[0].values[last], undefined, 'the removed column takes its values');
  shows.addDatasetColumn(show.id, datasetId, 'Notes');
  const added = ds().columns.at(-1);
  assert.equal(added.label, 'Notes');
  assert.notEqual(added.key, last, 'a removed column key is never minted again');
  assert.equal(ds().rows[0].values[added.key] ?? '', '', 'the new column shows nothing');
  // The other columns keep theirs.
  for (const k of keys.slice(0, -1)) assert.equal(ds().rows[0].values[k], `value ${k}`);
});

test('values a removed column left behind in an older save do not show under a new column', () => {
  const { show, datasetId, ds, keys } = table();
  const last = keys.at(-1);
  // How an older build saved a removal: the column gone, its values still on the row.
  const raw = [...stored.keys()].find((k) => k.endsWith('spx-gfx-shows'));
  const saved = JSON.parse(stored.get(raw));
  const list = Array.isArray(saved) ? saved : saved.shows;
  const d = list.find((s) => s.id === show.id).datasets.find((x) => x.id === datasetId);
  d.columns = d.columns.filter((c) => c.key !== last);
  delete d.nextColumn;
  stored.set(raw, JSON.stringify(saved));
  assert.equal(ds().rows[0].values[last], `value ${last}`);
  shows.addDatasetColumn(show.id, datasetId, 'Notes');
  assert.equal(ds().columns.at(-1).key, last, 'the key is minted again');
  assert.equal(ds().rows[0].values[last] ?? '', '', 'the new column shows nothing');
});

test('a cell edit for a column removed meanwhile is dropped, not kept under a key nothing shows', () => {
  const { show, datasetId, ds, keys } = table();
  const gone = keys[1];
  const rowId = ds().rows[0].id;
  shows.removeDatasetColumn(show.id, datasetId, gone);
  shows.updateDatasetRow(show.id, datasetId, rowId, { [gone]: 'held' });
  assert.equal(ds().rows[0].values[gone], undefined);
  shows.updateDatasetRow(show.id, datasetId, rowId, { [keys[0]]: 'still a column' });
  assert.equal(ds().rows[0].values[keys[0]], 'still a column');
});
