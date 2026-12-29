// guards: src/control/wholeGraphic.ts, src/control/sheetSource.ts, api/_lib/dataTick.ts
//
// A GRAPHIC KEEPS ITS OLD VALUES WHOLE WHEN A CELL IS BROKEN (docs/work-specs/type-on-graphic/spec.md,
// Part 6; #4898). Everything goes through `nextReadState`, which the browser reader and the server tick
// share: a small world keeps the production's data and what was last written, and each `read` is one read.
import './lib/tsResolve.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const { cellName, createSheetReader, initialStatus, missedStatus, nextReadState, patchOf, pathValue, readSheet } = await import('../src/control/sheetSource.ts');
const { connectedFields } = await import('../src/control/sourceMapping.ts');
const { readCsvFile } = await import('../src/control/fileSource.ts');
const { followedGraphics, namePaths, shownKey, WAITING_MAX, waitingWords } = await import('../src/control/wholeGraphic.ts');
const { fieldDescriptors } = await import('../src/control/controlModel.ts');
const { applyPatch, getPath, patchForPath, sourcePaths } = await import('../src/model/productionData.ts');
const { parsePack } = await import('../src/packs/graphicsPack.ts');
const { createPlayoutSession } = await import('../src/control/playoutSession.ts');
const { createProductionDataSession } = await import('../src/control/productionDataSession.ts');
const { runDataTick } = await import('../api/_lib/dataTick.ts');

const FTYPE = { text: 'textfield', number: 'number', lines: 'textarea', image: 'filelist', toggle: 'checkbox' };
const DISTRICT = { District: [['District', 'text'], ['Counted', 'number'], ['Candidates', 'lines']] };
const SCOREBUG = [['Team A', 'text'], ['Score A', 'number'], ['Team B', 'text'], ['Score B', 'number'], ['Clock', 'text'], ['Sponsor', 'text']];
const HARBOUR = { District: 'Harbour ward', Counted: '100', Candidates: 'Ida Falkner, 1204' };
const MILL = { District: 'Mill ward', Counted: '82.5', Candidates: 'Ola Berg, 990' };
const NA = '#N/A';

const quote = (text) => `"${text.replace(/"/g, '""')}"`;
const csvOf = (values) => ['Name,Value', ...(Array.isArray(values) ? values : Object.entries(values)).map(([k, v]) => `${quote(k)},${quote(v)}`)].join('\n');
const sheetRead = (values) => readSheet(async () => ({ ok: true, status: 200, text: async () => csvOf(values) }), { sheetId: 'x', gid: '0' }, AbortSignal.timeout(1000));
/** The rows an Excel file gives: a broken cell is empty, and named beside them. */
const excelRead = async (values) => {
  const entries = Object.entries(values);
  return { ok: true, rows: [['Name', 'Value'], ...entries.map(([k, v]) => [k, v === NA ? '' : v])], noValue: entries.flatMap(([, v], i) => (v === NA ? [{ row: i + 1, col: 1, why: NA }] : [])) };
};
const textRead = async (values) => readCsvFile(csvOf(values));

/** `graphics`: name -> its fields in order, [label, kind, followed?]; each field follows the row of its label. */
function world(graphics, { kind = 'sheet', reads = sheetRead } = {}) {
  const pathOf = (label) => `${kind}.s1.values.${label}`;
  const fields = Object.fromEntries(Object.entries(graphics).map(([g, list]) => [g, fieldDescriptors(list.map(([label, k], i) => ({ field: `f${i}`, ftype: FTYPE[k], title: label, value: '' })))]));
  const bindings = Object.fromEntries(Object.entries(graphics).map(([g, list]) => [g, Object.fromEntries(list.flatMap(([label, , off], i) => (off === false ? [] : [[`f${i}`, pathOf(label)]])))]));
  const fieldsOf = (g) => fields[g] ?? null;
  const w = {
    bindings,
    tree: {},
    state: { snapshot: {}, content: null, status: initialStatus('this') },
    writes: {},
    /** One read. `blind`: by a reader that does not know the production's data (the server). */
    read: async (values, { blind = false } = {}) => {
      const result = values === null ? { ok: false, error: 'no answer', fix: '' } : await reads(values);
      const turned = nextReadState(w.state, result, {
        sourceId: 's1',
        shape: 'values',
        connected: new Set(sourcePaths(bindings, 's1').map((p) => p.path)),
        accept: (path, text) => pathValue(connectedFields(bindings, path, fieldsOf), text),
        graphics: followedGraphics(bindings, 's1', fieldsOf),
        shown: blind ? undefined : (path) => getPath(w.tree, path),
      }, 1000, 'this');
      w.state = turned.next;
      w.put(turned.writes);
      w.writes = Object.fromEntries(Object.entries(turned.writes).map(([p, v]) => [p.split('.').slice(3).join('.'), v]));
      return w.writes;
    },
    put: (writes) => { for (const [path, text] of Object.entries(writes)) w.tree = applyPatch(w.tree, patchForPath(path, text)); },
    type: (label, text) => w.put({ [pathOf(label)]: text }),
    press: () => w.put(w.state.status.waiting.writes),
    says: (onAir) => waitingWords(w.state.status.waiting, onAir),
  };
  return w;
}

