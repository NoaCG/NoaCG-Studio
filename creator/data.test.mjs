import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import '../scripts/lib/tsResolve.mjs';

const { applyTables, importedTable, jsonTable, newTable, productionData, readJsonFile, readLocal, suggestLinks } =
  await import('./data.ts');
const { resolveBindings } = await import('../src/model/productionData.ts');
const graphic = (id) => ({
  id,
  template: {
    name: id,
    fields: [
      { field: 'f0', title: 'Name', value: 'Rita', ftype: 'textfield' },
      { field: 'f1', title: 'Score', value: '2', ftype: 'number' },
      { field: 'f2', title: 'Logo', value: 'unchanged.png', ftype: 'filelist' },
      { field: 'f3', title: 'Action', value: 'Press', ftype: 'button' },
    ],
  },
});
const id = graphic('Lower third');
const score = graphic('Scoreboard');
const project = { title: 'Draft', graphics: [id, score] };
const handleFor = (file) => ({ name: file.name, getFile: async () => file });

test('native table links stable field identifiers across graphics without rewriting the original project', () => {
  const table = newTable(id);
  assert.deepEqual(
    table.columns.map((c) => c.label),
    ['Name', 'Score'],
  );
  table.rows.push({ id: 'guest', values: { c0: 'Anna', c1: '8' } });
  table.selected = 'guest';
  const shared = suggestLinks(table, score, []);
  shared.columns[0].label = 'Presenter';
  const next = applyTables(project, [shared]);
  assert.equal(id.template.fields[0].value, 'Rita');
  for (const graphic of next.graphics) {
    assert.equal(graphic.template.fields[0].value, 'Anna');
    assert.equal(graphic.template.fields[1].value, '8');
    assert.equal(graphic.template.fields[2].value, 'unchanged.png');
  }
  const { data, bindings } = productionData(JSON.parse(JSON.stringify(next)));
  assert.deepEqual(resolveBindings(data, bindings), {
    'Lower third': { f0: 'Anna', f1: '8' },
    Scoreboard: { f0: 'Anna', f1: '8' },
  });
});

test('CSV import, refresh, explicit selection and private values excluded from Studio data', async () => {
  const file = new File(['\uFEFFName;Score;Internal\r\n"Koski; Elias";6;secret\r\nAino;3;private'], 'secret-sheet.csv');
  const read = await readLocal(handleFor(file));
  const table = suggestLinks(importedTable(read, file.name, undefined, 'personal-handle'), id, []);
  const initial = applyTables(project, [table]);
  const out = productionData(initial);
  assert.equal(out.data.creator[table.id].c0, 'Koski; Elias');
  assert.equal(out.data.creator[table.id].c1, '6');
  assert.doesNotMatch(JSON.stringify(out), /secret|Aino|personal-handle|private/);
  const updated = new File(['Score,Name,Internal\n7,Elias,secret\n2,Alex,private'], 'secret-sheet.csv');
  const refresh = importedTable(await readLocal(handleFor(updated)), file.name, table);
  assert.equal(refresh.columns[0].key, 'c1');
  assert.equal(refresh.selected, '');
  assert.throws(() => applyTables(initial, [refresh]), /Choose a row/);
  refresh.selected = refresh.rows[1].id;
  const deliver = productionData(applyTables(initial, [refresh]));
  assert.deepEqual(deliver.bindings, out.bindings);
  assert.equal(deliver.data.creator[table.id].c0, 'Alex');
  assert.equal(initial.graphics[0].template.fields[0].value, 'Koski; Elias');
});

test('reload failures, missing fields and bad numeric cells preserve the last accepted row', async () => {
  const table = newTable(id);
  const read = await readLocal({ name: 'roster.csv', getFile: () => Promise.reject(new Error('missing')) });
  assert.throws(() => importedTable(read, 'roster.csv', table), /read/);
  assert.throws(() => importedTable({ ok: true, rows: [['Score'], ['6']] }, 'a.csv', table), /Missing column/);
  assert.throws(
    () =>
      importedTable(
        {
          ok: true,
          rows: [
            ['Name', 'name'],
            ['A', 'B'],
          ],
        },
        'a.csv',
      ),
    /different name/,
  );
  const broken = structuredClone(table);
  broken.rows[0].values.c1 = 'invalid';
  assert.throws(() => applyTables(project, [broken]), /Score/);
  assert.equal(applyTables(project, [table]).graphics[0].template.fields[1].value, '2');
});

test('Excel first worksheet supplies a real mapped value', async () => {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Roster"/></sheets></workbook>');
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet><sheetData><row><c t="inlineStr"><is><t>Name</t></is></c></row>' +
      '<row><c t="inlineStr"><is><t>Hanna</t></is></c></row></sheetData></worksheet>',
  );
  const xlsx = new File([await zip.generateAsync({ type: 'uint8array' })], 'roster.xlsx');
  const table = importedTable(await readLocal(handleFor(xlsx)), xlsx.name);
  const linked = suggestLinks(table, id, []);
  assert.equal(applyTables(project, [linked]).graphics[0].template.fields[0].value, 'Hanna');
});

