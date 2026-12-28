// covers: src/control/{showChange,showOrder,showReading,showSuggestion,cueTyping}.ts, src/model/shows.ts
// guards: src/control/showChange.ts, src/control/showOrder.ts, src/control/showReading.ts, src/control/showSuggestion.ts
//
// CHANGE AN EXISTING SHOW BY ASKING, part A (docs/work-specs/change-show/spec.md, issue #4784, AC-1): one
// function decides what is suggested, listed and written. Every press here goes through the real write and
// is compared, whole record before and after, with the list: each difference has a ticked line or a sentence,
// and nothing unticked is in the show.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import './lib/tsResolve.mjs';

const loaded = new Set();
registerHooks({ load(url, ctx, next) { loaded.add(url.split('/src/')[1]); return next(url, ctx); } });
const { readShow } = await import('../src/control/showReading.ts');
const { readSuggestion, RELOAD, READ_AGAIN, showFile, suggestChange } = await import('../src/control/showSuggestion.ts');
const { agreedChange, keptTicks, listSuggestion } = await import('../src/control/showChange.ts');
const { place, shifts } = await import('../src/control/showOrder.ts');
const withoutStore = new Set(loaded);

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, String(v)), removeItem: (k) => void store.delete(k),
  key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; }, clear: () => store.clear(),
};
globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
globalThis.CustomEvent ??= class { constructor(type) { this.type = type; } };
globalThis.dispatchEvent ??= () => true;
const { loadShows, moveInRundown, removeShowCue, updateShowCue, upsertShow, writeShowChange } = await import('../src/model/shows.ts');
const { LOOK_AGAIN } = await import('../src/control/cueTyping.ts');

// ── A hockey show ─────────────────────────────────────────────────────────────

let n = 0;
const newId = () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`;
const field = (id, title, ftype = 'textfield', more = {}) => ({ field: id, ftype, title, value: '', ...more });
const graphic = (id, name, fields, more = {}) => ({ id, name, type: 'lower-third', savedAt: '', layer: 20, template: { id, name, html: '', css: '', js: '', assets: [], fields, layers: [], ...more } });
const NAME = () => graphic('g1', 'Name', [field('f0', 'Name'), field('f1', 'Title'), field('f2', 'Picture', 'filelist')]);
const CARD = () => ({ ...graphic('g2', 'Card', [
  field('f0', 'Heading'), field('f1', 'Rows', 'textarea'), field('f2', 'Points', 'number'),
  field('f3', 'Side', 'dropdown', { value: 'l', items: [{ text: 'Left', value: 'l' }, { text: 'Right', value: 'r' }] }),
  field('f4', 'Logo', 'checkbox', { value: '1' }), field('f5', 'Colour', 'color', { value: '#ff0000' }),
]), layer: 21 });
const cue = (id, sourceId, label, values = {}, more = {}) => ({ id, sourceId, label, values, ...more });
const person = (id, name, more) => cue(id, 'g1', name, { f0: name, f1: 'Guest', f2: '' }, more);
const card = (id, name, more) => cue(id, 'g2', name, { f0: name, f1: '', f2: '3', f3: 'l', f4: '1', f5: '#ff0000' }, more);
const clip = (id, name, more = {}) => cue(id, `i-${id}`, name, {}, { source: 'playout', ...more });
const item = (id, more = {}) => ({ id: `i-${id}`, kind: 'media', name: id.toUpperCase(), layer: 10, mediaKind: 'movie', frames: 250, fps: 25, ...more });
const showOf = (cues, over = {}) => ({
  id: 'show', name: 'Hockey', version: 2, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  graphics: [NAME(), CARD()].filter((g) => cues.some((c) => c.sourceId === g.id)), cues, ...over,
});
const HOCKEY = () => showOf([card('open', 'Opening'), person('anna', 'Anna'), card('break', 'Break'), person('ben', 'Ben'), card('score', 'Score')]);

const show = () => loadShows().find((s) => s.id === 'show');
const clearAir = () => ({ cues: new Set(), sources: new Set(), folders: new Set(), next: new Set(), unidentifiedServer: false });
const how = (air = {}) => ({ own: new Set(), addressOf: (i) => `1-${i.layer}`, air: { ...clearAir(), ...air } });
const NOW = Date.parse('2026-12-28T12:00:00Z');
const readNow = (of = show()) => ({ at: '2026-12-28T11:00:00Z', show: JSON.parse(JSON.stringify(readShow(of, new Set()))) });

beforeEach(() => store.clear());
const start = (record) => { store.clear(); upsertShow(structuredClone(record)); return readNow(); };

/** An agent's edit of the file, and the suggestion as the other side reads it. */
function ask(read, edit) {
  const file = JSON.parse(JSON.stringify(showFile(read.show)));
  const at = (id) => file.rows.find((r) => r.id === id);
  edit(file, at);
  const done = suggestChange(read, file, { newId, now: NOW });
  if (!done.ok) return done;
  const back = readSuggestion(JSON.parse(JSON.stringify(done.suggestion)));
  assert.ok(back.ok, back.error);
  return { ...done, suggestion: back.suggestion };
}
const asked = (read, edit) => { const done = ask(read, edit); assert.ok(done.ok, done.refusals?.join('\n')); return done.suggestion; };
const refused = (read, edit) => { const done = ask(read, edit); assert.ok(!done.ok, 'it was not refused'); return done.refusals; };
const moveRow = (file, id, after) => {
  const [row] = file.rows.splice(file.rows.findIndex((r) => r.id === id), 1);
  file.rows.splice(after === null ? 0 : file.rows.findIndex((r) => r.id === after) + 1, 0, row);
  return row;
};
const addAfter = (file, after, row) => file.rows.splice(after === null ? 0 : file.rows.findIndex((r) => r.id === after || r.name === after) + 1, 0, row);

const labels = (of = show()) => of.cues.map((c) => c.label);
const line = (list, id) => list.lines.find((l) => l.id === id);
const said = (list) => list.lines.map((l) => `${list.ticked.includes(l.key) ? '+' : l.locked ? 'x' : '-'} ${l.kind} ${l.name}`);

const without = (of, ...keys) => JSON.stringify(Object.entries(of).filter(([k]) => !keys.includes(k)));

/** THE COMPARISON OF AC-1, made without the code under test: every difference between two records, in words,
 *  must be in the ticked lines or a sentence of the list; and every ticked line must be in the show. */
function compare(before, after, list) {
  const ticked = new Set(list.ticked), on = list.lines.filter((l) => ticked.has(l.key));
  const words = [...on.flatMap((l) => l.goes), ...list.also].join('\n');
  const was = new Map(before.cues.map((c) => [c.id, c])), is = new Map(after.cues.map((c) => [c.id, c]));
  const folder = (of, id) => of.folders?.find((f) => f.id === id);
  for (const [id, c] of was) {
    const now = is.get(id), l = on.find((x) => x.id === id && x.kind !== 'folder');
    if (!now) { assert.equal(l?.kind, 'remove', `${c.label} went and no ticked line says so`); continue; }
    assert.notEqual(l?.kind, 'remove', `${c.label} is still there`);
    if (now.label !== c.label) assert.equal(l.parts.find((p) => p.part === 'name')?.to, now.label);
    if ((now.note ?? '') !== (c.note ?? '')) assert.equal(l.parts.find((p) => p.part === 'note')?.to, now.note ?? '');
    for (const key of new Set([...Object.keys(c.values), ...Object.keys(now.values)])) {
      if (c.values[key] !== now.values[key]) assert.equal(l?.parts.find((p) => p.part === `values.${key}`)?.to, now.values[key], `${c.label} ${key}`);
    }
    if (c.folderId !== now.folderId) assert.equal(l?.move?.to.folder ?? null, folder(after, now.folderId)?.name ?? null, `${c.label}'s folder`);
    if (without(c, 'label', 'note', 'values', 'folderId') !== without(now, 'label', 'note', 'values', 'folderId')) assert.match(words, new RegExp(c.label), `${c.label} became different in silence`);
  }
  for (const [id, c] of is) {
    if (was.has(id)) continue;
    const l = on.find((x) => x.id === id);
    assert.equal(l?.kind, 'new', `${c.label} is new and no ticked line says so`);
    assert.equal(l.name, c.label);
    assert.equal(c.auto, undefined);
    for (const p of l.parts) assert.equal(p.part === 'note' ? c.note : c.values[p.part.slice(7)], p.to);
  }
  for (const l of on) {
    if (l.kind === 'new') assert.ok(is.has(l.id), `${l.name} was ticked and is not there`);
    if (l.kind === 'change') for (const p of l.parts) assert.equal(p.part === 'name' ? is.get(l.id).label : p.part === 'note' ? is.get(l.id).note ?? '' : is.get(l.id).values[p.part.slice(7)], p.to);
  }
  for (const [name, one, two] of [['graphics', before.graphics, after.graphics], ['folders', before.folders ?? [], after.folders ?? []], ['playoutItems', before.playoutItems ?? [], after.playoutItems ?? []]]) {
    for (const x of one) if (!two.some((y) => y.id === x.id)) assert.ok(words.includes(x.name), `${name}: ${x.name} went in silence`);
    for (const y of two) {
      const x = one.find((o) => o.id === y.id);
      if (!x) assert.match(words, /gets a copy/, `${name}: ${y.name} is new in silence`);
      else if (JSON.stringify(x) !== JSON.stringify(y)) assert.ok(name === 'folders' && words.includes(y.name), `${name}: ${y.name} changed in silence`);
    }
  }
  // The order is the list's, and rows with no ticked move keep Studio's.
  const there = list.order.filter((r) => r.there).map((r) => r.id);
  if (on.some((l) => l.kind === 'new' || l.move)) assert.deepEqual([...is.keys()], there);
  const moved = new Set(on.filter((l) => l.move && l.kind === 'change').map((l) => l.id));
  const carried = new Set(on.filter((l) => l.kind === 'folder').map((l) => l.id));
  const still = (of) => of.cues.filter((c) => was.has(c.id) && is.has(c.id) && !moved.has(c.id) && !carried.has(was.get(c.id).folderId)).map((c) => c.id);
  if (!list.also.some((a) => /brought together/.test(a))) assert.deepEqual(still(after), still(before), 'a row without a ticked move has moved');
  const beside = (of) => without(of, 'cues', 'folders', 'graphics', 'playoutItems', 'updatedAt');
  if (!/gets a copy/.test(words)) assert.equal(beside(after), beside(before), 'something beside the rundown changed');
}