for (const [name, options, cell] of [
  ['a Google Sheet', { reads: sheetRead }, 'B4 (#N/A)'],
  ['an Excel file', { kind: 'file', reads: excelRead }, 'B4 (#N/A)'],
  ['a text file', { kind: 'file', reads: textRead }, 'B4 (#N/A)'],
]) {
  test(`${name}: a new name with a broken cell leaves the graphic whole, and the repair changes all of it in one update`, async () => {
    const w = world(DISTRICT, options);
    assert.deepEqual(await w.read(HARBOUR), HARBOUR);
    for (let i = 0; i < 3; i += 1) assert.deepEqual(await w.read({ ...MILL, Candidates: NA }), {});
    assert.deepEqual(w.says(), [`District keeps its old values until ${cell} is fixed`]);
    assert.equal(w.state.status.problems[0], w.says()[0], 'the source’s line says it first');
    assert.deepEqual(w.says((g) => g === 'District'), [`On air: District keeps its old values until ${cell} is fixed`]);
    assert.deepEqual(await w.read(MILL), MILL);
    assert.equal(w.state.status.waiting, undefined);
    assert.deepEqual(w.state.status.problems, []);
  });
}

test('the name goes back: nothing waits, and nothing was ever written', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  await w.read({ ...MILL, Candidates: NA });
  assert.deepEqual(await w.read(HARBOUR), {});
  assert.equal(w.state.status.waiting, undefined);
});

test('what a graphic waits for: a missing row, a name that stands twice, a value the field cannot hold', async () => {
  for (const [read, cell] of [
    [{ District: 'Mill ward', Counted: '82.5' }, 'Candidates (missing)'],
    [[['District', 'Mill ward'], ['Counted', '82.5'], ['Candidates', 'a'], ['Candidates', 'b']], 'Candidates (twice)'],
    [{ ...MILL, Counted: 'most' }, 'Counted (“most”)'],
  ]) {
    const w = world(DISTRICT);
    await w.read(HARBOUR);
    assert.deepEqual(await w.read(read), {});
    assert.deepEqual(w.says(), [`District keeps its old values until ${cell} is fixed`]);
  }
});

test('a lost name: other words, a list or a picture wait with it, and numbers alone go on', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  assert.deepEqual(await w.read({ ...MILL, District: NA }), {});
  assert.deepEqual(w.says(), ['District keeps its old values until B2 (#N/A) is fixed']);
  assert.deepEqual(await w.read({ ...HARBOUR, District: NA, Counted: '100.5' }), { Counted: '100.5' }, 'a live count goes on');
  assert.equal(w.state.status.waiting, undefined);

  const bug = world({ Scorebug: SCOREBUG });
  const score = { 'Team A': 'Larks', 'Score A': '1', 'Team B': 'Otters', 'Score B': '0', Clock: '8:00', Sponsor: 'Weir Lane' };
  await bug.read(score);
  assert.deepEqual(await bug.read({ ...score, 'Team A': NA, 'Score A': '2', Clock: '7:59' }), { 'Score A': '2', Clock: '7:59' });
});

test('a broken cell that names nobody never stops a live score', async () => {
  const w = world({ Scorebug: SCOREBUG });
  const score = { 'Team A': 'Larks', 'Score A': '1', 'Team B': 'Otters', 'Score B': '0', Clock: '8:00', Sponsor: 'Weir Lane' };
  await w.read(score);
  assert.deepEqual(await w.read({ ...score, 'Score A': '2', Sponsor: NA }), { 'Score A': '2' });
  assert.deepEqual(await w.read({ ...score, 'Score A': '3', Clock: '7:01', Sponsor: NA }), { 'Score A': '3', Clock: '7:01' });
  // The next match, let through by the button: its score then goes on as well.
  const next = { ...score, 'Team A': 'Gulls', 'Score A': '0', Sponsor: NA };
  assert.deepEqual(await w.read(next), {});
  w.press();
  await w.read(next);
  assert.equal(w.state.status.waiting, undefined);
  assert.deepEqual(await w.read({ ...next, 'Score A': '1' }), { 'Score A': '1' });
});

test('only the second team changes: its old score never stands under the new name', async () => {
  const w = world({ Scorebug: SCOREBUG });
  const score = { 'Team A': 'Larks', 'Score A': '1', 'Team B': 'Otters', 'Score B': '4', Clock: '8:00', Sponsor: '' };
  await w.read(score);
  assert.deepEqual(await w.read({ ...score, 'Score A': '0', 'Team B': 'Gulls', 'Score B': NA }), {});
});

test('a cell that never had a value, or an empty one, holds nothing', async () => {
  const w = world(DISTRICT);
  assert.deepEqual(await w.read({ ...HARBOUR, Candidates: NA }), { District: 'Harbour ward', Counted: '100' });
  assert.deepEqual(await w.read({ ...MILL, Candidates: NA }), { District: 'Mill ward', Counted: '82.5' });
  const empty = world(DISTRICT);
  await empty.read({ ...HARBOUR, Candidates: '' });
  assert.deepEqual(await empty.read({ ...MILL, Candidates: NA }), { District: 'Mill ward', Counted: '82.5' });
  // Unless the operator put something there meanwhile: that is what would stay on screen.
  empty.type('Candidates', 'Typed');
  assert.deepEqual(await empty.read({ ...HARBOUR, Candidates: NA }), {});
});

test('a field connected while its graphic waits comes with the rest', async () => {
  const w = world({ District: [...DISTRICT.District, ['Photo', 'image']] });
  delete w.bindings.District.f3;
  await w.read(HARBOUR);
  await w.read({ ...MILL, Candidates: NA, Photo: 'mill.png' });
  w.bindings.District.f3 = 'sheet.s1.values.Photo';
  assert.deepEqual(await w.read({ ...MILL, Candidates: NA, Photo: 'mill.png' }), {});
  assert.deepEqual(await w.read({ ...MILL, Photo: 'mill.png' }), { ...MILL, Photo: 'mill.png' });
});