test('Sheet reader validates the host, drops pasted query tokens, and refuses unreadable sources', async () => {
  const { sheetTable } = await import('./data.ts');
  const called = [];
  const read = async (url, options) => {
    called.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    return new Response('Name,Score\nAnni,3');
  };
  await assert.rejects(() => sheetTable('https://example.org/', undefined, read), /Google Sheets link/);
  const url = 'https://docs.google.com/spreadsheets/d/sheetid12345/edit?key=private#gid=99';
  const first = await sheetTable(url, undefined, read);
  assert.deepEqual(called, ['https://docs.google.com/spreadsheets/d/sheetid12345/export?format=csv&gid=99']);
  assert.doesNotMatch(JSON.stringify(first), /private/);
  const second = await sheetTable(first.source.sheet, first, read);
  assert.equal(first.selected, second.selected);
  assert.equal(first.rows[0].values.c0, 'Anni');
  await assert.rejects(
    () => sheetTable(first.source.sheet, first, async () => new Response('<html>Sign in</html>')),
    /private data/,
  );
  await assert.rejects(
    () => sheetTable(first.source.sheet, first, async () => new Response('a'.repeat(1_000_001))),
    /too large/,
  );
  const out = productionData({ ...project, tables: [suggestLinks(first, id, [])] });
  assert.doesNotMatch(JSON.stringify(out), /sheetid12345/);
});

test('Studio tree round trip keeps selected paths, shares values and excludes all other leaves', async () => {
  const values = { election: { district: 'Central', votes: 109, private: 'Internal only' } };
  const file = new File([JSON.stringify(values)], 'private.json');
  const snapshot = await readJsonFile(handleFor(file));
  snapshot.links = project.graphics.flatMap((g) => [
    { graphicId: g.id, field: 'f0', column: 'c0' },
    { graphicId: g.id, field: 'f1', column: 'c1' },
  ]);
  const saved = JSON.parse(JSON.stringify(applyTables(project, [snapshot])));
  const pack = productionData(saved);
  assert.deepEqual(pack.data, { election: { district: 'Central', votes: 109 } });
  assert.doesNotMatch(JSON.stringify(pack), /private|Internal/);
  const updated = jsonTable('{"election":{"votes":117,"district":"West"}}', 'revised.json', saved.tables[0]);
  assert.equal(updated.selected, snapshot.selected);
  assert.deepEqual(productionData(saved), pack);
  const accepted = applyTables(saved, [updated]);
  const next = productionData(accepted);
  assert.deepEqual(next.bindings, pack.bindings);
  assert.deepEqual(resolveBindings(next.data, next.bindings), {
    'Lower third': { f0: 'West', f1: '117' },
    Scoreboard: { f0: 'West', f1: '117' },
  });
  assert.deepEqual(next.data, { election: { votes: 117, district: 'West' } });
  assert.throws(() => jsonTable('{"election":{"district":"Lost"}}', file.name, updated), /Missing column/);
  assert.throws(() => jsonTable('{"Election":{"district":"Lost","votes":5}}', file.name, updated), /Missing column/);
  assert.throws(() => jsonTable('[{"name":"new"}]', file.name, updated), /shape/);
  assert.deepEqual(productionData(saved), pack);
});

test('Stable keys keep a corrected row through reordering and fail closed for absent or ambiguous IDs', () => {
  const list = (rows, previous) => jsonTable(JSON.stringify(rows), 'results.json', previous);
  const first = { ID: 'a', Name: 'First', Score: 1 };
  const second = { ID: 'b', Name: 'Second', Score: 2 };
  const table = suggestLinks(list([first, second]), id, []);
  table.keyColumn = 'c0';
  table.selected = table.rows[1].id;
  const before = applyTables(project, [table]);
  const refresh = list([{ Score: 10, Name: 'Updated', ID: 'b' }, first], table);
  assert.equal(refresh.rows[0].id, table.selected);
  assert.equal(refresh.selected, table.selected);
  assert.equal(refresh.rows[1].id, table.rows[0].id);
  const after = applyTables(before, [refresh]);
  assert.equal(after.graphics[0].template.fields[0].value, 'Updated');
  assert.equal(after.graphics[0].template.fields[1].value, '10');
  assert.equal(before.graphics[0].template.fields[1].value, '2');
  assert.throws(() => list([first, { ...second, ID: ' a ' }], table), /unique/);
  assert.throws(() => list([{ ...first, ID: '' }], table), /unique/);
  assert.throws(() => list([{ Name: 'First', Score: 1 }], table), /ID column/);
  const missing = list([first], table);
  assert.equal(missing.selected, '');
  assert.throws(() => applyTables(before, [missing]), /Choose a row/);
  const noKey = { ...table, keyColumn: undefined };
  assert.equal(list([second, second], noKey).selected, '');
  assert.equal(list([first, { ...second, Score: 5 }], noKey).selected, '');
});

test('Malformed or conflicting Studio fields cannot replace the last accepted data', async () => {
  for (const text of [
    '{"foo.bar":1}',
    '{"constructor":2}',
    '{"__proto__":1}',
    '{"foo":null}',
    '{"noacgBoard":{"id":"x"}}',
    '{"list":[1,2]}',
    '{"foo":1e999}',
    '{"a":',
    '[{"name":1},{"other":2}]',
    '[{"name":null}]',
    '[]',
  ])
    assert.throws(() => jsonTable(text, 'invalid.json'));
  await assert.rejects(() => readJsonFile(handleFor(new File(['x'.repeat(1_000_001)], 'big.json'))), /1 MB/);
  const link = (text, graphicId) => ({
    ...jsonTable(text, 'input.json'),
    links: [{ graphicId, field: 'f0', column: 'c0' }],
  });
  const a = link('{"game":{"name":"Winner"}}', id.id);
  const b = link('{"game":"Title"}', score.id);
  const c = link('{"game":{"name":"Runner up"}}', score.id);
  for (const tables of [
    [a, b],
    [b, a],
    [a, c],
  ]) {
    assert.throws(() => applyTables(project, tables), /Unlink one source/);
  }
  assert.equal(id.template.fields[0].value, 'Rita');
});