/** Look, tick, press: the list, and the show after it. */
function press(suggestion, { ticks, air = {} } = {}) {
  const before = structuredClone(show());
  let list = listSuggestion(before, suggestion, how(air));
  if (ticks) list = listSuggestion(before, suggestion, how(air), ticks(new Set(list.ticked), list));
  assert.deepEqual(show(), before, 'looking changed the show');
  const done = writeShowChange('show', (stored, deps) => agreedChange(stored, suggestion, how(air), JSON.parse(JSON.stringify(list)), deps));
  if (done.error === null) compare(before, show(), list);
  else assert.deepEqual(show(), before, 'a refused press changed the show');
  return { list, error: done.error };
}
/** A line that cannot be ticked, ticked all the same: refused with its own reason. */
const held = (suggestion, ticks) => { const { list, error } = press(suggestion, { ticks }); const l = list.lines.find((x) => list.ticked.includes(x.key) && x.locked); assert.ok(l); assert.equal(error, `${l.name}: ${l.locked}`); };
const pressed = (suggestion, options) => { const { list, error } = press(suggestion, options); assert.equal(error, null); return list; };
const only = (...ids) => (_ticked, list) => new Set(list.lines.filter((l) => ids.includes(l.id) || ids.includes(l.name)).map((l) => l.key));
const but = (...ids) => (ticked, list) => new Set([...ticked].filter((key) => !list.lines.some((l) => l.key === key && (ids.includes(l.id) || ids.includes(l.name)))));

test('the rules load without the browser’s store', () => {
  assert.ok(withoutStore.has('control/showChange.ts'));
  assert.ok(!withoutStore.has('model/shows.ts'));
});

// ── Case 1 ────────────────────────────────────────────────────────────────────

const guests = (file) => {
  addAfter(file, 'anna', { graphic: 'Name', name: 'Maria Virta', values: { f0: 'Maria Virta', f1: 'Captain' } });
  addAfter(file, 'Maria Virta', { graphic: 'g1', values: { f0: 'Jussi Laine' } });
  moveRow(file, 'break', file.rows.find((r) => r.values?.f0 === 'Jussi Laine').id);
  const [row] = file.rows.splice(file.rows.findIndex((r) => r.id === 'break'), 1);
  file.rows.splice(file.rows.findIndex((r) => r.values?.f0 === 'Jussi Laine') + 1, 0, row);
};

test('case 1: two guests after Anna, and the break behind them', () => {
  const s = asked(start(HOCKEY()), guests);
  const list = pressed(s);
  assert.deepEqual(said(list), ['+ new Maria Virta', '+ new Jussi Laine']);
  assert.deepEqual(labels(), ['Opening', 'Anna', 'Maria Virta', 'Jussi Laine', 'Break', 'Ben', 'Score']);
  assert.deepEqual(line(list, show().cues[2].id).choose, ['Picture']);
  assert.deepEqual(show().cues[3].values, { f0: 'Jussi Laine', f1: '', f2: '' });
});

test('case 1: the break moves behind the guests, and a tick taken away leaves the others their places', () => {
  const record = HOCKEY();
  record.cues = [record.cues[2], record.cues[0], record.cues[1], record.cues[3], record.cues[4]];
  const edit = (file) => {
    addAfter(file, 'anna', { graphic: 'g1', name: 'Maria', values: {} });
    addAfter(file, 'Maria', { graphic: 'g1', name: 'Jussi', values: {} });
    const [row] = file.rows.splice(0, 1);
    file.rows.splice(4, 0, row);
  };
  const s = asked(start(record), edit);
  const list = pressed(s, { ticks: but('Maria') });
  assert.deepEqual(said(list), ['- new Maria', '+ new Jussi', '+ change Break']);
  assert.deepEqual(labels(), ['Opening', 'Anna', 'Jussi', 'Break', 'Ben', 'Score']);
  assert.deepEqual(line(list, 'break').move, { from: { after: null, folder: null }, to: { after: 'Jussi', folder: null, plays: null } });
  // The row that was left stands in the list where it would go.
  assert.deepEqual(list.order.map((r) => r.name), ['Opening', 'Anna', 'Maria', 'Jussi', 'Break', 'Ben', 'Score']);
});

test('an unticked move counts where it stands', () => {
  const s = asked(start(showOf([card('break', 'Break'), person('anna', 'Anna')])), (file) => {
    file.rows.reverse();
    addAfter(file, 'anna', { graphic: 'g1', name: 'G1' });
  });
  pressed(s, { ticks: only('G1') });
  assert.deepEqual(labels(), ['Break', 'Anna', 'G1']);
});

