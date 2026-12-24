// guards: cli/skill/noacg-graphic/references/show.md, src/control/deliveredSheets.ts, src/model/deliveredData.ts, src/control/sheetSource.ts
// The Google Sheets a delivery connects (docs/work-specs/agent-whole-show/spec.md D1, D2): the source and the
// bindings are the ones the page's reader writes, and a wrong one is refused by name. Pure: nothing is fetched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { readDeliveredSheets, sheetFields } = await import('../src/control/deliveredSheets.ts');
const { deliveredDataProblem, SHEET_SHAPES } = await import('../src/model/deliveredData.ts');
const { deliveredProduction, refusedOnExisting } = await import('../src/model/productionDelivery.ts');
const { sourcePaths } = await import('../src/model/productionData.ts');
const { sheetContent, sheetWrites } = await import('../src/control/sheetSource.ts');

const LINK = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit?usp=sharing#gid=42';
const sheet = (over = {}) => ({ name: 'Results', link: LINK, shape: 'values', ...over });
const graphics = [{ name: 'Winner', fields: ['f0', 'f1'], ownReader: false }];
const ROWS = [['score', '3-1'], ['Home. team', 'KuPS']];

test('every shape is connected under the leaves its reader writes', () => {
  const leaves = { values: ['values.score', 'values.Home team'], lines: ['lines'], schedule: ['lines'], credits: ['lines'], standings: ['rows', 'headers'] };
  for (const shape of SHEET_SHAPES) {
    const [one, two = one] = leaves[shape];
    const [read] = readDeliveredSheets([sheet({ shape })]);
    const request = { name: 'Gala', sheets: [read], data: { host: 'Anna' }, bindings: { Winner: { f0: `sheet.Results.${one}`, f1: `sheet.Results.${two}` } } };
    assert.equal(deliveredDataProblem(request, graphics), null, shape);
    let n = 0;
    const show = deliveredProduction({ id: 'p', at: '2026-12-24T10:00:00.000Z', mintId: () => `id-${++n}`, request, graphics: [{ id: 'lib', name: 'Winner', template: { type: 'lower-third', fields: [] } }] });
    const [source] = show.sources;
    assert.deepEqual(source, { id: source.id, kind: 'sheet', label: 'Results', config: { sheetId: '1AbCdEfGhIjKlMn', gid: '42', shape } });
    assert.ok(!('sheets' in show));
    const followed = sourcePaths(show.bindings, source.id);
    assert.equal(followed.length, 2, 'the studio finds what follows it, so the next edit keeps it');
    const written = sheetWrites(source.id, sheetContent(shape, ROWS), new Set(followed.map((f) => f.path)), {});
    assert.deepEqual(written.missing, [], `${shape}: the reader writes every followed path`);
  }
});