test('two graphics: one that shares nothing goes on; a shared name waits whole; a shared number waits alone', async () => {
  const score = { 'Team A': 'Larks', 'Score A': '1', 'Team B': 'Otters', 'Score B': '0', Clock: '8:00', Sponsor: 'Weir Lane' };
  const apart = world({ ...DISTRICT, Scorebug: SCOREBUG });
  await apart.read({ ...HARBOUR, ...score });
  assert.deepEqual(await apart.read({ ...MILL, Candidates: NA, ...score, 'Score A': '2' }), { 'Score A': '2' });
  assert.equal(apart.says().length, 1);

  const named = world({ Lineup: [['Team A', 'text'], ['Players', 'lines']], Scorebug: SCOREBUG });
  await named.read({ ...score, Players: 'Ravi' });
  assert.deepEqual(await named.read({ ...score, 'Team A': 'Gulls', 'Score A': '0', Players: NA }), {}, 'no new team above the old score');
  assert.deepEqual(named.says((g) => g === 'Scorebug'), [
    'On air: Scorebug keeps its old values, waiting with Lineup for B8 (#N/A)',
    'Lineup keeps its old values until B8 (#N/A) is fixed',
  ]);
  assert.deepEqual(await named.read({ ...score, 'Team A': 'Gulls', 'Score A': '0', Players: 'Kofi' }), { 'Team A': 'Gulls', 'Score A': '0', Players: 'Kofi' });

  const number = world({ Player: [['Player', 'text'], ['Photo', 'image'], ['Score A', 'number']], Scorebug: SCOREBUG });
  await number.read({ ...score, Player: 'Ida', Photo: 'ida.png' });
  assert.deepEqual(await number.read({ ...score, 'Score A': '2', Clock: '7:00', Player: 'Ola', Photo: NA }), { Clock: '7:00' });
  assert.deepEqual(number.says((g) => g === 'Scorebug')[0], 'On air: Scorebug keeps its old Score A, waiting with Player for B9 (#N/A)');
});

test('a chain of three waits together, however the graphics are ordered', async () => {
  const three = { C: [['Coach', 'text'], ['City', 'text']], B: [['Team', 'text'], ['City', 'text']], A: [['Team', 'text'], ['Players', 'lines']] };
  const w = world(three);
  await w.read({ Coach: 'Ada', City: 'Oslo', Team: 'Larks', Players: 'Ravi' });
  assert.deepEqual(await w.read({ Coach: 'Bo', City: 'Bergen', Team: 'Gulls', Players: NA }), {});
  assert.deepEqual(w.state.status.waiting.graphics.map((g) => [g.graphic, g.with]), [['A', undefined], ['B', 'A'], ['C', 'A']]);
});

test('the name changes twice: the second one, all good, goes out whole', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  await w.read({ ...MILL, Candidates: NA });
  const quay = { District: 'Quay ward', Counted: '10', Candidates: 'Bo Lind, 4' };
  assert.deepEqual(await w.read(quay), quay);
});

test('it goes on waiting through a failed read, another reader and Publish', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  const broken = { ...MILL, Candidates: NA };
  await w.read(broken);
  await w.read(null);
  assert.equal(w.says().length, 1, 'a failed read keeps the line and its button');
  assert.deepEqual(await w.read(broken, { blind: true }), {}, 'the server knows it from what was last written');
  // Publish starts with nothing written: the production's data still shows the old name.
  w.state = { snapshot: {}, content: null, status: initialStatus('this') };
  assert.deepEqual(await w.read(broken), {});
  // And a reader that has neither (a page that closed before its first read, then the server) waits too.
  w.state = { snapshot: {}, content: null, status: initialStatus('server') };
  assert.deepEqual(await w.read(broken, { blind: true }), {});
  assert.deepEqual(await w.read(broken, { blind: true }), {});
  assert.deepEqual(await w.read(MILL, { blind: true }), MILL);
});

test('the button: the new values go out, then one by one; the next name asks again', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  await w.read({ ...MILL, Candidates: NA });
  assert.deepEqual(w.state.status.waiting.writes, { 'sheet.s1.values.District': 'Mill ward', 'sheet.s1.values.Counted': '82.5' });
  w.press();
  await w.read({ ...MILL, Counted: '83', Candidates: NA });
  assert.equal(w.state.status.waiting, undefined);
  assert.deepEqual(w.tree.sheet.s1.values, { District: 'Mill ward', Counted: '83', Candidates: HARBOUR.Candidates });
  assert.deepEqual(await w.read({ ...MILL, Counted: '84', Candidates: NA }, { blind: true }), { Counted: '84' }, 'the server goes on from there');
  assert.deepEqual(await w.read({ District: 'Quay ward', Counted: '1', Candidates: NA }), {});
});

test('a cell that was broken already when nothing was kept: the server waits at the next name', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  // Published: the page's first read finds the cell broken under the same name.
  w.state = { snapshot: {}, content: null, status: initialStatus('this') };
  await w.read({ ...HARBOUR, Candidates: NA });
  assert.equal(w.state.status.waiting, undefined);
  assert.deepEqual(await w.read({ ...MILL, Candidates: NA }, { blind: true }), {});
  assert.deepEqual(await w.read(MILL, { blind: true }), MILL);
  assert.ok(!Object.keys(w.state.snapshot).some((key) => key.startsWith('#')), 'nothing is remembered once it is read');

  // The same for a value typed over an empty one.
  const typed = world(DISTRICT);
  await typed.read({ ...HARBOUR, Candidates: '' });
  typed.type('Candidates', 'Typed');
  await typed.read({ ...HARBOUR, Candidates: NA });
  assert.deepEqual(await typed.read({ ...MILL, Candidates: NA }, { blind: true }), {});
});