test('a suggestion pressed twice puts nothing there twice', () => {
  const s = asked(start(HOCKEY()), (file, at) => { guests(file); at('ben').name = 'Benjamin'; });
  pressed(s);
  const again = listSuggestion(show(), s, how());
  assert.deepEqual(again.lines, []);
  assert.equal(press(s).error, 'Nothing is ticked.');
});

// ── Case 2 ────────────────────────────────────────────────────────────────────

test('case 2: a title corrected in Studio since stays', () => {
  const s = asked(start(HOCKEY()), (_f, at) => { at('anna').values.f0 = 'Anna Virta'; });
  updateShowCue('show', 'anna', { values: { f1: 'Goalkeeper' } });
  const list = pressed(s);
  assert.deepEqual(said(list), ['+ change Anna']);
  assert.deepEqual(show().cues[1].values, { f0: 'Anna Virta', f1: 'Goalkeeper', f2: '' });
});

test('case 2: the same field changed on both sides is not ticked, with the three texts', () => {
  const s = asked(start(HOCKEY()), (_f, at) => { at('anna').values.f1 = 'Coach'; });
  updateShowCue('show', 'anna', { values: { f1: 'Goalkeeper' } });
  const list = listSuggestion(show(), s, how());
  assert.deepEqual(said(list), ['- change Anna']);
  assert.deepEqual(line(list, 'anna').parts, [{ part: 'values.f1', label: 'Title', was: 'Guest', now: 'Goalkeeper', to: 'Coach' }]);
  assert.deepEqual(line(list, 'anna').why, ['Changed in Studio since.']);
  pressed(s, { ticks: only('anna') });
  assert.equal(show().cues[1].values.f1, 'Coach');
});

test('a change between Look and the press writes nothing, and a new list ticks nothing new', () => {
  const s = asked(start(HOCKEY()), (_f, at) => { at('anna').values.f1 = 'Coach'; at('ben').name = 'Benjamin'; at('score').note = 'Late'; });
  const first = listSuggestion(show(), s, how()), shown = listSuggestion(show(), s, how(), but('ben')(new Set(first.ticked), first));
  updateShowCue('show', 'anna', { values: { f1: 'Goalkeeper' } });
  const before = structuredClone(show());
  assert.equal(writeShowChange('show', (stored, deps) => agreedChange(stored, s, how(), shown, deps)).error, LOOK_AGAIN);
  assert.deepEqual(show(), before);
  assert.deepEqual([...keptTicks(shown, listSuggestion(show(), s, how()))], ['row:score']);
});

// ── Case 3 ────────────────────────────────────────────────────────────────────

test('case 3: a row moved in Studio since is not ticked, and one moved there already is no line', () => {
  const swap = (file) => moveRow(file, 'break', 'score');
  let s = asked(start(HOCKEY()), swap);
  moveInRundown('show', { cueId: 'break' }, { before: 'open' });
  let list = listSuggestion(show(), s, how());
  assert.deepEqual(said(list), ['- change Break']);
  assert.deepEqual(line(list, 'break').why, ['Moved in Studio since.']);
  pressed(s, { ticks: only('break') });
  assert.deepEqual(labels(), ['Opening', 'Anna', 'Ben', 'Score', 'Break']);

  s = asked(start(HOCKEY()), swap);
  moveInRundown('show', { cueId: 'break' }, { after: 'score' });
  list = listSuggestion(show(), s, how());
  assert.deepEqual(list.lines, []);
});

test('case 3: the row before a new one is gone, and a changed one is named', () => {
  const s = asked(start(HOCKEY()), (file, at) => { addAfter(file, 'break', { graphic: 'g1', name: 'Maria' }); at('break').note = 'Long'; });
  removeShowCue('show', 'break');
  const list = pressed(s);
  assert.deepEqual(list.gone, ['Break']);
  assert.deepEqual(labels(), ['Opening', 'Anna', 'Maria', 'Ben', 'Score']);
});

test('case 3: a graphic renamed since is still the same graphic; one that is gone takes no new row', () => {
  let s = asked(start(HOCKEY()), (file) => addAfter(file, 'anna', { graphic: 'Name', name: 'Maria' }));
  const renamed = structuredClone(show());
  renamed.graphics[0].name = 'Guest name';
  upsertShow(renamed);
  assert.equal(pressed(s).lines[0].graphic, 'Guest name');

  s = asked(start(HOCKEY()), (file) => addAfter(file, 'anna', { graphic: 'Name', name: 'Maria' }));
  removeShowCue('show', 'anna');
  removeShowCue('show', 'ben');
  const list = listSuggestion(show(), s, how());
  assert.equal(list.lines[0].locked, 'Its graphic is no longer in the show.');
  held(s, only('Maria'));
});

// ── Case 4 ────────────────────────────────────────────────────────────────────

const FOLDERS = (mode = 'manual') => showOf(
  [card('open', 'Opening'), person('anna', 'Anna', { folderId: 'F' }), person('ben', 'Ben', { folderId: 'F' }), card('score', 'Score'), person('cleo', 'Cleo', { folderId: 'G' })],
  { folders: [{ id: 'F', name: 'Guests', mode }, { id: 'G', name: 'Guests', mode: 'manual' }] },
);

test('case 4: what a file cannot say is refused by its row’s name', () => {
  const read = start(HOCKEY());
  const one = (edit) => { const all = refused(read, edit); assert.equal(all.length, 1, all.join('\n')); return all[0]; };
  assert.equal(one((f) => f.rows.splice(1, 1)), 'Anna is not in the file. To remove it, write `"remove": true` in its row.');
  assert.match(one((f) => { f.rows = []; }), /^The file has no rows/);
  assert.match(one((f) => { f.show.id = 'other'; }), /another show, not “Hockey”/);
  assert.match(one((f) => { f.rows.push({ ...f.rows[1] }); }), /^Anna: its id is in the file twice/);
  assert.match(one((_f, at) => { at('anna').colour = 'red'; }), /^Anna: NoaCG does not know “colour”/);
  assert.match(one((_f, at) => { at('anna').values.f9 = 'x'; }), /^Anna: there is no field “f9”/);
  assert.match(one((_f, at) => { at('open').values.f3 = 'up'; }), /^Opening: Side cannot be “up”/);
  assert.match(one((_f, at) => { at('open').values.f2 = 'three'; }), /^Opening: Points cannot be “three”/);
  assert.match(one((_f, at) => { at('open').values.f5 = ''; }), /^Opening: Colour cannot be empty/);
  assert.match(one((_f, at) => { at('open').values.f2 = 3.5; }), /is a text in quotes/);
  assert.match(one((_f, at) => { at('anna').values.f0 = 'a\nb'; }), /^Anna: Name is one line/);
  assert.match(one((_f, at) => { at('anna').values.f0 = 'a\u0007'; }), /cannot be shown/);
  assert.match(one((_f, at) => { at('anna').values.f0 = '\ud83d'; }), /cannot be shown/);
  assert.match(one((_f, at) => { delete at('anna').values.f1; }), /^Anna: “Title” is missing/);
  assert.match(one((_f, at) => { at('anna').name = ' '; }), /^Anna: The name cannot be empty/);
  assert.match(one((_f, at) => { at('anna').graphic = 'g2'; }), /^Anna: “graphic” cannot be changed here/);
  assert.match(one((f) => f.rows.push({ graphic: 'Clock', name: 'Time' })), /^Time: there is no graphic “Clock”/);
  assert.match(one((f) => f.rows.push({ id: 'new-1', graphic: 'g1', name: 'Maria' })), /^Maria: there is no row with this id/);
  assert.match(one((f) => f.rows.push({ graphic: 'g1', name: 'Maria', auto: { after: 5 } })), /does not know “auto”/);
  assert.match(one((f) => { f.graphics[0].name = 'x'; }), /^Graphics cannot be changed here/);
  assert.match(one((f) => { for (let i = 0; i < 201; i += 1) f.rows.push({ graphic: 'g1', name: `P${i}` }); }), /at most 200 rows. This one changes 201/);
  for (const old of [{ ...read, settled: true }, { ...read, at: '2026-11-01T00:00:00Z' }, { ...read, at: 'x' }, undefined]) {
    assert.deepEqual(suggestChange(old, showFile(read.show), { newId, now: NOW }), { ok: false, refusals: [READ_AGAIN] });
  }
});

