// covers: src/control/makeSheet.ts, src/control/kitSheets.ts
import './lib/tsResolve.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { KIT_SHEETS } = await import('../src/control/kitSheets.ts');
const { kitSheetFor, planSheet, samePlan, sheetView } = await import('../src/control/makeSheet.ts');
const { eventButtons, fieldDescriptors } = await import('../src/control/controlModel.ts');
const { parseXlsx } = await import('../src/control/fileSource.ts');
const { offeredValues, sheetContent } = await import('../src/control/sheetSource.ts');
const { parsePack } = await import('../src/packs/graphicsPack.ts');

const file = (path) => new URL(`../public/packs/${path}`, import.meta.url);

/** A kit's pack as the production its installation makes. */
function production(id, only = () => true) {
  const { pack } = parsePack(readFileSync(file(`${id}.noacgpack.json`), 'utf8'));
  const graphics = pack.graphics.filter((g) => only(g.template.name)).map((g) => ({ id: `id ${g.template.name}`, name: g.template.name, type: g.template.type, template: g.template }));
  const names = new Set(graphics.map((g) => g.name));
  return { graphics, cues: pack.rundown.filter((c) => names.has(c.graphic)).map((c, i) => ({ id: `c${i}`, sourceId: `id ${c.graphic}`, label: c.label, values: { ...c.values } })) };
}
const books = new Map();
async function offered(kit) {
  if (!books.has(kit.path)) {
    const read = await parseXlsx(readFileSync(file(`${kit.path}-example.xlsx`)), 'NoaCG');
    books.set(kit.path, offeredValues('s1', 'values', sheetContent('values', read.rows, read.noValue, read.blanks), 'file'));
  }
  return books.get(kit.path);
}
const kitOf = (name) => KIT_SHEETS.find((k) => k.name === name);
const planOf = async (show, kit = kitSheetFor(show)) => planSheet(sheetView(show), await offered(kit));
const cueOf = (show, graphic) => show.cues.find((c) => c.sourceId === `id ${graphic}`);
const why = (plan, graphic) => plan.left.find((l) => l.graphic === graphic)?.why;

// Each pack, its workbook, and its graphics that are filled in only while the show runs, so that no row has them.
const PACKS = [
  ['home-ice', 'Home Ice'],
  ['boundary', 'Boundary', ['Four or six']],
  ['home-ground', 'Home Ground'],
  ['full-court', 'Full Court', ['Big play']],
  ['squad-cup', 'Squad Cup'],
  ['election-night', 'Election Night'],
  ['duel-cup', 'Duel Cup'],
  ['toon-cup', 'Duel Cup'],
];

test('the listed names are the rows of each workbook, and both of its files have them', async () => {
  for (const kit of KIT_SHEETS) {
    for (const copy of ['example', 'empty']) {
      const read = await parseXlsx(readFileSync(file(`${kit.path}-${copy}.xlsx`)), 'NoaCG');
      assert.deepEqual(read.rows.slice(1).map((r) => r[0]).filter(Boolean), [...kit.rows], `${kit.name} ${copy}`);
    }
  }
});

test('each kit finds its own workbook, which fills every graphic and changes only what its example has otherwise', async () => {
  const known = {
    'home-ice': [], 'home-ground': [],
    'squad-cup': ['Champion: Champion', 'Champion: Champion colour', 'Champion: Champion players', 'Champion: Champion result'],
  };
  for (const [id, name, live = []] of PACKS) {
    const show = production(id);
    assert.equal(kitSheetFor(show)?.name, name, id);
    const plan = await planOf(show);
    assert.deepEqual(plan.left.map((l) => l.graphic), live, id);
    assert.equal(plan.fills.length, show.graphics.length - live.length, id);
    const label = (c) => `${c.graphic}: ${fieldDescriptors(show.graphics.find((g) => g.name === c.graphic).template.fields).find((d) => d.key === c.fieldId).label}`;
    const changed = plan.changes.map(label).sort();
    if (id === 'duel-cup' || id === 'toon-cup') assert.deepEqual([...new Set(changed.map((c) => c.split(':')[0]))], ['Champion', 'Groups', 'Match'], id);
    else assert.deepEqual(changed, known[id] ?? [], id);
  }
});