test('a press for a lost name is remembered although a number moved on meanwhile', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  await w.read({ ...MILL, District: NA });
  const older = w.state.status.waiting.writes;
  await w.read({ ...MILL, District: NA, Counted: '83' });
  w.put(older);
  await w.read({ ...MILL, District: NA, Counted: '84' });
  assert.equal(w.state.status.waiting, undefined);
  assert.deepEqual(await w.read({ ...MILL, District: NA, Counted: '84', Candidates: 'Ola Berg, 999' }), { Candidates: 'Ola Berg, 999' });
});

/** Harbour on screen, a Publish (nothing kept), and one read by a page. */
async function published(values) {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  w.state = { snapshot: {}, content: null, status: initialStatus('this') };
  await w.read(values);
  return w;
}

test('the name was broken at the first read after Publish: the server knows which one is on screen', async () => {
  const lost = await published({ ...HARBOUR, District: NA });
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await lost.read({ ...MILL, District: NA }, { blind: true }), {});
  assert.deepEqual(lost.says(), ['District keeps its old values until B2 (#N/A) is fixed']);

  const back = await published({ ...HARBOUR, District: NA });
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await back.read({ ...MILL, Candidates: NA }, { blind: true }), {});
  assert.deepEqual(await back.read(MILL, { blind: true }), MILL);
});

test('what the server reads and is on screen already is never taken for a press', async () => {
  const w = await published({ ...HARBOUR, Candidates: NA });
  await w.read({ ...HARBOUR, District: NA }, { blind: true });
  assert.equal(w.state.status.waiting, undefined);
  assert.deepEqual(await w.read({ ...MILL, District: NA }), {});
  assert.equal(w.state.status.waiting.graphics.length, 1);
});

test('two graphics share a value after Publish: a reader without the data holds the new name of both', async () => {
  const w = world({ Card: [['Player', 'text'], ['Photo', 'image'], ['Score A', 'number']], Bug: [['Team A', 'text'], ['Score A', 'number']] });
  await w.read({ Player: 'Ida', Photo: 'ida.png', 'Score A': '100', 'Team A': 'Larks' });
  w.state = { snapshot: {}, content: null, status: initialStatus('this') };
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await w.read({ Player: 'Ola', Photo: NA, 'Score A': '0', 'Team A': 'Gulls' }, { blind: true }), {});
  assert.equal(w.state.status.waiting.graphics.length, 2);
});

test('after a press and a failed read the server knows the name that was let through', async () => {
  const waiting = async () => {
    const w = await published({ ...MILL, Candidates: NA });
    w.press();
    await w.read(null);
    return w;
  };
  const same = await waiting();
  assert.deepEqual(await same.read({ ...MILL, Counted: '83', Candidates: NA }, { blind: true }), { Counted: '83' });
  const back = await waiting();
  assert.deepEqual(await back.read({ ...HARBOUR, Candidates: NA }, { blind: true }), {});
});

test('what the server held without knowing the screen is no press when it was on screen already', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  w.state = { snapshot: {}, content: null, status: initialStatus('this') };
  await w.read({ ...HARBOUR, Candidates: NA }, { blind: true });
  assert.ok(w.state.status.waiting);
  await w.read(null);
  assert.equal(w.state.status.waiting, undefined);
  assert.deepEqual(await w.read({ ...MILL, Candidates: NA }, { blind: true }), {});
});

test('after Publish a graphic with only numbers goes on, all but the value it shares', async () => {
  const w = world({ Card: [['Player', 'text'], ['Photo', 'image'], ['Score A', 'number']], Board: [['Score A', 'number'], ['Score B', 'number']] });
  await w.read({ Player: 'Ida', Photo: 'ida.png', 'Score A': '100', 'Score B': '90' });
  w.state = { snapshot: {}, content: null, status: initialStatus('this') };
  assert.deepEqual(await w.read({ Player: 'Ola', Photo: NA, 'Score A': '0', 'Score B': '91' }, { blind: true }), { 'Score B': '91' });
});

test('random reads by pages and the server, and Publish: one name never stands above another’s figures', async () => {
  let seed = 7;
  const pick = (n) => (seed = (seed * 48271) % 2147483647) % n;
  let waited = 0;
  const two = { ...DISTRICT, Leader: [['Leader', 'text'], ['Photo', 'image'], ['Candidates', 'lines']] };
  const labels = ['District', 'Candidates', 'Leader', 'Photo'];
  for (let run = 0; run < 1500; run += 1) {
    const w = world(two);
    const said = [];
    const of = (n) => ({ District: `Ward ${n}`, Counted: '1', Candidates: `Person ${n}, 1`, Leader: `Leader ${n}`, Photo: `p${n}.png` });
    await w.read(of(0));
    for (let step = 0, ward = 0; step < 8; step += 1) {
      if (pick(5) === 0) w.state = { snapshot: {}, content: null, status: initialStatus('this') };
      ward = pick(3) === 0 ? pick(4) : ward;
      const values = { ...of(ward), Counted: `${pick(9)}` };
      for (const label of labels) if (pick(5) === 0) values[label] = NA;
      const blind = pick(2) === 0;
      await w.read(pick(8) === 0 ? null : values, { blind });
      said.push(`${blind ? 'server' : 'page'} ${JSON.stringify(values)}`);
      if (w.state.status.waiting) waited += 1;
      const on = (label) => getPath(w.tree, `sheet.s1.values.${label}`).match(/\d/)[0];
      assert.deepEqual([on('District'), on('Leader'), on('Photo')], Array(3).fill(on('Candidates')), said.join('\n'));
    }
  }
  assert.ok(waited > 1000, `${waited} reads waited`);
});