test('case 4: folders: a split one, two of one name, and a row after one', () => {
  const read = start(FOLDERS());
  assert.deepEqual(refused(read, (file) => moveRow(file, 'score', 'anna')), ['The rows of the folder “Guests” do not stand together.']);
  assert.deepEqual(refused(read, (file) => addAfter(file, 'anna', { graphic: 'g1', name: 'Maria', folder: 'Guests' })), ['Maria: 2 folders are called “Guests”. Write the id.']);
  const s = asked(read, (file) => addAfter(file, 'ben', { graphic: 'g1', name: 'Maria' }));
  // Somebody put another row last in the folder since: a loose row goes after the whole of it.
  moveInRundown('show', { cueId: 'score' }, { into: 'F' });
  pressed(s);
  assert.deepEqual(show().cues.map((c) => [c.label, c.folderId]), [['Opening', undefined], ['Anna', 'F'], ['Ben', 'F'], ['Score', 'F'], ['Maria', undefined], ['Cleo', 'G']]);
});

test('case 4: a folder moves as one line, and keeps its place while its rows change', () => {
  let s = asked(start(FOLDERS('together')), (file) => { file.rows = [file.rows[0], file.rows[3], file.rows[1], file.rows[2], file.rows[4]]; });
  // Two readings are equal: the earlier one stays, so the row after the folder is what moves.
  assert.deepEqual(said(listSuggestion(show(), s, how())), ['+ change Score']);
  s = asked(start(FOLDERS('together')), (file) => { file.rows = [file.rows[0], file.rows[3], file.rows[4], file.rows[1], file.rows[2]]; });
  const list = pressed(s);
  assert.deepEqual(said(list), ['+ folder Guests']);
  assert.deepEqual(labels(), ['Opening', 'Score', 'Cleo', 'Anna', 'Ben']);
  assert.deepEqual(list.lines[0].move, { from: { after: 'Opening', folder: null }, to: { after: 'Cleo', folder: null, plays: null } });

  // All old rows leave a folder and a new one comes, while Studio moved the folder to the end.
  const small = showOf([person('a', 'A'), person('b', 'B', { folderId: 'F' }), person('c', 'C'), person('d', 'D')], { folders: [{ id: 'F', name: 'F', mode: 'manual' }] });
  s = asked(start(small), (file, at) => { file.rows = [at('a'), { ...at('d'), folder: 'F' }, at('c'), { ...at('b'), folder: null }]; });
  moveInRundown('show', { folderId: 'F' }, { end: true });
  pressed(s, { ticks: only('b', 'd') });
  assert.deepEqual(labels(), ['A', 'C', 'B', 'D']);
  assert.deepEqual(show().folders.map((f) => f.id), ['F']);
});

test('case 4: an empty folder gets its first row, where the file has it', () => {
  const s = asked(start(showOf([person('a', 'A'), person('b', 'B')], { folders: [{ id: 'E', name: 'Break', mode: 'together', empty: true }] })), (file) => {
    addAfter(file, 'a', { graphic: 'g1', name: 'Maria', folder: 'Break' });
  });
  const list = pressed(s);
  assert.deepEqual(list.lines[0].goes, ['“Break” gets its first row.']);
  assert.deepEqual(list.lines[0].move.to, { after: 'A', folder: 'Break', plays: 'all together' });
  assert.deepEqual(show().cues.map((c) => c.folderId), [undefined, 'E', undefined]);
  assert.deepEqual(show().folders, [{ id: 'E', name: 'Break', mode: 'together' }]);
});

test('a move beside a removal is said, and made', () => {
  const four = showOf([person('a', 'A', { auto: { after: 5, then: 'next' } }), person('b', 'B'), person('c', 'C'), person('d', 'D')]);
  const swap = (more = () => {}) => (file, at) => { at('c').remove = true; more(at('b'), file); file.rows = [at('b'), at('c'), at('a'), ...file.rows.slice(3)]; };
  let list = pressed(asked(start(four), swap((b) => { b.values.f1 = 'Coach'; })), { ticks: (_t, l) => new Set(l.lines.map((x) => x.key)) });
  assert.deepEqual(line(list, 'b').move, { from: { after: 'A', folder: null }, to: { after: null, folder: null, plays: null } });
  assert.deepEqual(labels(), ['B', 'A', 'D']);
  list = pressed(asked(start(four), swap()), { ticks: (_t, l) => new Set(l.lines.map((x) => x.key)) });
  assert.deepEqual([said(list), labels()], [['+ change B', '+ remove C'], ['B', 'A', 'D']]);
  pressed(asked(start(four), swap((_b, file) => { file.rows.push({ graphic: 'g1', name: 'E' }); })), { ticks: (_t, l) => new Set(l.lines.map((x) => x.key)) });
  assert.deepEqual(labels(), ['B', 'A', 'D', 'E']);
});

test('an old show with two rows of one id is left as it is', () => {
  const s = asked(start(HOCKEY()), (_f, at) => { at('ben').name = 'Benjamin'; });
  const key = [...store].find(([, v]) => v.includes('"Hockey"'))[0], stored = JSON.parse(store.get(key));
  stored[0].cues.push({ ...stored[0].cues[1], label: 'Second Anna' });
  store.set(key, JSON.stringify(stored));
  assert.match(press(s).error, /^Two rows of this show have the same id/);
});

test('a folder with something on air is not moved without a tick, also when nobody knows which cue it is', () => {
  const s = asked(start(FOLDERS()), (file) => { moveRow(file, 'anna', 'cleo'); moveRow(file, 'ben', 'anna'); });
  assert.deepEqual(said(listSuggestion(show(), s, how())), ['+ folder Guests']);
  for (const air of [{ cues: new Set(['ben']) }, { next: new Set(['ben']) }, { sources: new Set(['g1']) }]) {
    const list = listSuggestion(show(), s, how(air));
    assert.deepEqual(said(list), ['- folder Guests']);
    assert.deepEqual(line(list, 'F').why, ['Something in it is on air, or next.']);
  }
});

test('while the server plays something nobody can name, no file is changed or moved without a tick', () => {
  const record = showOf([clip('one', 'One', { folderId: 'F' }), card('open', 'Opening'), clip('two', 'Two'), card('score', 'Score')], { folders: [{ id: 'F', name: 'Clips', mode: 'manual' }], playoutItems: [item('one'), item('two')] });
  const s = asked(start(record), (file, at) => { at('two').name = 'Second'; at('open').note = 'Long'; moveRow(file, 'one', 'score'); });
  assert.deepEqual(said(listSuggestion(show(), s, how())), ['+ change Opening', '+ change Two', '+ folder Clips']);
  const list = listSuggestion(show(), s, how({ unidentifiedServer: true }));
  assert.deepEqual(said(list), ['+ change Opening', '- change Two', '- folder Clips']);
  for (const id of ['two', 'F']) assert.deepEqual(line(list, id).why, ['Something plays on the server that this page cannot name.']);
});