test('no button of a kit changes a field that a row fills, but for a countdown\'s length', async () => {
  for (const [id] of PACKS) {
    const show = production(id);
    const plan = await planOf(show);
    for (const g of show.graphics) {
      const pressed = new Set(eventButtons(g.template.js).flatMap((b) => [b.adjust, b.set, b.add, b.remove].flatMap((m) => Object.keys(m ?? {}).filter((key) => key !== b.countLength))));
      const rows = new Set(kitSheetFor(show).rows);
      for (const d of fieldDescriptors(g.template.fields)) if (pressed.has(d.key)) assert.ok(!rows.has(d.label), `${id} ${g.name} ${d.label}`);
      assert.ok(!plan.entries.some((e) => e.graphic === g.name && pressed.has(e.fieldId)));
    }
  }
});

test('part of a kit still finds its own sport', () => {
  const shared = ['Opening', 'Line-ups', 'League table', 'Score and clock', 'Goal', 'Goal celebration', 'Player', 'Commentators'];
  assert.equal(kitSheetFor(production('home-ground', (n) => shared.includes(n)))?.name, 'Home Ground');
  assert.equal(kitSheetFor(production('home-ice', (n) => shared.includes(n)))?.name, 'Home Ice');
  assert.equal(kitSheetFor(production('squad-cup', (n) => ['Schedule', 'Bracket', 'Line-ups', 'Match'].includes(n)))?.name, 'Squad Cup');
  assert.equal(kitSheetFor(production('duel-cup', (n) => ['Groups', 'Bracket', 'Match'].includes(n)))?.name, 'Duel Cup');
});

test('no workbook for one graphic, for another set, or where a file or a sheet fills something', () => {
  assert.equal(kitSheetFor(production('home-ice', (n) => n === 'Goal')), null);
  // Two graphics with a name and a title are no election.
  const straps = ['Guest', 'Host'].map((name) => ({ id: name, name, type: 'custom', template: { name, js: '', fields: ['Name', 'Title'].map((title, i) => ({ field: `f${i}`, ftype: 'textfield', title, value: '' })) } }));
  assert.equal(kitSheetFor({ id: 's', name: 'Talk', graphics: straps, cues: [] }), null);
  assert.equal(kitSheetFor(production('baseline-basketball')), null);
  assert.equal(kitSheetFor(production('fight-night')), null);
  assert.equal(kitSheetFor({ graphics: [], cues: [] }), null);
  for (const kind of ['file', 'sheet']) assert.equal(kitSheetFor({ ...production('home-ice'), sources: [{ id: 's9', kind }] }), null);
  assert.equal(kitSheetFor({ ...production('home-ice'), sources: [{ id: 's9', kind: 'feed' }] })?.name, 'Home Ice');
});

test('two kits in one production: one workbook, the other kit left alone', async () => {
  const ice = production('home-ice');
  const cup = production('squad-cup', (n) => ['Schedule', 'Bracket', 'Champion'].includes(n));
  const show = { graphics: [...ice.graphics, ...cup.graphics], cues: [...ice.cues, ...cup.cues] };
  const plan = await planOf(show);
  assert.equal(kitSheetFor(show).name, 'Home Ice');
  assert.equal(plan.fills.length, ice.graphics.length);
  assert.deepEqual(plan.left.map((l) => l.graphic).sort(), ['Bracket', 'Champion', 'Schedule']);
});

test('a renamed graphic is filled, and one that only shares a title is left alone', async () => {
  const show = production('home-ice');
  const goal = show.graphics.find((g) => g.name === 'Goal');
  goal.name = 'Our goal';
  const own = { ...goal.template, name: 'Banner', js: '', fields: [{ field: 'f0', ftype: 'textfield', title: 'Event', value: '' }, { field: 'f1', ftype: 'textfield', title: 'Sponsor', value: '' }] };
  show.graphics.push({ id: 'own', name: 'Banner', type: 'custom', template: own });
  const plan = await planOf(show);
  assert.ok(plan.fills.includes('Our goal'));
  assert.equal(why(plan, 'Banner'), 'too few of its fields are in the file');
});