test('a name typed over an empty cell is protected when that cell is lost', async () => {
  for (const lost of [{ District: NA }, {}]) {
    const w = world(DISTRICT);
    await w.read({ ...HARBOUR, District: '' });
    w.type('District', 'Harbour ward');
    assert.deepEqual(await w.read({ ...lost, Counted: '82.5', Candidates: MILL.Candidates }), {});
    assert.equal(w.state.status.waiting.graphics.length, 1);
  }
});

test('the server knows a name typed over an empty cell once a page has read', async () => {
  const w = world(DISTRICT);
  await w.read({ ...HARBOUR, District: '' });
  w.type('District', 'Harbour ward');
  await w.read({ ...HARBOUR, District: '' });
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await w.read({ ...MILL, District: NA }, { blind: true }), {});
});

test('after Publish a shared name that turns empty holds the other graphic’s list too', async () => {
  const w = world({ Bug: [['Team A', 'text'], ['Score A', 'number'], ['Sponsor', 'text']], Lineup: [['Team A', 'text'], ['Players', 'lines']] });
  await w.read({ 'Team A': 'Larks', 'Score A': '1', Sponsor: 'Acme', Players: 'Ravi' });
  w.state = { snapshot: {}, content: null, status: initialStatus('this') };
  assert.deepEqual(await w.read({ 'Team A': '', 'Score A': '1', Sponsor: NA, Players: 'Kofi' }, { blind: true }), {});
  assert.equal(w.state.status.waiting.graphics.length, 2);
});

test('what a page held after Publish the server holds too, also when the name on screen was empty', async () => {
  const w = world({ Card: [['Player', 'text'], ['Photo', 'image'], ['Score A', 'number']], Bug: [['Team A', 'text'], ['Score A', 'number']] });
  await w.read({ Player: 'Ida', Photo: 'ida.png', 'Score A': '100', 'Team A': '' });
  w.state = { snapshot: {}, content: null, status: initialStatus('this') };
  const next = { Player: 'Ola', Photo: NA, 'Score A': '0', 'Team A': 'Gulls' };
  assert.deepEqual(await w.read(next), {});
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await w.read(next, { blind: true }), {});
  assert.equal(w.state.status.waiting.graphics.length, 2);
});

test('a press for a broken list does not let a name through that is lost at the next read', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  await w.read({ ...MILL, Candidates: NA });
  w.press();
  const next = { District: NA, Counted: '5', Candidates: 'Quay person, 7' };
  assert.deepEqual(await w.read(next), {});
  assert.deepEqual(w.says(), ['District keeps its old values until B2 (#N/A) is fixed']);
  assert.ok(!(shownKey('District') in w.state.snapshot));
});

test('what lets one graphic go does not let another go: a name typed by hand, and another lost name', async () => {
  const w = world({ ...DISTRICT, Player: [['Player', 'text'], ['Goals', 'number'], ['Bio', 'lines']] });
  await w.read({ ...HARBOUR, Player: 'Ann', Bio: 'Ann bio', Goals: '1' });
  const next = { ...MILL, Candidates: NA, Player: NA, Bio: 'Bo bio', Goals: '9' };
  await w.read(next);
  w.type('District', 'Mill ward');
  assert.deepEqual(await w.read(next), { District: 'Mill ward', Counted: '82.5' });
  assert.deepEqual(w.says(), ['Player keeps its old values until B5 (#N/A) is fixed']);

  const bug = world({ Scorebug: SCOREBUG });
  const lions = { 'Team A': 'Lions', 'Score A': '1', 'Team B': 'Bears', 'Score B': '2', Clock: '8:00', Sponsor: 'Acme' };
  await bug.read(lions);
  await bug.read({ ...lions, 'Team A': NA, Sponsor: 'Bolt' });
  bug.press();
  assert.deepEqual(await bug.read({ ...lions, 'Team A': NA, Sponsor: 'Core' }), { Sponsor: 'Core' });
  assert.deepEqual(await bug.read({ ...lions, 'Team B': NA, Sponsor: 'Dyno' }), {}, 'the press was for the first team');
});

test('a press on a page that is one read behind counts, also when a list has moved on', async () => {
  const w = world({ Player: [['Player', 'text'], ['Bio', 'text'], ['Games', 'lines']] });
  await w.read({ Player: 'Ann', Bio: 'Ann bio', Games: 'Ann, 1' });
  await w.read({ Player: NA, Bio: 'Bo bio', Games: 'Bo, 1' });
  const older = w.state.status.waiting.writes;
  await w.read({ Player: NA, Bio: 'Bo bio', Games: 'Bo, 2' });
  w.put(older);
  assert.deepEqual(await w.read({ Player: NA, Bio: 'Bo bio', Games: 'Bo, 2' }), { Bio: 'Bo bio', Games: 'Bo, 2' });
  assert.equal(w.state.status.waiting, undefined);
});

test('a press that lands while the sheet is being read counts, also when that read fails', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  await w.read({ ...MILL, Candidates: NA });
  w.press();
  await w.read(null);
  assert.equal(w.state.status.waiting, undefined);
  w.type('Counted', '83');
  assert.deepEqual(await w.read({ ...MILL, Candidates: NA }), {});
  assert.equal(getPath(w.tree, 'sheet.s1.values.Counted'), '83');
});

