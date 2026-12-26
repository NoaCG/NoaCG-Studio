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

const PACKS = [['home-ice', 'Home Ice'], ['home-ground', 'Home Ground'], ['squad-cup', 'Squad Cup'], ['duel-cup', 'Duel Cup'], ['toon-cup', 'Duel Cup']];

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
  for (const [id, name] of PACKS) {
    const show = production(id);
    assert.equal(kitSheetFor(show)?.name, name, id);
    const plan = await planOf(show);
    assert.deepEqual(plan.left, [], id);
    assert.equal(plan.fills.length, show.graphics.length, id);
    const label = (c) => `${c.graphic}: ${fieldDescriptors(show.graphics.find((g) => g.name === c.graphic).template.fields).find((d) => d.key === c.fieldId).label}`;
    const changed = plan.changes.map(label).sort();
    if (known[id]) assert.deepEqual(changed, known[id], id);
    else assert.deepEqual([...new Set(changed.map((c) => c.split(':')[0]))], ['Champion', 'Groups', 'Match'], id);
  }
});

test('no button of a kit changes a field that a row fills', async () => {
  for (const [id] of PACKS) {
    const show = production(id);
    const plan = await planOf(show);
    for (const g of show.graphics) {
      const pressed = new Set(eventButtons(g.template.js).flatMap((b) => [b.adjust, b.set, b.add, b.remove].flatMap((m) => Object.keys(m ?? {}))));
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
  for (const [name, edit] of Object.entries(edits)) {
    const show = production('home-ice');
    edit(show);
    assert.ok(!samePlan(shown, await planOf(show, kitOf('Home Ice'))), name);
  }
});