test('what was typed in a cue is counted, and spaces and empty lines are not', async () => {
  const show = production('home-ice');
  const [opening, table] = ['Opening', 'League table'].map((name) => show.graphics.find((g) => g.name === name));
  const title = fieldDescriptors(opening.template.fields).find((d) => d.label === 'Team 1');
  const rows = fieldDescriptors(table.template.fields).find((d) => d.label.startsWith('Table: '));
  cueOf(show, 'Opening').values[title.key] = 'Harbour';
  cueOf(show, 'League table').values[rows.key] = `${String(rows.defaultValue).replaceAll('|', ' | ')}\n\n`;
  const plan = await planOf(show);
  assert.deepEqual(plan.changes.map((c) => [c.graphic, c.fieldId]), [['Opening', title.key]]);
});

test('a graphic whose cues differ, that follows something, or that reads a sheet itself is left alone', async () => {
  const show = production('home-ice');
  const player = show.graphics.find((g) => g.name === 'Player');
  const name = fieldDescriptors(player.template.fields).find((d) => d.kind === 'text').key;
  show.cues.push({ id: 'second', sourceId: player.id, label: 'Another player', values: { [name]: 'Somebody Else' } });
  show.bindings = { Penalty: { f0: 'feed.s7.values.title' } };
  const stars = show.graphics.find((g) => g.name === 'Three stars');
  stars.template = { ...stars.template, js: `${stars.template.js}\n/* @live-data */` };
  const plan = await planOf(show);
  assert.equal(why(plan, 'Player'), 'its cues hold different values');
  assert.equal(why(plan, 'Penalty'), 'it follows something already');
  assert.ok(!plan.entries.some((e) => ['Player', 'Penalty'].includes(e.graphic)));
});

test('a second cue that shows the same, written or not, is no difference', async () => {
  const show = production('home-ice');
  const player = show.graphics.find((g) => g.name === 'Player');
  show.cues.push({ id: 'second', sourceId: player.id, label: 'Again', values: Object.fromEntries(fieldDescriptors(player.template.fields).map((d) => [d.key, String(d.defaultValue)])) });
  assert.ok((await planOf(show)).fills.includes('Player'));
});

test('a row the field cannot hold is not connected', async () => {
  const show = production('home-ice');
  const kit = kitOf('Home Ice');
  const plan = planSheet(sheetView(show), (await offered(kit)).map((o) => (o.label === 'Colour 1' ? { ...o, sample: 'Tartan' } : o)));
  const colour = (g) => fieldDescriptors(show.graphics.find((x) => x.name === g).template.fields).find((d) => d.label === 'Colour 1');
  assert.equal(colour('Goal').kind, 'select');
  assert.ok(!plan.entries.some((e) => e.graphic === 'Goal' && e.fieldId === colour('Goal').key));
});

test('any edit that matters makes another list', async () => {
  const shown = await planOf(production('home-ice'));
  const edits = {
    'a value typed': (s) => { cueOf(s, 'Goal').values.f0 = 'x'; },
    'a field connected': (s) => { s.bindings = { Goal: { f0: 'data.x' } }; },
    'a graphic removed': (s) => { s.graphics = s.graphics.filter((g) => g.name !== 'Goal'); },
    'a cue with other words added': (s) => { s.cues.push({ id: 'n', sourceId: 'id Goal', label: 'New', values: { f0: 'x' } }); },
  };
  assert.ok(samePlan(shown, await planOf(production('home-ice'))));
  // Typed over once more: the file would still change the same field to the same text.
  const [once, twice] = ['Harbour', 'Seaside'].map((team) => { const s = production('home-ice'); cueOf(s, 'Opening').values.f0 = team; return s; });
  assert.equal((await planOf(once)).changes.length, 1);
  assert.ok(!samePlan(await planOf(once), await planOf(twice)));
  for (const [name, edit] of Object.entries(edits)) {
    const show = production('home-ice');
    edit(show);
    assert.ok(!samePlan(shown, await planOf(show, kitOf('Home Ice'))), name);
  }
});

globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
globalThis.dispatchEvent ??= () => true;