test('a lost name let through does not ask again until it was read once', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  const lost = { ...MILL, District: NA };
  await w.read(lost);
  w.press();
  await w.read(lost);
  assert.equal(w.state.snapshot[shownKey('District')], 'sheet.s1.values.District');
  assert.ok(!Object.keys(w.writes).some((key) => key.includes('#')), 'the note is no value');
  assert.deepEqual(await w.read({ ...lost, Candidates: 'Ola Berg, 995' }), { Candidates: 'Ola Berg, 995' });
  assert.deepEqual(await w.read({ ...lost, Candidates: 'Ola Berg, 996' }, { blind: true }), { Candidates: 'Ola Berg, 996' });
  await w.read(MILL);
  assert.equal(w.state.snapshot[shownKey('District')], undefined);
  assert.deepEqual(await w.read({ ...HARBOUR, District: NA }), {});
});

test('the operator writes the new name by hand: it is on screen, so nothing waits', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  w.type('District', 'Mill ward');
  assert.equal((await w.read({ ...MILL, Candidates: NA })).Counted, '82.5');
  // A value typed over one that did not change still wins.
  const kept = world(DISTRICT);
  await kept.read(HARBOUR);
  kept.type('District', 'Harbour ward (recount)');
  assert.deepEqual(await kept.read({ ...HARBOUR, Counted: '99', Candidates: NA }), { Counted: '99' });
});

test('more than the published record can hold is written one by one', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  assert.equal(Object.keys(await w.read({ ...MILL, Counted: NA, Candidates: 'x'.repeat(WAITING_MAX) })).length, 2);
});

test('a missed read keeps what waits in the status', () => {
  const waiting = { graphics: [{ graphic: 'District', cells: ['B4 (#N/A)'] }], writes: { a: 'b' }, by: ['a'] };
  assert.deepEqual(missedStatus({ ...initialStatus('this'), waiting }, { error: 'x', fix: '' }, 1, 'this').waiting, waiting);
});

test('the browser reader: a page that has not read the data yet waits, and Pause and Resume keep waiting', async () => {
  let now = 1000;
  const timers = [];
  const run = async () => {
    for (let i = 0; i < 40; i += 1) await new Promise((done) => setImmediate(done));
  };
  const advance = async (ms) => {
    now += ms;
    for (const t of timers.splice(0)) if (t.at <= now) t.run(); else timers.push(t);
    await run();
  };
  let lease = null;
  let csv = csvOf({ ...MILL, Candidates: NA });
  let paused = false;
  let tree = null;
  const writes = [];
  const statuses = [];
  const w = world(DISTRICT);
  const reader = createSheetReader({
    key: 'k', sourceId: 's1', link: { sheetId: 'x', gid: '0' }, shape: 'values', tab: 'A', world: 'local',
    io: {
      now: () => now,
      setTimer: (go, ms) => { const t = { run: go, at: now + ms }; timers.push(t); return t; },
      clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
      fetch: async () => ({ ok: true, status: 200, text: async () => csv }),
      readLease: () => lease,
      writeLease: (_key, next) => { lease = structuredClone(next); },
      reportError: (error) => { throw error; },
    },
    connected: () => new Set(sourcePaths(w.bindings, 's1').map((p) => p.path)),
    graphics: () => followedGraphics(w.bindings, 's1', (g) => fieldDescriptors(DISTRICT[g].map(([label, k], i) => ({ field: `f${i}`, ftype: FTYPE[k], title: label, value: '' })))),
    shown: () => tree && ((path) => getPath(tree, path)),
    paused: () => paused,
    write: async (patch) => { writes.push(patch); tree = applyPatch(tree ?? {}, patch); return true; },
    onStatus: (s) => statuses.push(s),
  });
  await advance(0);
  assert.deepEqual(writes, [], 'nothing written before the data is known');
  tree = { sheet: { s1: { values: { ...HARBOUR } } } };
  await advance(5000);
  assert.deepEqual(writes, []);
  paused = true;
  await advance(5000);
  assert.equal(statuses.at(-1).state, 'paused');
  assert.ok(statuses.at(-1).waiting, 'the button works while paused');
  paused = false;
  await advance(5000);
  assert.deepEqual(writes, []);
  csv = csvOf(MILL);
  await advance(5000);
  assert.deepEqual(writes, [{ sheet: { s1: { values: MILL } } }], 'one update');
  reader.stop();
});

/** A published show: one row with its data and the source's lease, and its pages, each with a real data
 *  session and reader. A page's `key` null is one that cannot read the data by itself. */
