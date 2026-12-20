import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import '../scripts/lib/tsResolve.mjs';

const { applyTables, importedTable, newTable, productionData, readLocal, suggestLinks } = await import('./data.ts');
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
