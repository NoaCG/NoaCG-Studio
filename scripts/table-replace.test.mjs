// guards: src/model/tableReplace.ts, src/model/shows.ts, src/control/cueData.ts
//
// A file brought in again replaces its table (#5421): what is counted, which rows and columns stay themselves, and
// when the save is refused.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const { planReplace, putBack, replaceWords, tablesNamed } = await import('../src/model/tableReplace.ts');
const { nextRow, cueDataRows } = await import('../src/control/cueData.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'table-replace-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k),
  key: (i) => [...stored.keys()][i] ?? null, get length() { return stored.size; },
};
const bundle = await rolldown({ input: path.join(root, 'src/model/shows.ts'), platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(path.join(dir, 'shows.mjs'), output[0].code);
const shows = await import(pathToFileURL(path.join(dir, 'shows.mjs')).href);


const tableOf = (columns, rows, extra = {}) => ({
  id: 't', name: 'artists', kind: 'generic', columns: columns.map((label, i) => ({ key: `c${i}`, label })),
  rows: rows.map((cells, i) => ({ id: `r${i}`, values: Object.fromEntries(cells.map((v, c) => [`c${c}`, v])) })), ...extra,
});
const fileOf = (header, ...rows) => ({ header, rows });
const plan = (table, file) => { let n = 0; return planReplace(table, file, () => `new${n++}`); };
const counts = ({ gone, changed, added, columns, same }) => ({ gone, changed, added, columns, same });
const artists = () => tableOf(['Name', 'Time', 'City'], [['Ana', '20.00', 'Porto'], ['Ñora Peña', '21.45', 'Sevilla'], ['Bo', '22.30', 'Oslo']]);

test('a changed, a new and a removed row are counted, and rows keep who they are', () => {
  const p = plan(artists(), fileOf(['Name', 'Time', 'City'], ['Cy', '19.00', 'Rome'], ['Ñora Peña', '22.00', 'Sevilla'], ['Ana', '20.00', 'Porto']));
  assert.deepEqual(counts(p), { gone: ['Bo'], changed: 1, added: 1, columns: [], same: false });
  assert.deepEqual(p.next.rows.map((r) => r.id), ['new0', 'r1', 'r0']);
  assert.deepEqual([p.next.id, p.next.name, p.next.kind], ['t', 'artists', 'generic']);
  assert.equal(p.next.rows[1].values.c1, '22.00');
  assert.equal(replaceWords(artists(), p, fileOf([], [], [], []), () => []), 'Replace “artists” (3 rows) with the file (3 rows)? 1 row removed (Bo), 1 changed, 1 new.');
});

test('the same file says so; the same rows in another order do not', () => {
  const t = artists();
  const rows = t.rows.map((r) => Object.values(r.values));
  assert.equal(plan(t, fileOf(['Name', 'Time', 'City'], ...rows)).same, true);
  const turned = plan(t, fileOf(['Name', 'Time', 'City'], ...rows.slice().reverse()));
  assert.equal(turned.same, false);
  const says = (p) => replaceWords(t, p, fileOf([], ...rows), () => []);
  assert.match(says(turned), /The same rows in another order\.$/);
  // Only columns that moved, or a heading written in another way.
  for (const head of [['Name', 'City', 'Time'], ['NAME', 'Time', 'City']]) {
    const p = plan(t, fileOf(head, ...rows.map(([n, time, city]) => (head[1] === 'City' ? [n, city, time] : [n, time, city]))));
    assert.deepEqual([p.same, says(p).split('? ')[1]], [false, 'The same rows.']);
  }
  // A cell that was never filled is an empty one.
  const open = tableOf(['Name', 'Time'], [['Ana']]);
  assert.equal(plan(open, fileOf(['Name', 'Time'], ['Ana', ''])).same, true);
});

test('columns are known by their names, wherever they stand, and a key is never used twice', () => {
  const t = { ...artists(), nextColumn: 7 };
  const p = plan(t, fileOf(['Stage', ' city ', 'NAME'], ['Main', 'Porto', 'Ana']));
  assert.deepEqual(p.next.columns, [{ key: 'c7', label: 'Stage' }, { key: 'c2', label: 'city' }, { key: 'c0', label: 'NAME' }]);
  assert.equal(p.next.nextColumn, 8);
  assert.deepEqual(counts(p), { gone: ['Ñora Peña', 'Bo'], changed: 0, added: 0, columns: ['Time'], same: false });
  assert.equal(p.next.rows[0].id, 'r0', 'a new column in front makes nobody new');
  assert.equal(putBack(t, p.next).nextColumn, 8);
  assert.match(replaceWords(t, p, fileOf([], []), (c) => (c === 'Time' ? ['Start'] : [])), /1 new column\. The file has no column “Time”, which fills Start, so it is removed\.$/);
});

test('two columns with one name stay two, in their order', () => {
  const t = tableOf(['Name', 'Votes', 'Votes'], [['Ana', '1', '2']]);
  const p = plan(t, fileOf(['Name', 'Votes', 'votes'], ['Ana', '1', '3']));
  assert.deepEqual(p.next.columns.map((c) => c.key), ['c0', 'c1', 'c2']);
  assert.deepEqual(p.next.rows[0].values, { c0: 'Ana', c1: '1', c2: '3' });
  const one = plan(t, fileOf(['Name', 'Votes'], ['Ana', '1']));
  assert.deepEqual(one.columns, ['Votes']);
  assert.match(replaceWords(t, one, fileOf([], []), () => ['Score']), /has fewer columns called “Votes”, so one is removed\.$/);
});

test('two rows with one name are two: one that goes is counted', () => {
  const t = tableOf(['Name', 'Time'], [['Ana', '1'], ['Ana', '2'], ['', '3']]);
  assert.deepEqual(counts(plan(t, fileOf(['Name', 'Time'], ['Ana', '1']))), { gone: ['Ana', ''], changed: 0, added: 0, columns: [], same: false });
  // The one that stays is the one that is the same, whichever comes first.
  const second = plan(t, fileOf(['Name', 'Time'], ['Ana', '2']));
  assert.deepEqual([second.gone, second.changed, second.next.rows[0].id], [['Ana', ''], 0, 'r1']);
  // A row is known by its first column, not by any other.
  assert.deepEqual(counts(plan(t, fileOf(['Name', 'Time'], ['Ana', '1'], ['Ana', '2'], ['Bo', '3']))), { gone: [''], changed: 0, added: 1, columns: [], same: false });
  // The row an empty table is made with is nobody's.
  assert.deepEqual(plan(tableOf(['Name'], [[]]), fileOf(['Name'], ['Ana'])).gone, []);
});

test('a file with only column names leaves one row to type into, and a blank heading is no column', () => {
  const p = plan(artists(), fileOf(['Name', '', 'Time', 'City']));
  assert.equal(p.gone.length, 3);
  assert.deepEqual(p.next.rows, [{ id: 'new0', values: {} }]);
  assert.deepEqual(plan(artists(), fileOf(['Name', '', 'Time', 'City'], ['Ana', 'x', '20.00', 'Porto'])).next.rows[0].values, { c0: 'Ana', c1: '20.00', c2: 'Porto' });
});

test('a second download is the same file, and another name is not', () => {
  const t = artists();
  for (const name of ['artists', ' Artists ', 'artists (1)', 'artists(12)']) assert.deepEqual(tablesNamed([t], name), [t], name);
  for (const name of ['artists 2', 'artists (old)', 'artist']) assert.deepEqual(tablesNamed([t], name), [], name);
  const group = { ...t, name: 'Group (1)' };
  assert.deepEqual(tablesNamed([group], 'Group (1)'), [group]);
  assert.deepEqual(tablesNamed([group], 'Group (2)'), []);
});

test('the next row goes on from the one loaded, and stops when that one is gone', () => {
  const fields = [{ key: 'f0', label: 'Name' }];
  const before = artists();
  const last = cueDataRows(fields, [before])[1].id;
  const after = plan(before, fileOf(['Name'], ['New'], ['Ñora Peña'], ['Bo'])).next;
  assert.equal(nextRow(cueDataRows(fields, [after]), 'A', last).values.f0, 'Bo');
  const without = plan(before, fileOf(['Name'], ['Ana'], ['Bo'])).next;
  assert.equal(nextRow(cueDataRows(fields, [without]), 'A', last), null);
  assert.equal(nextRow(cueDataRows(fields, [without]), 'A', null).values.f0, 'Ana');
  const bare = plan(before, fileOf(['City'], ['Porto'])).next;
  assert.equal(nextRow(cueDataRows(fields, [bare, { ...before, id: 'u' }]), 'A', last), null, 'nor does it go on in another table');
  // The other side of a two-sided graphic starts at the top, as before.
  const sided = cueDataRows([{ key: 'a', label: 'Name A' }, { key: 'b', label: 'Name B' }], [before]);
  assert.equal(nextRow(sided, 'B', sided.find((r) => r.side === 'A').id).side, 'B');
});

test('a replace is saved once over the table it was asked about, goes back, and refuses one that changed', () => {
  const show = shows.createShowNamed('Festival');
  const first = fileOf(['Name', 'Time'], ['Ana', '20.00'], ['Bo', '21.00']);
  const { datasetId } = shows.importShowDataset(show.id, first, { name: 'artists' });
  shows.importShowDataset(show.id, first, { name: 'other' });
  const read = () => shows.loadShows().find((s) => s.id === show.id);
  const table = () => read().datasets.find((d) => d.id === datasetId);
  const was = table();
  const other = read().datasets[1];
  const { next } = planReplace(was, fileOf(['Name', 'Time', 'City'], ['Bo', '22.00', 'Oslo']), () => 'n');
  assert.equal(shows.replaceShowDataset(show.id, was, next).error, null);
  assert.deepEqual(table(), next);
  assert.deepEqual(read().datasets[1], other);
  assert.equal(shows.replaceShowDataset(show.id, was, next).error, shows.TABLE_CHANGED, 'the same yes again');
  assert.equal(shows.replaceShowDataset(show.id, next, putBack(was, next)).error, null);
  assert.deepEqual(table().rows, was.rows);
  shows.updateDatasetRow(show.id, datasetId, was.rows[0].id, { c1: '20.30' });
  const edited = table();
  assert.equal(shows.replaceShowDataset(show.id, was, next).error, shows.TABLE_CHANGED);
  assert.deepEqual(table(), edited, 'nothing of it is lost');
  shows.removeShowDataset(show.id, datasetId);
  assert.equal(shows.replaceShowDataset(show.id, edited, next).error, shows.TABLE_CHANGED);
  assert.equal(read().datasets.length, 1);
});
