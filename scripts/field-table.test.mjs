// guards: src/control/fieldTable.ts, src/control/sheetTable.ts, src/control/sheetSource.ts, src/control/contentFormats.ts
//
// A graphic with many fields as a table: rows and columns read from the field titles, and the same
// table as a spreadsheet, written, read back and matched to its fields. The titles are those of two
// brackets made from one brief, which punctuate differently.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { clearedCells, clearedStore, fieldTable, tableCells } = await import('../src/control/fieldTable.ts');
const { tableSheet } = await import('../src/control/sheetTable.ts');
const { dataSheetRows, scalarTemplateRows } = await import('../src/control/contentFormats.ts');
const { offeredValues, sheetContent, sheetShapeFor } = await import('../src/control/sheetSource.ts');
const { proposeMapping } = await import('../src/model/productionData.ts');
const { parseDelimited, serializeCsv } = await import('../src/model/csv.ts');

const field = (label, i) => ({ key: `f${i}`, label, kind: /score|best of/i.test(label) ? 'number' : 'text', defaultValue: '' });
const fields = (labels) => labels.map(field);
const PLAYERS = [1, 2, 3, 4].flatMap((n) => ['upper', 'lower'].map((side) => [n, side]));
const COLONS = [
  'Title',
  ...PLAYERS.flatMap(([n, side]) => ['name', 'race', 'score'].map((what) => `Quarter-final ${n}, ${side} player: ${what}`)),
  'Semi-final 1, upper score (winner of quarter-final 1)',
  'Semi-final 1, lower score (winner of quarter-final 2)',
  'Final, upper score (winner of semi-final 1)',
  'Quarter-finals: best of',
  'Semi-finals: best of',
  'Final: best of',
  'Word over the winner',
];
const WORDS = [
  'Title',
  ...PLAYERS.flatMap(([n, side]) => ['player', 'race', 'score'].map((what) => `Quarter-final ${n}, ${side} ${what}`)),
  'Semi-final 1, upper score',
  'Final, upper score',
  'Final, lower score',
  'Word: final',
  'Final, best of',
];

test('a table is found with a colon and with the last word alone, later rounds in it', () => {
  const colons = fieldTable(fields(COLONS));
  assert.deepEqual(colons.columns, ['Name', 'Race', 'Score']);
  assert.equal(colons.rows.length, 11);
  assert.deepEqual(colons.rows[0], { section: 'Quarter-final 1', title: 'Upper player', note: null, cells: ['f1', 'f2', 'f3'] });
  assert.deepEqual(colons.rows[8], { section: 'Semi-final 1', title: 'Upper', note: 'winner of quarter-final 1', cells: [null, null, 'f25'] });
  assert.deepEqual(colons.before, ['f0']);
  assert.deepEqual(colons.after, ['f28', 'f29', 'f30', 'f31'], '"best of" is one column of its own, not a fourth');

  const words = fieldTable(fields(WORDS));
  assert.deepEqual(words.columns, ['Player', 'Race', 'Score']);
  assert.deepEqual(words.rows.slice(8).map((r) => `${r.section}, ${r.title}`), ['Semi-final 1, Upper', 'Final, Upper', 'Final, Lower']);
});

test('a table without a hole needs no number; anything less stays boxes', () => {
  const week = ['Monday', 'Tuesday', 'Wednesday'].flatMap((d) => [`${d} weather`, `${d} high`]);
  assert.deepEqual(fieldTable(fields(week)).columns, ['Weather', 'High']);
  for (const [why, labels] of [
    ['a hole', [...week.slice(0, 5), 'Headline']],
    ['two sides', ['Team A', 'Score A', 'Team B', 'Score B', 'Period', 'Clock']],
    ['a list of answers', ['Question', 'Answer A', 'Answer B', 'Answer C', 'Answer D']],
    ['one column', ['Player 1 name', 'Player 2 name', 'Player 3 name']],
    ['two fields for one cell', [...week, 'Monday weather']],
    ['nothing', []],
  ]) assert.equal(fieldTable(fields(labels)), null, why);
  assert.equal(fieldTable(fields(week).map((f) => ({ ...f, kind: 'lines' }))), null, 'text of several lines is no cell');
});