// ── The one write ────────────────────────────────────────────────────────────
const storage = new Map();
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, String(v)), removeItem: (k) => void storage.delete(k) };
const { connectNewSheet, loadShows } = await import('../src/model/shows.ts');
const { setOwnReaderHolds } = await import('../src/model/ownReaderHolds.ts');
const SOURCE = { id: 's1', kind: 'file', label: 'Game.xlsx', config: { name: 'Game.xlsx > NoaCG', file: 'Game.xlsx', format: 'xlsx', sheet: 'NoaCG', shape: 'values' } };

/** Store Home Ice, change it by `edit` after the list was shown, and connect by that list. */
async function connectAfter(edit) {
  const show = { ...production('home-ice'), id: 'ice', name: 'Home Ice', updatedAt: '2026-12-26T10:00:00.000Z', createdAt: '2026-12-26T10:00:00.000Z' };
  const store = (s) => storage.set('spx-gfx-shows', JSON.stringify([s]));
  store(show);
  const values = await offered(kitOf('Home Ice'));
  const shown = planSheet(sheetView(loadShows()[0]), values);
  edit(show);
  store(show);
  const { error } = connectNewSheet('ice', SOURCE, shown.entries, (s) => samePlan(planSheet(sheetView(s), values), shown));
  const after = loadShows()[0];
  return { error, sources: after.sources?.length ?? 0, bound: Object.keys(after.bindings ?? {}), shown };
}

test('one write connects every graphic, and another production than the one shown connects none', async () => {
  const done = await connectAfter(() => {});
  assert.deepEqual([done.error, done.sources, done.bound.length], [null, 1, 12]);
  const edits = {
    'a value typed': (s) => { cueOf(s, 'Goal').values.f0 = 'x'; },
    'a graphic removed': (s) => { s.graphics = s.graphics.filter((g) => g.name !== 'Goal'); },
    'a cue with other words added': (s) => { s.cues.push({ id: 'n', sourceId: 'id Goal', label: 'New', values: { f0: 'x' } }); },
    'a field connected': (s) => { s.sources = [{ ...SOURCE, id: 's7', label: 'Other.xlsx' }]; s.bindings = { Goal: { f0: 'file.s7.values.x' } }; },
  };
  for (const [name, edit] of Object.entries(edits)) {
    const { error, sources, bound } = await connectAfter(edit);
    assert.equal(error, 'The production has changed.', name);
    assert.deepEqual([sources, bound], name === 'a field connected' ? [1, ['Goal']] : [0, []], name);
  }
});

test('a graphic whose own sheet reader may still run on an output is left alone', async () => {
  setOwnReaderHolds('ice', ['Goal']);
  const { error, bound, shown } = await connectAfter(() => {});
  setOwnReaderHolds('ice', []);
  assert.deepEqual([error, bound.length, why(shown, 'Goal')], [null, 11, 'it reads a sheet of its own']);
});

// ── The save window ──────────────────────────────────────────────────────────
/** The browser's store of linked files: what was put in it, as it is. */
const linked = new Map();
globalThis.indexedDB = {
  open() {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        close() {},
        transaction() {
          const tx = { objectStore: () => ({ put: (v, k) => (linked.set(k, v), {}), get: (k) => ({ result: linked.get(k) }), getAll: () => ({ result: [...linked.values()] }) }) };
          setTimeout(() => tx.oncomplete());
          return tx;
        },
      };
      req.onsuccess();
    });
    return req;
  },
};
const { saveFileHandle, saveNewWorkbook } = await import('../src/control/fileHandles.ts');

function onDisk(name, text, more = {}) {
  const file = {
    name, text,
    queryPermission: async () => 'granted',
    getFile: async () => new Blob([file.text]),
    createWritable: async () => { let next = ''; return { write: async (b) => { next = Buffer.from(b).toString(); }, close: async () => { file.text = next; } }; },
    isSameEntry: async (other) => other === file,
    ...more,
  };
  return file;
}
/** The window empties the file that is picked. */
async function save(pick, taken = []) {
  let offeredName = '';
  globalThis.showSaveFilePicker = async ({ suggestedName }) => { offeredName = suggestedName; pick.text = ''; return pick; };
  return { ...(await saveNewWorkbook(Buffer.from('new'), 'Home Ice', taken)), offeredName };
}
const fed = (id, name) => ({ production: 'p', id, config: { ...SOURCE.config, name, file: name } });
const link = (id, file) => saveFileHandle({ production: 'p', id, config: SOURCE.config }, file);