// ── Case 5 ────────────────────────────────────────────────────────────────────

const device = (id, name, more = {}) => cue(id, '', name, {}, { source: 'control', control: { v: 1, kind: 'http', method: 'GET', url: 'http://10.0.0.9/secret-word', headers: [], body: '' }, ...more });
const MARKED = () => showOf([
  person('anna', 'Anna'),
  device('light', 'Lights'),
  cue('typed', 'g1', 'Typed', { f0: 'x' }, { typed: { v: 99, later: true } }),
  person('live', 'Candidate', { stagedFrom: { candidateId: 'c', fields: ['f0'], at: '' } }),
  card('vote', 'Vote'),
  card('fed', 'Fed'),
  clip('intro', 'Intro'),
], { playoutItems: [item('intro')], bindings: { Card: { f0: ['x', 'y'] } }, resultCues: { q1: 'vote' } });

test('case 5: what cannot be changed is in the file with its reason, and nothing of a device or a file', () => {
  const read = start(MARKED());
  const rows = Object.fromEntries(showFile(read.show).rows.map((r) => [r.id, r]));
  assert.equal(rows.light.fixed, 'it sends to a device');
  assert.equal(rows.intro.fixed, 'it plays a file');
  assert.equal(rows.vote.fixed, 'a vote or a question fills it');
  assert.ok(rows.typed.later);
  assert.deepEqual(rows.live.kept, { f0: 'a message or live data fills it' });
  assert.equal(read.show.graphics[1].kept.f0, 'it follows data');
  assert.doesNotMatch(JSON.stringify(read), /secret-word|10\.0\.0\.9|INTRO/);
});

test('case 5: a change of a marked part is refused, and again when a changed program sends it all the same', () => {
  const read = start(MARKED());
  const why = (edit) => refused(read, edit).join('\n');
  assert.match(why((_f, at) => { at('vote').values = { f0: 'x' }; }), /^Vote: “f0” cannot be changed here: a vote or a question fills it\.$/);
  assert.match(why((_f, at) => { at('live').values.f0 = 'x'; }), /^Candidate: “f0” cannot be changed here: a message/);
  assert.match(why((_f, at) => { at('fed').values.f0 = 'x'; }), /^Fed: “f0” cannot be changed here: it follows data/);
  assert.match(why((_f, at) => { at('light').control = { url: 'x' }; }), /^Lights: NoaCG does not know “control”/);
  assert.match(why((_f, at) => { at('typed').name = 'x'; }), /^Typed: a later version of NoaCG made it, so it can only be moved/);
  assert.match(why((_f, at) => { at('typed').remove = true; }), /can only be moved/);

  const s = asked(read, (_f, at) => { at('anna').note = 'x'; });
  const forged = (change) => { const back = readSuggestion({ ...s, changes: [change] }); assert.ok(back.ok); return back.suggestion; };
  for (const [id, part] of [['vote', 'values.f1'], ['live', 'values.f0'], ['fed', 'values.f0'], ['light', 'values.url'], ['typed', 'name'], ['typed', 'values.f0'], ['anna', 'values.f9']]) {
    const bad = forged({ id, parts: [{ part, was: '', to: 'y' }] });
    const list = listSuggestion(show(), bad, how());
    assert.ok(line(list, id).locked, `${id} ${part}`);
    held(bad, only(id));
  }
  assert.ok(line(listSuggestion(show(), forged({ id: 'fed', parts: [{ part: 'values.f3', was: 'l', to: 'up' }] }), how()), 'fed').locked);
});

test('case 5: a marked row can be moved, renamed and removed, and only Undo brings it back', () => {
  let s = asked(start(MARKED()), (file, at) => {
    moveRow(file, 'typed', 'intro');
    Object.assign(at('light'), { name: 'House lights', note: 'Dim' });
    at('intro').remove = true;
  });
  const list = pressed(s, { ticks: (t) => new Set([...t, 'row:intro']) });
  assert.deepEqual(said(list), ['+ change Lights', '+ remove Intro', '+ change Typed']);
  assert.deepEqual(line(list, 'intro').goes, ['Its file “INTRO” leaves the production with it.']);
  assert.ok(line(list, 'intro').undoOnly);
  assert.deepEqual(show().cues.find((c) => c.id === 'light').control, MARKED().cues[1].control);

  s = asked(start(MARKED()), (_f, at) => { at('light').remove = true; });
  assert.match(pressed(s).lines[0].goes.join(), /message it sends has changed since is not checked/);
});

test('case 5: a later version’s cue keeps its folder', () => {
  const later = () => { const r = FOLDERS(); r.cues[1].typed = { v: 99 }; return r; };
  const read = start(later());
  assert.match(refused(read, (file) => { moveRow(file, 'anna', 'open').folder = null; }).join(), /^Anna: .*and keeps its folder/);
  const s = asked(read, (file) => moveRow(file, 'anna', 'ben'));
  pressed(s);
  assert.deepEqual(labels(), ['Opening', 'Ben', 'Anna', 'Score', 'Cleo']);
});

test('a stored text over the limit can be made shorter', () => {
  const record = HOCKEY();
  record.cues[1].note = 'x'.repeat(20_500);
  pressed(asked(start(record), (_f, at) => { at('anna').note = 'Short'; }));
  assert.equal(show().cues[1].note, 'Short');
});

test('a suggestion from outside is read strictly', () => {
  const s = asked(start(HOCKEY()), guests);
  assert.deepEqual(readSuggestion({ ...s, v: 2, more: 1 }), { ok: false, error: RELOAD });
  const add = s.adds[0];
  for (const bad of [
    null, [], {}, { ...s, more: 1 }, { ...s, order: s.order.slice(1) }, { ...s, order: [...s.order, s.order[0]] }, { ...s, read: [['x']] },
    { ...s, adds: [{ ...add, id: 'x' }, s.adds[1]] }, { ...s, adds: [{ ...add, folderId: 'F' }, s.adds[1]] }, { ...s, adds: [{ ...add, values: { f0: 1 } }, s.adds[1]] },
    { ...s, changes: [{ id: 'nobody', parts: [{ part: 'name', was: '', to: 'x' }] }] }, { ...s, changes: [{ id: 'anna', parts: [{ part: 'control', was: '', to: 'x' }] }] },
    { ...s, changes: [{ id: 'anna', parts: [] }] }, { ...s, changes: [{ id: 'anna', parts: [{ part: 'note', was: '', to: 'x'.repeat(20_001) }] }] },
    { ...s, removes: [{ id: 'anna', print: 'x' }, { id: 'anna', print: 'x' }] }, { ...s, names: { anna: 1 } }, { ...s, names: { anna: 'a\u0007' } }, { ...s, names: { anna: 'x'.repeat(201) } },
    { ...s, read: Array.from({ length: 2001 }, (_, i) => [`r${i}`, null]), order: [...Array.from({ length: 2001 }, (_, i) => [`r${i}`, null]), ...s.adds.map((a) => [a.id, null])] },
  ]) assert.equal(readSuggestion(bad).ok, false, JSON.stringify(bad)?.slice(0, 80));
});

// ── Case 6: on air ────────────────────────────────────────────────────────────