test('a sheet without a tab, a link elsewhere, and a path or sheet that would find nothing are refused by name', () => {
  for (const [raw, why] of [
    [sheet({ link: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit' }), /"Results": the link names no tab/],
    [sheet({ link: 'https://example.com/sheet#gid=0' }), /not a Google Sheets link/],
    [sheet({ link: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit?gid=0#gid=42' }), /names no one tab/],
    [sheet({ link: undefined }), /not a Google Sheets link/],
    [sheet({ name: 'a.b' }), /Sheet 1 needs a name/],
    [sheet({ shape: 'table' }), /`shape` is one of/],
    [sheet({ key: 'x' }), /has no `key`/],
    ['x', /must be a list/],
  ]) assert.match(readDeliveredSheets([raw]), why);
  assert.match(readDeliveredSheets([sheet(), sheet()]), /both named "Results"/);
  assert.match(readDeliveredSheets(Array.from({ length: 21 }, (_, i) => sheet({ name: `s${i}` }))), /At most 20/);

  const problem = (path, over = {}, more = {}) => deliveredDataProblem({ sheets: readDeliveredSheets([sheet(over)]), bindings: { Winner: { f0: path } }, ...more }, graphics);
  assert.match(problem('sheet.Other.values.score'), /no sheet is named "Other"\. The sheets: "Results"/);
  for (const leaf of ['score', 'values', 'values.', 'values.a.b', 'values.12', 'values. a']) assert.match(problem(`sheet.Results.${leaf}`), /read as values is followed by/, leaf);
  assert.match(problem('sheet.Results.rows', { shape: 'lines' }), /read as lines has "sheet\.Results\.lines"/);
  assert.match(problem('match.score', {}, { data: { match: { score: 1 } } }), /No field follows the sheet "Results"/);
  assert.match(problem('sheet.Results.values.a', {}, { data: { sheet: {} } }), /`data` holds "sheet"/);
  assert.equal(deliveredDataProblem({ data: { sheet: { a: 1 } }, bindings: { Winner: { f0: 'sheet.a' } } }, graphics), null, 'without sheets, a value of that name is a value');
  assert.match(refusedOnExisting({ name: 'News', sheets: [sheet()] }), /shared data comes with a new production/);
});

test('a field takes from a sheet only what Connect data offers it: no picture, and a list where the graphic draws one', async () => {
  const { fieldDescriptors } = await import('../src/control/controlModel.ts');
  const ftypes = ['textfield', 'textarea', 'number', 'dropdown', 'checkbox', 'color', 'filelist', 'hidden', 'caption', 'button', 'divider', 'instruction'];
  const template = (more = {}) => ({ name: 'G', js: '', html: '', css: '', fields: ftypes.map((ftype, i) => ({ field: `f${i}`, ftype, title: ftype, value: '' })), ...more });
  const offered = fieldDescriptors(template().fields).filter((d) => d.kind !== 'image').map((d) => d.key);
  const of = (type, more) => sheetFields({ type, template: template(more) });
  assert.deepEqual(Object.keys(of('lower-third')), offered, 'the fields the studio offers');

  const problem = (graphic, shape, field, leaf) => deliveredDataProblem({ sheets: readDeliveredSheets([sheet({ shape })]), bindings: { G: { [field]: `sheet.Results.${leaf}` } } }, [{ name: 'G', fields: ftypes.map((_, i) => `f${i}`), ownReader: false, sheetFields: graphic }]);
  const strap = of('lower-third');
  assert.equal(problem(strap, 'values', 'f0', 'values.a'), null);
  assert.match(problem(strap, 'values', 'f6', 'values.a'), /only a text, number, choice, switch or colour/);
  assert.match(problem(strap, 'values', 'f7', 'values.a'), /only a text/);
  assert.match(problem(strap, 'standings', 'f0', 'rows'), /takes no list, or one value/);
  assert.equal(problem(strap, 'credits', 'f1', 'lines'), null, 'a graphic made by hand may draw a list of its own');
  const board = of('results-board', { js: 'x-row-cells' });
  assert.equal(problem(board, 'standings', 'f2', 'rows'), null);
  assert.match(problem(board, 'standings', 'f2', 'headers'), /takes "sheet\.Results\.rows" of a sheet read as standings/);
  assert.match(problem(of('ticker'), 'schedule', 'f0', 'lines'), /of a sheet read as lines/);
});

test('the example an agent is given is one the door takes', async () => {
  const { productionRequestShape } = await import('../api/_lib/me/packageShape.ts');
  const guide = readFileSync(new URL('../cli/skill/noacg-graphic/references/show.md', import.meta.url), 'utf8');
  const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(guide)[1].replace('/d/…/', '/d/1AbCdEfGhIjKlMn/'));
  const read = productionRequestShape({ name: 'Gala', ...example }, [{ name: 'Winner', fields: ['f0', 'f1'], ownReader: false, sheetFields: { f0: ['values'], f1: ['values'] } }]);
  assert.deepEqual([read.ok, read.reason], [true, undefined]);
  assert.equal(read.request.cues.length, 6);
});