for (const [name, labels] of [['colons', COLONS], ['last words', WORDS]]) {
  test(`the sheet of a bracket reaches every field again (${name})`, () => {
    const all = fields(labels);
    const values = Object.fromEntries(all.map((f, i) => [f.key, f.kind === 'number' ? String(i) : `Value, "${i}"`]));
    const { rows, keys } = tableSheet(all, values);
    assert.deepEqual(rows[0], ['NoaCG table', ...fieldTable(all).columns]);
    assert.equal(rows[1][0], name === 'colons' ? 'Quarter-final 1, Upper player' : 'Quarter-final 1, Upper');
    const [head, ...body] = rows;
    const back = parseDelimited(serializeCsv(head, body), ',');
    const content = sheetContent('values', back);
    assert.deepEqual(content.problems, []);
    for (const f of all) assert.equal(content.leaves[`values.${keys[f.key]}`], values[f.key], f.label);
    // What Connect data proposes, with nothing picked by hand.
    for (const row of proposeMapping(all, offeredValues('s', 'values', content, 'sheet'), {}, () => false)) {
      assert.equal(row.path, `sheet.s.values.${keys[row.fieldId]}`, `${row.label}: ${row.status}`);
    }
  });
}

test('rows and columns may move, and what is not the graphic’s is left alone', () => {
  const all = fields(WORDS);
  const { rows, keys } = tableSheet(all, { f1: 'Serral', f3: '2', f0: 'Playoffs' });
  const cut = rows.findIndex((r) => r.length === 0);
  const [head, first, ...rest] = rows.slice(0, cut);
  const moved = [['', '', '', ''], ...rows.slice(cut + 1), [], ...[head, ...rest, first].map(([a, player, race, score]) => [a, score, 'my note', player, race])];
  moved.find((r) => r[0] === 'NoaCG table')[2] = '';
  const { leaves } = sheetContent('values', moved);
  assert.equal(leaves[`values.${keys.f1}`], 'Serral');
  assert.equal(leaves[`values.${keys.f3}`], '2');
  assert.equal(leaves[`values.${keys.f0}`], 'Playoffs');
  assert.ok(!Object.values(leaves).includes('my note'));
});

test('a title on two rows and a cell whose formula failed keep what the field has', () => {
  const all = fields(WORDS);
  const { rows, keys } = tableSheet(all, { f1: 'Serral', f4: 'Classic' });
  const twice = sheetContent('values', [...rows.slice(0, 2), rows[1], ...rows.slice(2)]);
  assert.ok(!(`values.${keys.f1}` in twice.leaves));
  assert.match(twice.problems.join(), /Upper Player is in B2 and B3, so it keeps its value/);
  const failed = sheetContent('values', rows.map((r, i) => (i === 2 ? [r[0], '', ...r.slice(2)] : r)), [{ row: 2, col: 1, text: '#REF!', fills: 'self' }]);
  assert.ok(!(`values.${keys.f4}` in failed.leaves));
  assert.deepEqual(failed.held, [`values.${keys.f4}`]);
  assert.equal(failed.leaves[`values.${keys.f1}`], 'Serral');
  assert.equal(failed.problems.length, 1);
});

test('titles in any language reach their fields, and never the column beside', () => {
  for (const [row, one, two] of [['Игрок', 'имя', 'счёт'], ['選手', '名前', '得点'], ['Ottelu', 'sää', 'sä'], ['Spiel', 'ßa', 'sa'], ['खिलाड़ी', 'नाम', 'अंक']]) {
    const all = fields([1, 2, 3].flatMap((n) => [one, two].map((what) => `${row} ${n}: ${what}`)));
    const { rows, keys } = tableSheet(all, Object.fromEntries(all.map((f) => [f.key, f.key])));
    const matched = (sheet) => proposeMapping(all, offeredValues('s', 'values', sheetContent('values', sheet), 'sheet'), {}, () => false);
    for (const m of matched(rows)) assert.equal(m.path, `sheet.s.values.${keys[m.fieldId]}`, m.label);
    const without = matched(rows.map((r) => r.slice(0, 2)));
    assert.deepEqual(without.map((m) => m.status), all.map((_, i) => (i % 2 ? 'unmatched' : 'name')), `${row}: a column taken away`);
  }
});