test('case 6: on air, next of a timer, in a running folder, and when air is not known', () => {
  const edit = (_f, at) => { at('anna').values.f1 = 'Coach'; at('ben').remove = true; at('cleo').note = 'x'; };
  const s = asked(start(FOLDERS('together')), edit);
  let list = listSuggestion(show(), s, how({ cues: new Set(['cleo']), folders: new Set(['F']) }));
  assert.deepEqual(said(list), ['x change Anna', 'x remove Ben', '- change Cleo']);
  assert.deepEqual(line(list, 'cleo').why, ['On air now.']);
  assert.equal(press(s, { air: { folders: new Set(['F']) }, ticks: only('anna') }).error, 'Anna: Its folder is running.');

  list = listSuggestion(show(), s, how({ next: new Set(['anna', 'ben']) }));
  assert.deepEqual(said(list), ['- change Anna', 'x remove Ben', '+ change Cleo']);
  list = listSuggestion(show(), s, how({ cues: null }));
  assert.deepEqual(said(list), ['- change Anna', 'x remove Ben', '- change Cleo']);
  assert.ok(list.airUnknown);
  // The graphic is up, and which of its cues it is nobody knows.
  assert.equal(line(listSuggestion(show(), s, how({ sources: new Set(['g1']) })), 'ben').locked, 'It is on air.');

  // Once it cannot be told what is on air, no tick is kept.
  const told = listSuggestion(show(), s, how());
  assert.ok(told.ticked.length);
  assert.deepEqual([...keptTicks(told, list)], []);
  assert.ok(keptTicks(list = listSuggestion(show(), s, how({ cues: null }), only('cleo')(null, list)), list).has('row:cleo'), 'a tick made while it was so stays');

  // It goes on air between Look and the press; the write asks again.
  const shown = listSuggestion(show(), s, how());
  assert.equal(writeShowChange('show', (stored, deps) => agreedChange(stored, s, how({ cues: new Set(['anna']) }), shown, deps)).error, LOOK_AGAIN);
});

// ── Case 7: by itself ─────────────────────────────────────────────────────────

test('case 7: a row that a timer would take is not ticked, with a clip and a device cue between them too', () => {
  const record = showOf([person('anna', 'Anna', { auto: { after: 5, then: 'next' } }), clip('intro', 'Intro'), device('light', 'Lights'), card('break', 'Break'), card('score', 'Score')], { playoutItems: [item('intro')] });
  let s = asked(start(record), (file) => addAfter(file, 'light', { graphic: 'g1', name: 'Maria' }));
  let list = listSuggestion(show(), s, how());
  assert.deepEqual(said(list), ['- new Maria']);
  assert.deepEqual(line(list, s.adds[0].id).why, ['After Anna, Maria goes on air by itself.']);
  list = pressed(s, { ticks: only('Maria') });
  assert.deepEqual(list.byItself, ['After Anna, Maria goes on air by itself.']);

  // The break is only moved away, and a row that nobody touched becomes the next one.
  s = asked(start(record), (file) => moveRow(file, 'break', 'score'));
  list = listSuggestion(show(), s, how());
  assert.deepEqual(said(list), ['- change Score']);
  assert.deepEqual(line(list, 'score').why, ['After Anna, Score goes on air by itself.']);
  s = asked(start(record), (_f, at) => { at('break').remove = true; });
  assert.deepEqual(line(listSuggestion(show(), s, how()), 'break').why, ['After Anna, Score goes on air by itself.']);
  // The words of the next one are no change of what follows.
  s = asked(start(record), (_f, at) => { at('break').values.f0 = 'Pause'; });
  assert.deepEqual(said(pressed(s)), ['+ change Break']);
});

test('case 7: a clip that plays the next one, over graphics between them', () => {
  const record = showOf([clip('one', 'One', { playback: { end: 'next' } }), person('anna', 'Anna'), clip('two', 'Two'), clip('three', 'Three')], { playoutItems: [item('one'), item('two'), item('three')] });
  const s = asked(start(record), (file) => moveRow(file, 'two', 'three'));
  assert.deepEqual(line(listSuggestion(show(), s, how()), 'three').why, ['After One, Three goes on air by itself.']);
});

test('case 7: folders that play: into a running one, into one that plays through, and one whose Take is refused', () => {
  let s = asked(start(FOLDERS('together')), (file) => addAfter(file, 'ben', { graphic: 'g2', name: 'Table', folder: 'F' }));
  assert.equal(line(listSuggestion(show(), s, how({ folders: new Set(['F']) })), s.adds[0].id).locked, 'Its folder is running.');

  const together = showOf([card('a', 'A', { folderId: 'F' }), person('b', 'B')], { folders: [{ id: 'F', name: 'Start', mode: 'together' }] });
  s = asked(start(together), (file) => addAfter(file, 'a', { graphic: 'g2', name: 'Two', folder: 'F' }));
  const list = listSuggestion(show(), s, how());
  assert.equal(list.lines[0].tick, false);
  assert.match(list.lines[0].why[0], /^The folder “Start” could not be taken then: A and Two are both cues of Card/);
  assert.match(pressed(s, { ticks: only('Two') }).byItself[0], /could not be taken then/);

  const through = showOf([clip('one', 'One', { folderId: 'F' }), clip('two', 'Two', { folderId: 'F' }), person('anna', 'Anna'), clip('three', 'Three')], { folders: [{ id: 'F', name: 'Reel', mode: 'through' }], playoutItems: [item('one'), item('two'), item('three')] });
  s = asked(start(through), (file) => { addAfter(file, 'one', { graphic: 'g1', name: 'Maria', folder: 'F' }); moveRow(file, 'three', 'one').folder = 'F'; });
  const reel = listSuggestion(show(), s, how());
  assert.match(line(reel, s.adds[0].id).locked, /plays clips and audio files only/);
  assert.deepEqual(line(reel, 'three').why, ['After One, Three goes on air by itself.', 'After Three, Two goes on air by itself.']);
  assert.equal(line(reel, 'three').move.to.plays, 'its clips one after another');

  // Out of it again: what followed does not follow any more.
  s = asked(start(through), (file) => { moveRow(file, 'one', 'three').folder = null; });
  assert.deepEqual(line(listSuggestion(show(), s, how()), 'one').why, ['After One, nothing goes on air by itself any more.']);

  // An old record with a graphic in such a folder: a new name of it is no new fault.
  through.cues[2].folderId = 'F';
  s = asked(start(through), (_f, at) => { at('anna').name = 'Anna Virta'; });
  const renamed = pressed(s);
  assert.deepEqual([said(renamed), renamed.byItself], [['+ change Anna'], []]);
});

// ── Case 12: what goes with it ────────────────────────────────────────────────

test('case 12: the last row of a graphic, a key, and a folder that loses its last row', () => {
  const record = showOf([card('open', 'Opening', { hotkey: 'v' }), person('anna', 'Anna', { folderId: 'F' }), person('ben', 'Ben')], { folders: [{ id: 'F', name: 'Guests', mode: 'together' }] });
  const s = asked(start(record), (file, at) => { at('open').remove = true; moveRow(file, 'anna', 'ben').folder = null; });
  const first = listSuggestion(show(), s, how());
  assert.deepEqual(said(first), ['- remove Opening', '+ change Anna']);
  assert.deepEqual(line(first, 'open').why, ['It is the last row of its graphic, which goes with it.']);
  const list = pressed(s, { ticks: only('open', 'anna') });
  assert.deepEqual(line(list, 'open').goes, ['The graphic “Card” goes with it.', 'Its key V goes with it.']);
  assert.deepEqual(line(list, 'anna').goes, ['The folder “Guests” goes with it. It plays all together.']);
  assert.ok(line(list, 'open').undoOnly && line(list, 'anna').undoOnly);
  assert.equal(show().folders, undefined);
  assert.deepEqual(show().graphics.map((g) => g.name), ['Name']);
});