test('a linked file gets its content back, also when nothing uses it now or another linked file does not answer', async () => {
  const cup = onDisk('Home Ice.xlsx', 'typed');
  await link('a', cup);
  const kept = await save(cup);
  assert.equal(kept.offeredName, 'Home Ice 2.xlsx');
  assert.equal(kept.error, 'Home Ice.xlsx is linked to NoaCG already. Choose another name.');
  assert.equal(cup.text, 'typed');
  await link('b', onDisk('Slow.xlsx', '', { getFile: () => new Promise(() => {}) }));
  assert.equal((await save(cup)).handle, undefined);
  assert.equal(cup.text, 'typed');
});

test('a read that ends after the file was emptied is not taken for its content', async () => {
  const late = onDisk('Late.xlsx', 'typed');
  late.getFile = () => new Promise((resolve) => { setTimeout(() => resolve(new Blob([late.text])), 1_700); });
  await link('d', late);
  globalThis.showSaveFilePicker = async () => { late.text = ''; await new Promise((resolve) => { setTimeout(resolve, 500); }); return late; };
  const { error } = await saveNewWorkbook(Buffer.from('new'), 'Home Ice', []);
  assert.match(error, /is linked to NoaCG already.*may now be empty/);
});

test('a file that cannot be given back is not written over, and the page says so', async () => {
  // Linked, but the browser asks before it may be read; and one that NoaCG Bridge reads, known by its name.
  const asks = onDisk('Asks.xlsx', 'typed', { queryPermission: async () => 'prompt' });
  await link('c', asks);
  for (const [file, taken] of [[asks, []], [onDisk('Bridge.xlsx', 'typed'), [fed('gone', 'bridge.xlsx')]]]) {
    const { error } = await save(file, taken);
    assert.match(error, /is linked to NoaCG already.*may now be empty/);
    assert.equal(file.text, '');
  }
});

test('a new file with the name of one in another folder is written, and the other one is left alone', async () => {
  const old = onDisk('Night soccer.xlsx', 'typed');
  await link('night', old);
  const now = onDisk('Night soccer.xlsx', '');
  assert.equal((await save(now, [fed('night', 'Night soccer.xlsx')])).handle, now);
  assert.deepEqual([now.text, old.text], ['new', 'typed']);
  // The file itself, one that cannot be compared, and one more source of that name on another computer.
  assert.match((await save(old, [fed('night', 'Night soccer.xlsx')])).error, /linked to NoaCG already/);
  assert.equal(old.text, 'typed');
  const unsure = onDisk('Night soccer.xlsx', '', { isSameEntry: async () => { throw new Error('no'); } });
  assert.match((await save(unsure, [fed('night', 'Night soccer.xlsx')])).error, /linked to NoaCG already/);
  assert.match((await save(onDisk('Night soccer.xlsx', ''), [fed('night', 'Night soccer.xlsx'), fed('far', 'night soccer.xlsx')])).error, /linked to NoaCG already/);
  // The file that feeds was moved to where the picked one is, or is the picked one by another path, or may not be read now.
  const gone = () => { throw new Error('NotFoundError'); };
  for (const more of [{ getFile: async () => gone() }, { getFile: async () => new Blob([]) }, { getFile: () => new Promise(() => {}) }, { queryPermission: async () => 'prompt' }]) {
    await link('night', onDisk('Night soccer.xlsx', 'typed', more));
    const pick = onDisk('Night soccer.xlsx', '');
    assert.match((await save(pick, [fed('night', 'Night soccer.xlsx')])).error, /linked to NoaCG already.*may now be empty/);
    assert.equal(pick.text, '');
  }
});

test('a new file is written', async () => {
  const file = onDisk('New.xlsx', '');
  assert.equal((await save(file)).handle, file);
  assert.equal(file.text, 'new');
});