function publishedShow(csv) {
  const w = world(DISTRICT);
  const fieldsOf = (g) => fieldDescriptors(DISTRICT[g].map(([label, k], i) => ({ field: `f${i}`, ftype: FTYPE[k], title: label, value: '' })));
  const show = { tree: { sheet: { s1: { values: { ...HARBOUR } } } }, csv, refuse: false, owner: null, reads: 0, row: { snapshot: {}, content: null, status: initialStatus('this') } };
  let now = 1000;
  const timers = [];
  const settle = async () => {
    for (let i = 0; i < 60; i += 1) await new Promise((done) => setImmediate(done));
  };
  show.advance = async (ms) => {
    now += ms;
    for (const t of timers.splice(0)) if (t.at <= now) t.run(); else timers.push(t);
    await settle();
  };
  show.page = (tab, key) => {
    const session = createPlayoutSession(`${tab}`);
    const notes = [];
    const data = createProductionDataSession(session, {
      backendConfigured: true,
      loadLiveData: () => ({}),
      saveLiveData: () => {},
      productionDataKey: async () => key,
      fetchProductionData: async () => ({ data: structuredClone(show.tree) }),
      patchProductionData: async () => { throw new Error('not used'); },
      patchProductionDataBySlug: async (_slug, patch) => {
        if (show.refuse && Object.keys(patch).length > 0) throw new Error('slow down');
        show.tree = applyPatch(show.tree, patch);
        return structuredClone(show.tree);
      },
      onStorage: () => () => {},
      note: (text) => notes.push(text),
      after: () => () => {},
      pressId: () => 'x',
    });
    data.published('slug-1');
    const page = { data, notes, paused: false, status: null };
    page.tree = () => session.data.get().liveData;
    page.reader = createSheetReader({
      key: 'k', sourceId: 's1', link: { sheetId: 'x', gid: '0' }, shape: 'values', tab, world: 'slug-1',
      io: {
        now: () => now,
        setTimer: (go, ms) => { const t = { run: go, at: now + ms }; timers.push(t); return t; },
        clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
        fetch: async () => ({ ok: true, status: 200, text: async () => ((show.reads += 1), show.csv) }),
        readLease: () => null,
        writeLease: () => {},
        reportError: (error) => { throw error; },
        door: {
          claim: async () => {
            if (show.owner && show.owner !== tab) return { held: false, status: structuredClone(show.row.status), reader: 'other' };
            show.owner = tab;
            return { held: true, claim: tab, state: structuredClone(show.row) };
          },
          settle: async (_claim, writes, next) => {
            if (page.paused && Object.keys(writes).length > 0) return false;
            show.tree = applyPatch(show.tree, patchOf(writes));
            show.row = structuredClone(next);
            if (Object.keys(writes).length > 0) data.holdServerTree('slug-1', structuredClone(show.tree));
            return true;
          },
          release: () => { if (show.owner === tab) show.owner = null; },
        },
      },
      connected: () => new Set(sourcePaths(w.bindings, 's1').map((p) => p.path)),
      graphics: () => followedGraphics(w.bindings, 's1', fieldsOf),
      shown: () => (session.data.get().treeRead ? (path) => getPath(page.tree(), path) : null),
      readShown: data.readTree,
      paused: () => page.paused,
      write: data.applySourcePatch,
      onStatus: (s) => { page.status = s; },
    });
    /** "Show the new values", as the page does it. */
    page.press = async () => {
      await data.applySourcePatch(patchOf(page.status.waiting.writes));
      page.reader.poke();
      await show.advance(0);
    };
    return page;
  };
  show.values = () => show.tree.sheet.s1.values;
  return show;
}

test('published: a press on another page lets it go, also when the reading page has no key', async () => {
  for (const key of ['key-1', null]) {
    const show = publishedShow(csvOf({ ...MILL, Candidates: NA }));
    const a = show.page('A', key);
    await show.advance(0);
    const b = show.page('B', 'key-1');
    await show.advance(5000);
    assert.deepEqual(show.values(), HARBOUR);
    assert.deepEqual([a.status.waiting?.graphics, b.status.waiting?.graphics], Array(2).fill([{ graphic: 'District', cells: ['B4 (#N/A)'] }]));
    await b.press();
    await show.advance(5000);
    await show.advance(5000);
    assert.equal(show.owner, 'A');
    assert.deepEqual([a.status.waiting, b.status.waiting], [undefined, undefined]);
    show.csv = csvOf({ ...MILL, Counted: '83', Candidates: NA });
    await show.advance(5000);
    assert.deepEqual(show.values(), { District: 'Mill ward', Counted: '83', Candidates: HARBOUR.Candidates }, 'and the count goes on');
    a.reader.stop();
    b.reader.stop();
  }
});

test('published and paused: the press works, and what the operator corrects after it holds through Resume', async () => {
  const show = publishedShow(csvOf({ ...MILL, Candidates: NA }));
  const a = show.page('A', 'key-1');
  await show.advance(0);
  await show.advance(5000);
  a.paused = true;
  await show.advance(5000);
  assert.ok(a.status.waiting);
  await a.press();
  assert.equal(show.values().District, 'Mill ward');
  assert.equal(a.status.waiting, undefined);
  assert.equal(a.status.state, 'paused');
  await a.data.applySourcePatch({ sheet: { s1: { values: { Counted: '83' } } } });
  a.paused = false;
  await show.advance(5000);
  await show.advance(5000);
  assert.equal(show.values().Counted, '83');
  a.reader.stop();
});

test('published and paused: a press for a broken list does not let a lost name through at Resume', async () => {
  const show = publishedShow(csvOf({ ...MILL, Candidates: NA }));
  const a = show.page('A', 'key-1');
  await show.advance(0);
  await show.advance(5000);
  a.paused = true;
  await show.advance(5000);
  await a.press();
  assert.equal(a.status.waiting, undefined);
  show.csv = csvOf({ District: NA, Counted: '5', Candidates: 'Quay person, 7' });
  a.paused = false;
  await show.advance(5000);
  await show.advance(5000);
  assert.deepEqual(show.values(), { ...MILL, Candidates: HARBOUR.Candidates });
  assert.equal(a.status.waiting?.graphics.length, 1);
  a.reader.stop();
});