test('case 12: of two removals that empty a graphic only the second is left, and a new row keeps the graphic', () => {
  const two = (_f, at) => { at('anna').remove = true; at('ben').remove = true; };
  let s = asked(start(HOCKEY()), two);
  assert.deepEqual(said(listSuggestion(show(), s, how())), ['+ remove Anna', '- remove Ben']);
  s = asked(start(HOCKEY()), (file, at) => { two(file, at); addAfter(file, 'ben', { graphic: 'g1', name: 'Maria' }); });
  assert.deepEqual(said(pressed(s)), ['+ remove Anna', '+ remove Ben', '+ new Maria']);
});

test('a row changed in any way since is not removed unseen', () => {
  const s = asked(start(HOCKEY()), (_f, at) => { at('ben').remove = true; });
  assert.equal(line(listSuggestion(show(), s, how()), 'ben').undoOnly, false);
  const edited = structuredClone(show());
  edited.cues.find((c) => c.id === 'ben').auto = { after: 9, then: 'out' };
  upsertShow(edited);
  const list = listSuggestion(show(), s, how());
  assert.deepEqual(line(list, 'ben').why, ['Changed in Studio since.']);
  assert.ok(line(list, 'ben').undoOnly);
  // Ticked all the same, and then edited once more before the press.
  const shown = listSuggestion(show(), s, how(), only('ben')(null, list));
  updateShowCue('show', 'ben', { note: 'Typed just now' });
  assert.equal(writeShowChange('show', (stored, deps) => agreedChange(stored, s, how(), shown, deps)).error, LOOK_AGAIN);
  assert.deepEqual([...keptTicks(shown, listSuggestion(show(), s, how()))], []);
});

test('a menu’s empty choice can be chosen', () => {
  const quiz = graphic('g1', 'Quiz', [field('f0', 'Chosen', 'dropdown', { items: [{ text: '—', value: '' }, { text: 'A', value: 'A' }] })]);
  const s = asked(start({ ...showOf([cue('q', 'g1', 'Q1', { f0: 'A' })]), graphics: [quiz] }), (_f, at) => { at('q').values.f0 = ''; });
  pressed(s);
  assert.equal(show().cues[0].values.f0, '');
});

// ── What every write does besides ─────────────────────────────────────────────

const SCENES = (cues, over = {}) => showOf(cues, { obsScenes: true, folders: [{ id: 'S1', name: 'Wide', mode: 'manual', obsScene: true }, { id: 'S2', name: 'Close', mode: 'manual', obsScene: true }], ...over });

test('OBS scenes: a graphic in a second scene is done by hand, and a further scene that is left is named', () => {
  const record = SCENES([person('anna', 'Anna', { folderId: 'S1', alsoIn: ['S2'] }), card('open', 'Opening', { folderId: 'S2' }), person('ben', 'Ben')]);
  let s = asked(start(record), (file) => addAfter(file, 'open', { graphic: 'g1', name: 'Maria', folder: 'S2' }));
  assert.match(listSuggestion(show(), s, how()).lines[0].locked, /^This row alone would put “Name” in two OBS scenes/);
  held(s, only('Maria'));
  s = asked(start(record), (file) => { moveRow(file, 'anna', 'ben').folder = null; });
  assert.deepEqual(pressed(s).lines[0].goes, ['“Anna” leaves “Close” too.', 'The folder “Wide” goes with it.']);
  // The scene's last row moves out while another scene's row is also in it: the scene stays.
  s = asked(start(record), (file) => { moveRow(file, 'open', 'ben').folder = null; });
  assert.deepEqual(pressed(s).lines[0].goes, ['“Close” stays as an OBS scene with nothing in it.']);
});

test('OBS scenes: an old show with one graphic in two scenes can still be changed, and what NoaCG tidies is said', () => {
  start(HOCKEY());
  // Written to the store as an older version left it.
  const old = SCENES([person('anna', 'Anna', { folderId: 'S1' }), person('ben', 'Ben', { folderId: 'S2' }), card('open', 'Opening')]);
  const key = [...store].find(([, v]) => v.includes('"Hockey"'))[0];
  store.set(key, JSON.stringify([old]));
  assert.deepEqual(show().cues.map((c) => c.sourceId), ['g1', 'g1', 'g2']);
  const s = asked(readNow(), (_f, at) => { at('open').note = 'x'; });
  const list = pressed(s);
  assert.deepEqual(list.also, ['“Ben” gets a copy of its graphic, which is in another OBS scene too.']);
  assert.equal(show().graphics.length, 3);
});

test('an audience question that hides its answer keeps it off, and the line says so', () => {
  const quiz = graphic('g1', 'Quiz', [field('f0', 'Question'), field('f1', 'Correct answer')]);
  const record = { ...showOf([cue('q', 'g1', 'Q1', { f0: 'Old?', f1: 'B' })]), graphics: [quiz], questions: [{ id: 'quiz-1', type: 'quiz', text: 'Who won?', options: ['A', 'B'], correct: 1 }] };
  const s = asked(start(record), (_f, at) => { at('q').values.f0 = 'Who won?'; });
  const list = listSuggestion(show(), s, how());
  assert.match(list.lines[0].locked, /^NoaCG empties “Correct answer” of “Q1”/);
  held(s, only('q'));
  // Also where the answer is the very thing that is suggested, in a changed row and in a new one.
  record.cues[0].values = { f0: 'Who won?', f1: '' };
  const answers = asked(start(record), (file, at) => { at('q').values.f1 = 'B'; addAfter(file, 'q', { graphic: 'g1', name: 'Q2', values: { f0: 'Who won?', f1: 'B' } }); });
  const both = listSuggestion(show(), answers, how());
  assert.deepEqual(said(both), ['x change Q1', 'x new Q2']);
  for (const l of both.lines) assert.match(l.locked, /^NoaCG empties “Correct answer”/);
});

// ── Any order, any ticks, any change meanwhile ────────────────────────────────

/** Small repeatable chance. */
const chance = (seed) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };

function shuffled(rand, spots) {
  const units = [];
  for (const [id, folder] of spots) { const u = folder && units.find((x) => x.folder === folder); if (u) u.rows.push(id); else units.push({ folder, rows: [id] }); }
  const rows = units.flatMap((u) => u.rows);
  for (let i = 0; i < 1 + rand() * 3; i += 1) {
    if (rand() < 0.4) units.splice(Math.floor(rand() * units.length), 0, ...units.splice(Math.floor(rand() * units.length), 1));
    else {
      const id = rows[Math.floor(rand() * rows.length)], from = units.find((u) => u.rows.includes(id));
      from.rows.splice(from.rows.indexOf(id), 1);
      if (!from.rows.length) units.splice(units.indexOf(from), 1);
      const to = rand() < 0.5 && units.filter((u) => u.folder)[Math.floor(rand() * units.filter((u) => u.folder).length)];
      if (to) to.rows.splice(Math.floor(rand() * (to.rows.length + 1)), 0, id);
      else units.splice(Math.floor(rand() * (units.length + 1)), 0, { folder: null, rows: [id] });
    }
  }
  return units.flatMap((u) => u.rows.map((id) => [id, u.folder]));
}