test('a remark on one column only would be lost in the table, so the graphic keeps the data template', () => {
  const all = fields([1, 2, 3].flatMap((n) => [`P ${n}: name`, `P ${n}: score (0-3)`]));
  assert.equal(fieldTable(all).rows.length, 3, 'the boxes are a table still');
  assert.equal(dataSheetRows(all, {})[0][0], 'Field ID');
});

test('a second table whose first cell was lost is not read under the headings of the first', () => {
  const sheet = [['NoaCG table', 'Name', 'Score'], ['F 1', 'Z', '5'], ['', '', 'a note'], ['F 2', 'Y', '4'], [], ['', 'Score', 'Name'], ['F 3', '3', 'X']];
  assert.deepEqual(sheetContent('values', sheet).leaves, { 'values.f 1 name': 'Z', 'values.f 1 score': '5', 'values.f 2 name': 'Y', 'values.f 2 score': '4' });
});

test('a graphic without such titles keeps the data template, and an ordinary sheet its reading', () => {
  const plain = fields(['Name', 'Role']);
  assert.deepEqual(dataSheetRows(plain, { f0: 'Anna' }), scalarTemplateRows(plain, { f0: 'Anna' }));
  assert.deepEqual(dataSheetRows(fields(WORDS), {})[0], ['NoaCG table', 'Player', 'Race', 'Score']);
  assert.deepEqual(sheetContent('values', [['Table', '3'], ['Values', '4']]).leaves, { 'values.Table': '3', 'values.Values': '4' });
  assert.equal(sheetShapeFor({ type: 'lower-third', template: { js: '' } }, dataSheetRows(fields(WORDS), {})), 'values');
});

test('Clear all: names empty, scores nought, a choice to its own none; what has no empty value is a clock or rides a button stays', () => {
  const cells = (n) => [
    { key: `n${n}`, label: `P ${n}: name`, kind: 'text' },
    { key: `s${n}`, label: `P ${n}: score`, kind: 'number', min: n === 1 ? 1 : undefined },
    { key: `r${n}`, label: `P ${n}: race`, kind: 'select', options: [{ value: 'Zerg' }, { value: 'Terran' }] },
    { key: `w${n}`, label: `P ${n}: seed`, kind: 'select', options: [{ value: 'A' }, { value: 'None' }] },
    { key: `o${n}`, label: `P ${n}: out`, kind: 'toggle' },
    { key: `c${n}`, label: `P ${n}: colour`, kind: 'color' },
  ];
  const all = [{ key: 'title', label: 'Title', kind: 'text' }, ...[1, 2, 3].flatMap(cells)];
  const row = (n) => ({ [`n${n}`]: '', [`s${n}`]: '0', [`w${n}`]: 'None', [`o${n}`]: '0' });
  const { n3, ...third } = row(3);
  assert.equal(n3, '');
  const { s2, ...second } = row(2);
  assert.equal(s2, '0');
  assert.deepEqual(clearedCells(all, tableCells(fieldTable(all)), [{ payload: ['n3'] }, {}], ['n9', 's2']), { ...row(1), s1: '1', ...second, ...third });
});

test('Undo knows each cue apart, keeps the first words of two clears, and leaves a cell written in since', () => {
  const store = clearedStore();
  store.cleared('a', { n1: 'Ann', s1: '5' });
  store.cleared('b', { n1: 'Bo' });
  store.wrote('a', ['s1', 'n2']);
  store.cleared('a', { n2: 'x' });
  assert.deepEqual(store.of('a'), { n1: 'Ann', n2: 'x' });
  assert.deepEqual(store.of('b'), { n1: 'Bo' });
  assert.deepEqual(store.of('c'), {});
});