test('a press that is refused says so and leaves the graphic waiting with its button', async () => {
  const show = publishedShow(csvOf({ ...MILL, Candidates: NA }));
  const a = show.page('A', 'key-1');
  await show.advance(0);
  await show.advance(5000);
  show.refuse = true;
  await a.press();
  assert.match(a.notes.at(-1), /not written: slow down/);
  assert.deepEqual(show.values(), HARBOUR);
  assert.ok(a.status.waiting);
  show.refuse = false;
  await a.press();
  assert.equal(show.values().District, 'Mill ward');
  a.reader.stop();
});

test('the server’s own read: an empty record waits, and one that knows the old name waits', async () => {
  const commits = [];
  const due = (id) => ({
    slug: 'show', source: { id, kind: 'sheet', config: { sheetId: 'x', gid: '0', shape: 'values' } },
    bindings: { District: { f0: `sheet.${id}.values.District`, f1: `sheet.${id}.values.Counted`, f2: `sheet.${id}.values.Candidates` } },
    fields: { District: [{ field: 'f0', ftype: 'textfield' }, { field: 'f1', ftype: 'number' }, { field: 'f2', ftype: 'textarea' }] },
  });
  const snapshot = Object.fromEntries(Object.entries(HARBOUR).map(([k, v]) => [`sheet.b.values.${k}`, v]));
  await runDataTick({
    now: () => 1000,
    due: async () => [due('a'), due('b')],
    lease: async (_slug, source, claim) => (claim ? { ok: false } : { ok: true, claim: source, snapshot: source === 'b' ? snapshot : {}, content: null, status: {} }),
    commit: async (_slug, source, _claim, writes, state) => (commits.push({ source, writes, state }), { ok: true }),
    record: async () => {},
    fetch: async () => ({ ok: true, status: 200, text: async () => csvOf({ ...MILL, Candidates: NA }) }),
    setTimer: () => 0,
    clearTimer: () => {},
  });
  assert.deepEqual(commits.sort((a, b) => a.source.localeCompare(b.source)).map((c) => [c.source, c.writes, c.state.status.waiting.graphics]), [
    ['a', {}, [{ graphic: 'District', cells: ['B4 (#N/A)'] }]],
    ['b', {}, [{ graphic: 'District', cells: ['B4 (#N/A)'] }]],
  ]);
});

test('a list, and a source read without its graphics, are as before', () => {
  const state = { snapshot: { 'sheet.s1.lines': 'one' }, content: null, status: initialStatus('this') };
  const graphics = [{ graphic: 'News', fields: [{ path: 'sheet.s1.lines', kind: 'lines' }] }];
  const turned = nextReadState(state, { ok: true, rows: [['two'], ['three']] }, { sourceId: 's1', shape: 'lines', connected: new Set(['sheet.s1.lines']), graphics }, 1, 'this');
  assert.deepEqual(turned.writes, { 'sheet.s1.lines': 'two\nthree' });
});

test('the names of the kits’ own graphics', () => {
  const packs = new URL('../public/packs/', import.meta.url);
  const names = {};
  for (const file of readdirSync(packs).filter((f) => f.endsWith('.noacgpack.json'))) {
    for (const { template } of parsePack(readFileSync(new URL(file, packs), 'utf8')).pack.graphics) {
      const fields = fieldDescriptors(template.fields ?? []);
      const text = new Map(fields.map((f) => [f.key, f.defaultValue]));
      const label = new Map(fields.map((f) => [f.key, f.label]));
      names[template.name] = [...namePaths(fields.map((f) => ({ path: f.key, kind: f.kind })), (p) => [text.get(p)])].map((p) => label.get(p));
    }
  }
  assert.deepEqual(names['Baseline Scorebug'], ['Team A', 'Team B']);
  assert.ok(names.District[0] === 'District');
  assert.ok(names.Player.includes('Player name'));
  assert.ok(names.Wicket.includes('Batter who is out'));
  assert.deepEqual(names.Score.filter((n) => /^(Batter|Bowler)/.test(n)), ['Batter 1', 'Batter 2', 'Bowler']);
  assert.ok(names['Party totals'].includes('Status'), 'a known cost: a status in words before the numbers is a name');
  assert.deepEqual(names.Turnout.slice(0, 1), ['Turnout heading']);
});

test('a cell is named as the spreadsheet names it', () => assert.equal(cellName({ row: 3, col: 1 }), 'B4'));

test('after a hold on the phone the server alone goes on writing one by one (migration 0208 notes it as here)', async () => {
  const w = world(DISTRICT);
  await w.read(HARBOUR);
  const lost = Object.entries(MILL).filter(([k]) => k !== 'District');
  await w.read({ District: NA, Counted: '82.5', Candidates: 'Ola Berg, 990' }, { blind: true });
  const { waiting, ...status } = w.state.status;
  assert.deepEqual(Object.keys(waiting.writes).length, lost.length);
  // control_source_let_go: the values on screen, noted as written with the lost names, and the wait gone.
  w.press();
  const notes = Object.fromEntries(waiting.graphics.filter((g) => g.lost).map((g) => [shownKey(g.graphic), g.lost.names.join('\n')]));
  w.state = { ...w.state, snapshot: { ...w.state.snapshot, ...waiting.writes, ...notes }, status: { ...status, problems: status.problems.slice(waiting.graphics.length) } };
  assert.deepEqual(await w.read({ District: NA, Counted: '90', Candidates: 'Ola Berg, 990' }, { blind: true }), { Counted: '90' });
  assert.deepEqual(w.says(), []);
  assert.match(readFileSync(new URL('../supabase/migrations/0208_source_waiting.sql', import.meta.url), 'utf8'), /snapshot = v_read\.snapshot \|\| \(v_waiting->'writes'\) \|\| v_notes/);
});