test('orders: every move together is the suggested order, and the rest keeps its own', () => {
  const rand = chance(7);
  for (let round = 0; round < 1500; round += 1) {
    const size = 2 + Math.floor(rand() * 8);
    const read = shuffled(rand, Array.from({ length: size }, (_, i) => [`r${i}`, i >= 2 && i < 5 ? 'F' : i >= 6 && i < 8 ? 'G' : null]));
    const wanted = shuffled(rand, read);
    const adds = new Set();
    for (let i = 0; i < rand() * 3; i += 1) { const at = Math.floor(rand() * (wanted.length + 1)), beside = wanted[at - 1]; adds.add(`n${i}`); wanted.splice(at, 0, [`n${i}`, beside && beside[1] && wanted[at]?.[1] === beside[1] ? beside[1] : null]); }
    const { moved } = shifts(read, wanted);
    assert.deepEqual(place(read, wanted, { moves: moved, adds, ghosts: new Set() }), wanted.map(([a, b]) => [a, b]), JSON.stringify({ read, wanted }));
    assert.deepEqual([...shifts(read, read).unsure], []);
    // With rows that are only shown, the others stand as without them.
    const ghosts = new Set([...adds].filter(() => rand() < 0.5));
    const some = new Set([...moved].filter(() => rand() < 0.6));
    const shown = place(read, wanted, { moves: some, adds, ghosts }).filter(([id]) => !ghosts.has(id));
    assert.deepEqual(shown, place(read, wanted, { moves: some, adds: new Set([...adds].filter((a) => !ghosts.has(a))), ghosts: new Set() }), JSON.stringify({ read, wanted, some: [...some], ghosts: [...ghosts] }));
  }
});

/** A show with folders of every kind, clips, device cues, timers and, sometimes, OBS scenes. */
function anyShow(rand) {
  const some = (list) => list[Math.floor(rand() * list.length)];
  const scenes = rand() < 0.4, items = [], cues = [];
  const folders = ['F', 'G', 'H'].map((id) => ({ id, name: `Folder ${id}`, mode: some(['manual', 'together', 'through']), ...(rand() < 0.3 ? { end: 'loop' } : {}), ...(scenes && rand() < 0.7 ? { obsScene: true } : {}) }));
  let next = 0, folder = null;
  for (let i = 0; i < 5 + rand() * 6; i += 1) {
    if (rand() < 0.45) folder = rand() < 0.6 && next < 3 ? folders[next++] : null;
    const id = `c${i}`, r = rand(), more = { ...(folder ? { folderId: folder.id } : {}), ...(rand() < 0.15 ? { hotkey: `${i}` } : {}) };
    if ((folder?.mode === 'through' && rand() < 0.95) || r < 0.25) {
      items.push(item(id, { layer: 10 + Math.floor(rand() * 2) }));
      cues.push(clip(id, `Row ${i}.`, { ...more, ...(rand() < 0.4 ? { playback: { end: 'next' } } : {}) }));
    } else if (r < 0.35) cues.push(device(id, `Row ${i}.`, more));
    else cues.push(some([person, card])(id, `Row ${i}.`, { ...more, ...(rand() < 0.3 ? { auto: { after: 5, then: some(['next', 'out-next', 'out']) } } : {}), ...(folder?.obsScene && rand() < 0.4 ? { alsoIn: ['F', 'G', 'H'].filter((f) => f !== folder.id) } : {}) }));
  }
  const used = folders.filter((f) => cues.some((c) => c.folderId === f.id) || (rand() < 0.3 && (f.empty = true)));
  return showOf(cues, { folders: used, playoutItems: items, ...(scenes ? { obsScenes: true } : {}) });
}

test('shows: random suggestions, changes in Studio meanwhile, air and random ticks change only what the list says', () => {
  const rand = chance(11);
  const some = (list) => list[Math.floor(rand() * list.length)];
  let wrote = 0;
  for (let round = 0; round < 400; round += 1) {
    start(anyShow(rand));
    // One write first, so that what NoaCG tidies in a new record is done.
    updateShowCue('show', 'c0', { note: 'n' });
    const read = readNow();
    const s = asked(read, (file, at) => {
      file.rows = shuffled(rand, file.rows.map((r) => [r.id, r.folder])).map(([id, folder]) => ({ ...at(id), folder }));
      for (const row of file.rows) { const r = rand(); if (r < 0.15) row.remove = true; else if (r < 0.3 && row.values.f0 !== undefined) row.values.f0 = `New ${row.id}`; else if (r < 0.4) row.name = `Renamed ${row.id}.`; }
      for (let i = 0; i < rand() * 3 && read.show.graphics.length; i += 1) {
        const to = Math.floor(rand() * (file.rows.length + 1)), before = file.rows[to - 1]?.folder ?? null, after = file.rows[to]?.folder ?? null;
        file.rows.splice(to, 0, { graphic: some(read.show.graphics).id, name: `Added ${i}.`, folder: before === after || rand() < 0.5 ? before : null });
      }
    });
    for (let i = 0; i < rand() * 3 - 0.5; i += 1) {
      const now = show().cues, one = some(now), two = some(now), r = rand();
      if (r < 0.4) moveInRundown('show', { cueId: one.id }, { after: two.id });
      else if (r < 0.6 && now.length > 2) removeShowCue('show', one.id);
      else if (r < 0.8) updateShowCue('show', one.id, { label: `Studio ${one.id}.` });
      else if (one.folderId) moveInRundown('show', { folderId: one.folderId }, { end: true });
    }
    const before = structuredClone(show()), kept = [...store];
    const few = (p) => new Set(before.cues.filter(() => rand() < p).map((c) => c.id));
    const air = rand() < 0.5 ? {} : { cues: few(0.15), next: few(0.1), folders: new Set((before.folders ?? []).filter(() => rand() < 0.3).map((f) => f.id)) };
    if (air.cues) air.sources = new Set(before.cues.filter((c) => air.cues.has(c.id) && c.sourceId).map((c) => c.sourceId));
    const members = (of, folder) => JSON.stringify(of.cues.filter((c) => c.folderId === folder));
    for (const ticks of [undefined, (_t, l) => new Set(l.lines.filter((x) => !x.locked && rand() < 0.6).map((x) => x.key))]) {
      store.clear(); for (const [k, v] of kept) store.set(k, v);
      const { list, error } = press(s, { ticks, air });
      const stuck = list.lines.some((l) => list.ticked.includes(l.key) && l.locked);
      assert.ok(error === null || error === 'Nothing is ticked.' || (ticks && stuck), `round ${round}: ${error}`);
      if (error !== null) continue;
      wrote += 1;
      const after = show();
      for (const id of [...(air.cues ?? []), ...(air.next ?? [])]) {
        const now = after.cues.find((c) => c.id === id);
        assert.ok(now, 'a cue on air, or next, went');
        if (!ticks) assert.deepEqual(now, before.cues.find((c) => c.id === id), 'a cue on air, or next, changed by itself');
      }
      if (!list.also.length) for (const f of air.folders ?? []) assert.equal(members(after, f), members(before, f), 'a running folder changed');
      if (!ticks) assert.deepEqual(list.byItself, [], 'something goes on air by itself after the first ticks');
    }
  }
  assert.ok(wrote > 500, `${wrote} presses wrote`);
});

test('a large suggestion is listed quickly', () => {
  const cues = Array.from({ length: 400 }, (_, i) => (i % 2 ? person : card)(`c${i}`, `Row ${i}`));
  const s = asked(start(showOf(cues)), (file) => { for (let i = 0; i < 200; i += 1) file.rows.splice(i * 3, 0, { graphic: 'g1', name: `P${i}` }); });
  const at = performance.now();
  assert.equal(listSuggestion(show(), s, how()).ticked.length, 200);
  const took = performance.now() - at;
  assert.ok(took < 10_000, `${Math.round(took)} ms`);
  console.log(`200 changes in 400 rows: ${Math.round(took)} ms`);
});
