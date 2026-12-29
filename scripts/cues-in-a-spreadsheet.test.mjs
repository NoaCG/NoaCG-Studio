// covers: src/control/{cueBook,bookFile}.ts, src/model/shows.ts
// guards: src/control/cueBook.ts, src/control/bookFile.ts
//
// THE SHOW'S CUES IN A SPREADSHEET (docs/work-specs/type-on-graphic/spec.md, "Cues in a spreadsheet",
// issue #4636): the file, the list of changes and the one write, in Node against the real modules. The
// presses are e2e/cues-in-a-spreadsheet.spec.ts.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import JSZip from 'jszip';
import './lib/tsResolve.mjs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, String(v)), removeItem: (k) => void store.delete(k),
  key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; }, clear: () => store.clear(),
};
globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
globalThis.CustomEvent ??= class { constructor(type) { this.type = type; } };
globalThis.dispatchEvent ??= () => true;

const { agreedEdit, bookOf, bookView, declinedOf, EMPTY_ROWS, keptTicks, lineLanded, listChanges, LOOK_AGAIN, makeBook, newMemory, readBook, remember } = await import('../src/control/cueBook.ts');
const { asCell } = await import('../src/control/cellWords.ts');
const { bookFile } = await import('../src/control/bookFile.ts');
const { parseWorkbook } = await import('../src/control/fileSource.ts');
const { loadShows, updateShowCue, upsertShow, writeCueBook, removeShowCue } = await import('../src/model/shows.ts');
const { parsePack } = await import('../src/packs/graphicsPack.ts');

let n = 0;
const newId = () => `id-${(n += 1)}`;
const field = (id, title, ftype = 'textfield', more = {}) => ({ field: id, ftype, title, value: '', ...more });
const template = (name, fields, more = {}) => ({ id: name, name, html: '', css: '', js: '', assets: [], fields, layers: [], ...more });
const NAME = template('Name', [field('f0', 'Name'), field('f1', 'Title')]);
const CARD = template('Card', [
  field('f0', 'Name'), field('f1', 'Name'), field('f2', 'Points', 'number'),
  field('f3', 'Side', 'dropdown', { value: 'l', items: [{ text: 'Left', value: 'l' }, { text: 'Right', value: 'r' }] }),
  field('f4', 'Logo shown', 'checkbox', { value: '1' }), field('f5', 'Rows', 'textarea'), field('f6', 'Colour', 'color', { value: '#ff0000' }), field('f7', 'Picture', 'filelist'),
]);
const cue = (id, sourceId, label, values, more = {}) => ({ id, sourceId, label, values, ...more });
const showOf = (over = {}) => ({
  id: 'show', name: 'Friday: talk show', version: 2, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  graphics: [{ id: 'g1', name: 'Name', template: structuredClone(NAME), savedAt: '' }, { id: 'g2', name: 'Card', template: structuredClone(CARD), savedAt: '' }],
  cues: [
    cue('a', 'g1', 'Anna', { f0: 'Anna', f1: 'Host' }),
    cue('b', 'g1', 'Ben', { f0: 'Ben', f1: 'Baker' }),
    cue('c', 'g1', 'Cleo', { f0: 'Cleo', f1: 'Singer' }),
    cue('d', 'g2', 'Card one', { f0: 'One', f1: 'Two', f2: '7', f3: 'r', f4: '0', f5: '7 | Virtanen\n9 | Aho', f6: '#00ff00', f7: 'x.png' }),
  ],
  ...over,
});
const AIR = { cues: new Set(), folders: new Set() };

beforeEach(() => { store.clear(); upsertShow(showOf()); });
const show = (id = 'show') => loadShows().find((s) => s.id === id);
const words = (id) => { const c = show().cues.find((x) => x.id === id); return c && [c.label, c.values.f0, c.values.f1]; };

/** The file as Excel would hand it back: its sheets, to be typed in. */
async function made(of = show()) {
  const book = makeBook(bookView(of, true), newId);
  const read = await parseWorkbook(await bookFile(book.sheets));
  assert.ok(read.ok);
  return { memory: newMemory(book), sheets: read.sheets };
}
const tab = (file, name = 'Name') => file.sheets.find((s) => s.name === name);
const rowOf = (file, id, name = 'Name') => tab(file, name).rows.find((r) => r.includes(id));
/** Type into a cell by its row's number and its heading. */
const type = (file, id, heading, text, name = 'Name') => { rowOf(file, id, name)[tab(file, name).rows[0].indexOf(heading)] = text; };
const empties = (file, name = 'Name') => tab(file, name).rows.slice(1).filter((r) => r.slice(0, -1).every((c) => !c)).map((r) => r[r.length - 1]);

const look = (file, { chosen = false, memory = file.memory, air = AIR, of = show() } = {}) => {
  const read = readBook(file.sheets);
  assert.ok(read.ok, read.error);
  const how = { chosen, memory };
  const list = listChanges(bookView(of), read.book, how, air);
  // As the dialog: what both sides have is kept at once, and the write looks with the memory of its list.
  const kept = remember(memory, read.book, bookView(of), chosen, list.agreed);
  if (memory === file.memory) file.memory = kept;
  return { book: read.book, how, air, list, kept };
};
/** Press Change with these ticks (absent: as they stand), as the dialog does. */
function press(file, seen, { ticks, air = seen.air } = {}) {
  const { book, how, list, kept } = seen;
  const ticked = new Set(ticks ?? list.lines.filter((l) => l.tick).map((l) => l.id));
  const result = writeCueBook('show', (stored) => agreedEdit(stored, book, how, list, ticked, air));
  if (result.error) return result.error;
  const view = bookView(show());
  const applied = [...list.lines, ...list.differs].filter((l) => ticked.has(l.id));
  for (const l of applied) assert.ok(lineLanded(view, l), `${l.id} landed`);
  file.memory = remember(kept, book, view, how.chosen, list.agreed, applied.map((l) => l.id), declinedOf(list, ticked));
  return null;
}
const ticks = (seen) => Object.fromEntries(seen.list.lines.map((l) => [l.id, l.tick]));

test('a file with nothing typed in it lists nothing: the test show, awkward texts and every kit', async () => {
  upsertShow(showOf({ cues: [...showOf().cues, cue('e', 'g1', ' ', { f0: 'a\r\nb\u0007', f1: '   ' }), cue('f', 'g1', '_x0041_', { f0: '=1+1 & <b>', f1: ' both ends ' })] }));
  const seen = look(await made());
  assert.deepEqual([seen.list.lines, seen.list.differs, seen.list.problems, seen.list.missing], [[], [], [], 0]);
  const packs = new URL('../public/packs/', import.meta.url);
  let tabs = 0;
  for (const name of readdirSync(packs).filter((f) => f.endsWith('.noacgpack.json'))) {
    const { pack } = parsePack(readFileSync(new URL(name, packs), 'utf8'));
    const graphics = pack.graphics.map((g, i) => ({ id: `g${i}`, name: g.template.name, template: g.template, savedAt: '' }));
    const of = showOf({ id: name, graphics, cues: (pack.rundown ?? []).flatMap((c, i) => { const g = graphics.find((x) => x.name === c.graphic); return g ? [cue(`c${i}`, g.id, c.label, c.values)] : []; }) });
    const { list, book } = look(await made(of), { of });
    assert.deepEqual([list.lines, list.differs, list.problems], [[], [], []], name);
    tabs += book.graphics.length;
  }
  assert.ok(tabs > 20, `${tabs} tabs`);
});

test('the form of a tab: headings one each, menus and switches in words, no picture, 20 numbered empty rows', async () => {
  const file = await made();
  assert.deepEqual(file.sheets.map((s) => [s.name, s.hidden]), [['Read me', false], ['Name', false], ['Card', false], ['NoaCG', true]]);
  assert.deepEqual(tab(file, 'Card').rows[0], ['Cue', 'Name 1', 'Name 2', 'Points', 'Side', 'Logo shown', 'Rows', 'Colour', 'NoaCG number']);
  assert.deepEqual(tab(file, 'Card').rows[1], ['Card one', 'One', 'Two', '7', 'Right', 'no', '7 | Virtanen\n9 | Aho', '#00ff00', 'd']);
  assert.equal(empties(file).length, EMPTY_ROWS);
  assert.equal(new Set(empties(file)).size, EMPTY_ROWS);
});

test('tab names keep to Excel’s rules', async () => {
  const names = ['History', 'A/B [1]', 'a b 1', "'quoted'", 'x'.repeat(40), 'x'.repeat(50), 'Read me'];
  const of = showOf({ graphics: names.map((name, i) => ({ id: `g${i}`, name, template: structuredClone(NAME), savedAt: '' })), cues: names.map((name, i) => cue(`c${i}`, `g${i}`, name, {})) });
  const tabs = (await made(of)).sheets.map((s) => s.name);
  assert.equal(new Set(tabs.map((t) => t.toLowerCase())).size, tabs.length);
  for (const t of tabs) assert.ok(t.length <= 31 && !/[[\]:*?/\\]/.test(t) && !/^'|'$/.test(t) && t !== 'History', t);
  assert.deepEqual(look(await made(of), { of }).list.lines, []);
});

test('only a press changes cues, only what the file changed, and in one step', async () => {
  const file = await made();
  type(file, 'a', 'Title', 'Presenter');
  type(file, 'd', 'Side', 'l', 'Card');
  type(file, 'd', 'Logo shown', 'Yes', 'Card');
  type(file, 'd', 'Rows', '7 | Virtanen\n9 | Aho\n11 | Salo', 'Card');
  type(file, 'd', 'Name 2', 'two\nlines', 'Card');
  const before = show();
  const seen = look(file);
  assert.deepEqual(show(), before);
  assert.deepEqual(ticks(seen), { a: true, d: true });
  assert.deepEqual(seen.list.lines[0].fields.map((f) => [f.label, f.from, f.to]), [['Title', 'Host', 'Presenter']]);
  assert.equal(press(file, seen), null);
  assert.deepEqual(words('a'), ['Anna', 'Anna', 'Presenter']);
  assert.deepEqual(show().cues.find((c) => c.id === 'd').values, { f0: 'One', f1: 'two lines', f2: '7', f3: 'l', f4: '1', f5: '7 | Virtanen\n9 | Aho\n11 | Salo', f6: '#00ff00', f7: 'x.png' });
  assert.deepEqual(look(file).list.lines, []);
});

test('rounds of reading again: no tick that nobody made takes back a correction or an Undo', async () => {
  const file = await made();
  const title = (text) => updateShowCue('show', 'a', { values: { f1: text } });
  type(file, 'a', 'Title', 'B');
  assert.equal(press(file, look(file)), null);
  title('Host');
  let seen = look(file);
  assert.deepEqual([ticks(seen), seen.list.differs.map((l) => l.id)], [{}, ['a']], 'corrected back, or undone: only said to differ');
  title('B');
  type(file, 'a', 'Title', 'C');
  assert.deepEqual(ticks(look(file)), { a: true }, 'typed again after the read');
  type(file, 'a', 'Title', 'Host');
  assert.deepEqual(ticks(look(file)), { a: true }, 'typed back to the first word');
  // A tick taken away.
  assert.equal(press(file, look(file), { ticks: [] }), null);
  seen = look(file);
  assert.deepEqual([ticks(seen), seen.list.differs.length], [{}, 1]);
  // It is still there for a tick by hand.
  assert.equal(press(file, seen, { ticks: ['a'] }), null);
  assert.equal(words('a')[2], 'Host');
});

test('a list that is closed, or a write that failed, moves nothing', async () => {
  const file = await made();
  type(file, 'a', 'Title', 'B');
  const seen = look(file);
  assert.deepEqual(ticks(look(file)), ticks(seen));
  updateShowCue('show', 'a', { values: { f1: 'Mine' } });
  assert.equal(press(file, seen), LOOK_AGAIN);
  assert.equal(words('a')[2], 'Mine');
  // NoaCG corrected a word, the list is closed, then the old word is changed in the file.
  updateShowCue('show', 'b', { values: { f1: 'Head baker' } });
  assert.deepEqual(look(file).list.differs.map((l) => l.id), ['b']);
  type(file, 'b', 'Title', 'Bread baker');
  const both = look(file).list.lines.find((l) => l.id === 'b');
  assert.deepEqual([both.tick, both.fields.map((f) => [f.by, f.from, f.to])], [false, [['both', 'Head baker', 'Bread baker']]]);
});

test('a cue on air is marked and never ticked, and one that goes on air under the list stops the write', async () => {
  const file = await made();
  type(file, 'a', 'Title', 'B');
  type(file, 'b', 'Title', 'B');
  const up = { cues: new Set(['a']), folders: new Set() };
  let seen = look(file, { air: up });
  assert.deepEqual([ticks(seen), seen.list.lines[0].onAir], [{ a: false, b: true }, true]);
  assert.equal(press(file, seen), null);
  assert.deepEqual([words('a')[2], words('b')[2]], ['Host', 'B']);
  assert.deepEqual(ticks(look(file)), { a: true }, 'off air again, it is ticked');
  seen = look(file);
  assert.equal(press(file, seen, { air: up }), LOOK_AGAIN);
  // Ticked by hand while on air, it is written.
  seen = look(file, { air: up });
  assert.equal(press(file, seen, { ticks: ['a'] }), null);
  assert.equal(words('a')[2], 'B');
  // What is on air is not known: no tick, and a list from before that is not written.
  type(file, 'a', 'Title', 'D');
  seen = look(file, { air: { cues: null, folders: new Set() } });
  assert.deepEqual([ticks(seen), seen.list.airUnknown], [{ a: false }, true]);
  assert.equal(press(file, look(file), { air: { cues: null, folders: new Set() } }), LOOK_AGAIN);
});

test('a field that only NoaCG changed keeps its word in a ticked cue', async () => {
  const file = await made();
  type(file, 'a', 'Title', 'Presenter');
  updateShowCue('show', 'a', { values: { f0: 'Anna B' } });
  const seen = look(file);
  assert.deepEqual(seen.list.lines[0].fields.map((f) => [f.label, f.by]), [['Name', 'here'], ['Title', 'file']]);
  assert.equal(press(file, seen, { ticks: ['a'] }), null);
  assert.deepEqual(words('a'), ['Anna', 'Anna B', 'Presenter']);
  assert.deepEqual(ticks(look(file)), {});
});

test('a mailed copy: its old words are no change, and what was read from one is not ticked again', async () => {
  const file = await made();
  const [one, two] = [structuredClone(file), structuredClone(file)];
  type(one, 'a', 'Title', 'From one');
  type(two, 'b', 'Title', 'From two');
  let seen = look(one, { chosen: true });
  assert.deepEqual(ticks(seen), { a: true });
  assert.deepEqual(ticks(look(one, { chosen: true })), { a: true }, 'closed and chosen again');
  assert.equal(press(one, seen), null);
  const { memory } = one;
  // The second copy never touched Anna.
  seen = look(two, { chosen: true, memory });
  assert.deepEqual([ticks(seen), seen.list.differs.map((l) => l.id)], [{ b: true }, ['a']]);
  // The remembered file still has the old word.
  assert.deepEqual(ticks(look(file, { memory })), {});
  // Corrected back in NoaCG, the copy does not take it again by itself.
  updateShowCue('show', 'a', { values: { f1: 'Host' } });
  seen = look(one, { chosen: true, memory });
  assert.deepEqual([ticks(seen), !!seen.list.lines[0].why], [{ a: false }, true]);
});

test('a change read one way is not ticked again the other way, once it was corrected in NoaCG', async () => {
  const title = (text) => updateShowCue('show', 'a', { values: { f1: text } });
  // Read again first, then a copy with the same word.
  let file = await made();
  type(file, 'a', 'Title', 'B');
  assert.equal(press(file, look(file)), null);
  title('Host');
  assert.deepEqual(ticks(look(file, { chosen: true })), { a: false });
  // A copy first, which is then saved over the remembered file.
  file = await made();
  type(file, 'a', 'Title', 'B');
  assert.equal(press(file, look(file, { chosen: true })), null);
  title('Host');
  assert.deepEqual([ticks(look(file)), look(file).list.differs.length], [{}, 1]);
  type(file, 'a', 'Title', 'C');
  assert.deepEqual(ticks(look(file)), { a: true }, 'typed after that');
  // A word that was in NoaCG already when the copy was read.
  title('C');
  const seen = look(file, { chosen: true });
  file.memory = remember(file.memory, seen.book, bookView(show()), true, seen.list.agreed);
  title('Host');
  assert.deepEqual(ticks(look(file, { chosen: true })), { a: false });
});

test('a chosen copy: agreement is no change that was read, and what copies brought is known until the file moves on', async () => {
  upsertShow(showOf({ cues: showOf().cues.map((c) => (c.id === 'c' ? { ...c, stagedFrom: { candidateId: 'm', fields: ['f0'], at: '' } } : c)) }));
  const title = (text) => updateShowCue('show', 'a', { values: { f1: text } });
  // NoaCG has the copy's new name already; a cue with a prepared message is ticked like any other.
  let file = await made();
  const copy = (word) => { const c = structuredClone({ sheets: file.sheets }); type(c, 'a', 'Title', word); return { ...c, memory: file.memory }; };
  const mixed = copy('B');
  type(mixed, 'a', 'Name', 'Anna B');
  type(mixed, 'c', 'Title', 'Soprano');
  updateShowCue('show', 'a', { values: { f0: 'Anna B' } });
  const seen = look(mixed, { chosen: true });
  assert.deepEqual(ticks(seen), { a: true, c: true });
  assert.deepEqual(ticks(look(mixed, { chosen: true })), { a: true, c: true }, 'closed and chosen again');
  assert.equal(press(mixed, look(mixed, { chosen: true })), null);
  // Two copies, a correction, and the first copy saved over the remembered file.
  file = await made();
  let from = copy('B2');
  assert.equal(press(from, look(from, { chosen: true })), null);
  file.memory = from.memory;
  from = copy('C2');
  assert.equal(press(from, look(from, { chosen: true }), { ticks: ['a'] }), null);
  file.memory = from.memory;
  title('Host');
  type(file, 'a', 'Title', 'B2');
  assert.deepEqual(ticks(look(file)), {});
  // Read again takes another word; then the copy's word is typed in the file: news again.
  type(file, 'a', 'Title', 'D');
  assert.equal(press(file, look(file), { ticks: ['a'] }), null);
  type(file, 'a', 'Title', 'B2');
  assert.deepEqual(ticks(look(file)), { a: true });
});

test('words that moved by one row are not ticked', async () => {
  const fresh = await made();
  const moved = (edit) => { const file = structuredClone(fresh); edit(file); const { list } = look(file); return [list.moved, list.lines.map((l) => [l.id, l.tick])]; };
  const move = (file, from, to, cols = [0, 1, 2]) => cols.forEach((c) => { rowOf(file, to)[c] = rowOf(file, from)[c]; rowOf(file, from)[c] = ''; });
  assert.deepEqual(moved((f) => move(f, 'c', 'b')), [true, [['b', false]]], 'cells deleted, the rest shifted up');
  const [empty] = empties(fresh);
  assert.deepEqual(moved((f) => move(f, 'c', empty)), [true, [[empty, false]]], 'dragged to an empty row');
  assert.deepEqual(moved((f) => { type(f, 'a', 'Title', 'Presenter'); type(f, 'b', 'Title', 'Host'); }), [false, [['a', true], ['b', true]]], 'a title handed over');
  // A guest typed at the top, the others' words moved down: nobody's words are lost by the ticks as they stand.
  const down = (cols) => (f) => { move(f, 'c', empty, cols); move(f, 'b', 'c', cols); move(f, 'a', 'b', cols); cols.forEach((c) => { rowOf(f, 'a')[c] = 'Nina'; }); };
  const all = ['a', 'b', 'c', empty].map((id) => [id, false]);
  assert.deepEqual(moved(down([0, 1, 2])), [true, all], 'a guest typed at the top');
  assert.deepEqual(moved(down([1])), [true, all], 'the same in one column');
  assert.deepEqual(moved((f) => { move(f, 'b', 'c'); move(f, 'a', 'b'); type(f, 'a', 'Name', 'Nina'); }), [true, all.slice(0, 3)], 'over the last one');
  assert.deepEqual(moved((f) => { move(f, 'c', empty); type(f, 'c', 'Cue', 'Nina'); type(f, 'c', 'Name', 'Nina'); type(f, 'c', 'Title', 'Poet'); }), [true, all.slice(2)], 'one guest moved, and a new one in the old place');
  // A fourth Guest who stays one: only the corrected name.
  updateShowCue('show', 'a', { values: { f1: 'Guest' } });
  updateShowCue('show', 'b', { values: { f1: 'Host' } });
  updateShowCue('show', 'c', { values: { f1: 'Baker' } });
  const [four] = empties(await made());
  upsertShow({ ...show(), cues: [...show().cues, cue(four, 'g1', 'Dora', { f0: 'Dora', f1: 'Guest' })] });
  const guests = await made();
  type(guests, 'b', 'Title', 'Guest');
  type(guests, 'c', 'Title', 'Host');
  type(guests, four, 'Name', 'Dora K');
  assert.deepEqual(ticks(look(guests)), { b: false, c: false, [four]: true }, 'a title that stays with its cue too');
  store.clear();
  upsertShow(showOf());
  // One column sorted alone, most of it empty.
  updateShowCue('show', 'b', { values: { f1: '' } });
  updateShowCue('show', 'c', { values: { f1: '' } });
  const file = await made();
  move(file, 'a', 'c', [2]);
  const { list } = look(file);
  assert.deepEqual([list.moved, ticks({ list }), list.lines.map((l) => l.moved)], [true, { a: false, c: false }, [true, true]]);
});

test('a teammate’s change that came during the save is seen, and names compare without their spaces', async () => {
  const file = await made();
  type(file, 'a', 'Title', 'B');
  type(file, 'b', 'Cue', 'Ben\nLind ');
  const { list } = look(file);
  assert.equal(press(file, look(file)), null);
  assert.deepEqual([look(file).list.lines, look(file).list.differs], [[], []]);
  assert.equal(words('b')[0], 'Ben Lind');
  updateShowCue('show', 'a', { values: { f1: 'Theirs' } });
  assert.deepEqual(list.lines.map((l) => lineLanded(bookView(show()), l)), [false, true]);
});

test('a browser that knows nothing of the file ticks nothing, and Tick all leaves out what is in doubt', async () => {
  const file = await made();
  for (const id of ['a', 'b', 'c']) type(file, id, 'Title', `New ${id}`);
  updateShowCue('show', 'c', { values: { f1: 'Mine' } });
  for (const chosen of [false, true]) {
    const seen = look(file, { chosen, memory: null, air: { cues: new Set(['b']), folders: new Set() } });
    assert.equal(seen.list.first, true);
    assert.deepEqual(seen.list.lines.map((l) => [l.id, l.tick, l.held]), [['a', false, false], ['b', false, true], ['c', false, true]]);
  }
  // After a first press it knows the cues that were pressed.
  assert.equal(press(file, look(file, { memory: null }), { ticks: ['a'] }), null);
  type(file, 'a', 'Title', 'Newer');
  assert.deepEqual(ticks(look(file)), { a: true, b: false, c: false });
  // Rows that were filled at that first look stay unticked, and one filled later is new.
  const [early, late] = empties(file);
  type(file, early, 'Name', 'Dora');
  const again = look(file, { memory: null });
  file.memory = remember(null, again.book, bookView(show()), false, again.list.agreed);
  type(file, late, 'Name', 'Emil');
  const now = ticks(look(file));
  assert.deepEqual([now[early], now[late]], [false, true]);
  // A copy chosen here never gets a tick by itself, read before or not.
  assert.ok(!Object.values(ticks(look(file, { chosen: true }))).some(Boolean));
});

test('words sorted or moved without their numbers are not ticked, and whole rows sorted are no change', async () => {
  const fresh = await made();
  const rows = (file) => tab(file).rows;
  let file = structuredClone(fresh);
  rows(file).splice(1, 3, ...[rows(file)[3], rows(file)[1], rows(file)[2]]);
  assert.deepEqual(look(file).list.lines, []);
  const shifted = async (cols, ids) => {
    file = structuredClone(fresh);
    const old = ids.map((id) => [...rowOf(file, id)]);
    ids.forEach((id, i) => cols.forEach((col) => { rowOf(file, id)[col] = old[(i + 1) % ids.length][col]; }));
    const { list } = look(file);
    assert.deepEqual([list.moved, list.lines.some((l) => l.tick), list.lines.length > 1], [true, false, true]);
    return list;
  };
  await shifted([0, 1, 2], ['a', 'b', 'c']);
  await shifted([2], ['a', 'b', 'c']);
  await shifted([0, 1, 2], ['a', 'b', 'c', empties(fresh)[0]]);
  // Two numbers changed places.
  file = structuredClone(fresh);
  const [a, b] = [rowOf(file, 'a'), rowOf(file, 'b')];
  [a[3], b[3]] = [b[3], a[3]];
  assert.deepEqual([look(file).list.moved, Object.values(ticks(look(file)))], [true, [false, false]]);
  // The same title typed for two more people is not a move.
  file = structuredClone(fresh);
  type(file, 'b', 'Title', 'Host');
  type(file, 'c', 'Title', 'Host');
  assert.deepEqual([look(file).list.moved, ticks(look(file))], [false, { b: true, c: true }]);
  // Rows copied one place down, the first one left standing.
  file = structuredClone(fresh);
  type(file, 'b', 'Title', 'Host');
  type(file, 'c', 'Title', 'Baker');
  assert.deepEqual([look(file).list.moved, ticks(look(file))], [true, { b: false, c: false }]);
});

test('what cannot be told apart is left out and named, and the rest is read', async () => {
  const fresh = await made();
  const after = (edit) => { const file = structuredClone(fresh); type(file, 'c', 'Title', 'Read'); edit(file, tab(file).rows); const { list } = look(file); return [list.lines.map((l) => l.id), list.problems.join(' | '), list.missing]; };
  const cases = [
    ['columns moved', (f, rows) => rows.forEach((r) => r.unshift(r.splice(2, 1)[0])), ['c'], '', 0],
    ['a row deleted', (f, rows) => rows.splice(1, 1), ['c'], '', 1],
    ['a row emptied', (f, rows) => { rows[1].fill('', 0, 3); }, ['c'], '', 1],
    ['a row copied to the end', (f, rows) => rows.push([...rows[1]]), ['c'], 'same NoaCG number', 1],
    ['a number deleted', (f, rows) => { rows[1][3] = ''; }, ['c'], 'no NoaCG number', 1],
    ['a number typed over', (f, rows) => { rows[1][3] = '12'; }, ['c'], 'not this file’s', 1],
    ['another graphic’s number', (f, rows) => { rows[1][3] = 'd'; }, ['c'], 'another graphic', 1],
    ['a heading changed', (f, rows) => { rows[0][1] = 'Guest'; }, ['c'], '“Name” is not there', 0],
    ['a heading twice', (f, rows) => { rows[0][0] = 'Name'; }, ['c'], '“Name” is there twice', 0],
    ['the numbers’ heading changed', (f, rows) => { rows[0][3] = 'Number'; }, ['c'], '', 0],
    ['rows above the headings', (f, rows) => rows.unshift(['Our guests', '', '', ''], ['', '', '', '']), ['c'], '', 0],
    ['the tab renamed', (f) => { tab(f).name = 'Vieraat'; }, ['c'], '', 0],
    ['the tab deleted', (f) => { f.sheets.splice(f.sheets.indexOf(tab(f)), 1); }, [], 'Name: its tab is not in the file', 0],
    ['the tab copied', (f) => f.sheets.push({ ...structuredClone(tab(f)), name: 'Name (2)' }), [], 'there twice (Name, Name (2)). Delete the copy', 0],
  ];
  for (const [what, edit, lines, problem, missing] of cases) {
    const [ids, problems, gone] = after(edit);
    assert.deepEqual(ids, lines, what);
    assert.ok(problem ? problems.includes(problem) : problems === '', `${what}: ${problems}`);
    if (what !== 'the tab copied') assert.equal(gone, missing, what);
  }
});

test('a file that is not this production’s is not read', async () => {
  const file = await made();
  const view = bookView(show());
  const { book } = look(file);
  assert.equal(bookOf(book, view, new Set(['show'])), 'this');
  assert.equal(bookOf(book, { ...view, id: 'copy' }, new Set(['show', 'copy'])), 'other', 'a copy, the first still here');
  assert.equal(bookOf(book, { ...view, id: 'moved' }, new Set(['moved'])), 'maybe', 'brought into an account');
  assert.equal(bookOf(book, { id: 'x', cues: new Map() }, new Set(['x'])), 'other');
  const without = { sheets: file.sheets.filter((s) => !s.hidden) };
  assert.match(readBook(without.sheets).error, /hidden tab is missing/);
  assert.match(readBook([{ name: 'Guests', hidden: false, rows: [['Name'], ['Anna']], noValue: [] }]).error, /Import cues/);
  const kit = await parseWorkbook(readFileSync(new URL('../public/packs/home-ice/home-ice-sheet-example.xlsx', import.meta.url)));
  assert.match(readBook(kit.sheets).error, /feeds the graphics by itself/);
  assert.equal((await parseWorkbook(new Uint8Array([1, 2, 3]))).ok, false);
});

test('a new cue’s name with a line break is stored as one line, and its row is seen to have landed', async () => {
  const file = await made();
  const [row] = empties(file);
  type(file, row, 'Cue', 'Dora\nHolm');
  assert.equal(press(file, look(file)), null);
  assert.equal(words(row)[0], 'Dora Holm');
  const { lines, differs } = look(file).list;
  assert.deepEqual([lines, differs], [[], []]);
});

test('a list made again: a cue on air keeps the tick a person gave it only while its line is the same', async () => {
  const file = await made();
  type(file, 'a', 'Title', 'B');
  type(file, 'b', 'Title', 'Cook');
  const air = { cues: new Set(['a']), folders: new Set() };
  const { list } = look(file, { air });
  const was = { list, ticked: new Set(['a', 'b']) };
  assert.deepEqual([...keptTicks(was, look(file, { air }).list)], ['a', 'b']);
  assert.deepEqual([...keptTicks(was, look(file, { air: { cues: new Set(['a', 'b']), folders: new Set() } }).list)], ['a'], 'gone on air since');
  updateShowCue('show', 'a', { values: { f1: 'Mine' } });
  assert.deepEqual([...keptTicks(was, look(file, { air }).list)], ['b'], 'changed in NoaCG since');
  // On air before, and now its words have moved too, or it seems so.
  assert.deepEqual([...keptTicks({ list, ticked: new Set(['a']) }, { ...list, lines: list.lines.map((l) => ({ ...l, moved: true })) })], []);
  type(file, 'b', 'Title', 'B');
  // In doubt before for another reason.
  const both = look(file).list;
  const kept = (now) => [...keptTicks({ list: both, ticked: new Set(['a']) }, look(file, { air: now }).list)];
  assert.deepEqual([kept(AIR), kept(air), kept({ cues: null, folders: new Set() })], [['a'], [], []]);
});

test('a filled empty row is one new cue, once, made like the last one', async () => {
  upsertShow(showOf({ cues: showOf().cues.map((c) => (c.id === 'c' ? { ...c, auto: { after: 5, then: 'out' }, accentColor: '#112233', stagedFrom: { candidateId: 'm', fields: ['f0'], at: '' } } : c)) }));
  const file = await made();
  const [first, second] = empties(file);
  type(file, first, 'Name', 'Dora');
  type(file, second, 'Cue', 'Guest five');
  type(file, second, 'Title', 'Poet');
  const seen = look(file);
  assert.deepEqual(ticks(seen), { [first]: true, [second]: true });
  assert.equal(press(file, seen), null);
  assert.deepEqual(show().cues.map((c) => c.id), ['a', 'b', 'c', first, second, 'd']);
  assert.deepEqual([words(first), words(second)], [['Dora', 'Dora', ''], ['Guest five', '', 'Poet']]);
  const dora = show().cues.find((c) => c.id === first);
  assert.deepEqual([dora.auto, dora.stagedFrom, dora.accentColor], [undefined, undefined, '#112233']);
  assert.deepEqual(look(file).list.lines, []);
  type(file, first, 'Name', 'Dora K');
  assert.deepEqual(ticks(look(file)), { [first]: true }, 'corrected in the file after the read');
  // Removed in NoaCG: offered, not ticked.
  removeShowCue('show', first);
  assert.deepEqual(look(file).list.lines.map((l) => [l.kind, l.tick, /not in the rundown/.test(l.why)]), [['new', false, true]]);
  // Declined: not offered again, until it is typed in again.
  type(file, empties(file)[0], 'Name', 'Eve');
  const eve = tab(file).rows.find((r) => r[1] === 'Eve')[3];
  assert.equal(press(file, look(file), { ticks: [] }), null);
  assert.deepEqual([ticks(look(file))[eve], look(file).list.differs.some((l) => l.id === eve)], [undefined, true]);
  type(file, eve, 'Name', 'Eva');
  assert.equal(ticks(look(file))[eve], true);
});

test('two copies that fill the same empty row: the first stays, the second is named', async () => {
  const file = await made();
  const [row] = empties(file);
  const [one, two] = [structuredClone(file), structuredClone(file)];
  type(one, row, 'Name', 'Dora');
  type(two, row, 'Name', 'Emil');
  assert.equal(press(one, look(one, { chosen: true })), null);
  const { list } = look(two, { chosen: true, memory: one.memory });
  assert.deepEqual([list.lines[0].tick, list.lines[0].why], [false, 'NoaCG has Dora for this row. If this is somebody else, use another empty row.']);
});

test('where a new cue goes: after an All together folder, and never ticked where it would go on air by itself', async () => {
  const last = (more, folders = []) => upsertShow(showOf({ folders, cues: showOf().cues.map((c) => (c.id === 'c' ? { ...c, ...more } : c)) }));
  const added = async (air = AIR) => { const file = await made(); const [row] = empties(file); type(file, row, 'Name', 'Dora'); return { file, row, seen: look(file, { air }) }; };
  for (const then of ['next', 'out-next']) {
    last({ auto: { after: 5, then } });
    assert.deepEqual((await added()).seen.list.lines.map((l) => [l.tick, l.why]), [[false, 'Goes on air by itself after Cleo.']]);
  }
  last({ folderId: 'k' }, [{ id: 'k', name: 'K', mode: 'manual' }]);
  let { file, row, seen } = await added({ cues: new Set(), folders: new Set(['k']) });
  assert.deepEqual(seen.list.lines.map((l) => [l.tick, l.running]), [[false, true]]);
  seen = look(file);
  assert.equal(press(file, seen, { air: { cues: new Set(), folders: new Set(['k']) } }), LOOK_AGAIN, 'the folder started since');
  assert.equal(press(file, seen), null);
  assert.equal(show().cues.find((c) => c.id === row).folderId, 'k');
  last({ folderId: 'k' }, [{ id: 'k', name: 'K', mode: 'together' }]);
  ({ file, row, seen } = await added());
  assert.equal(press(file, seen), null);
  assert.deepEqual([show().cues.map((c) => c.id).indexOf(row), show().cues.find((c) => c.id === row).folderId], [3, undefined]);
});

test('a cue added after the last one while the list is open: the new cue would copy another, so look again', async () => {
  const file = await made();
  type(file, empties(file)[0], 'Name', 'Dora');
  const seen = look(file);
  upsertShow({ ...show(), cues: [...show().cues, { ...show().cues[2], id: 'dan', label: 'Dan' }] });
  assert.equal(press(file, seen), LOOK_AGAIN);
  assert.equal(show().cues.some((c) => c.label === 'Dora'), false);
  assert.equal(press(file, look(file)), null);
});

test('what changed in NoaCG since the file was made', async () => {
  const file = await made();
  for (const id of ['a', 'b', 'c']) type(file, id, 'Title', 'New');
  const edited = (over) => { const s = show(); upsertShow({ ...s, ...over(s) }); };
  edited((s) => ({ cues: s.cues.filter((c) => c.id !== 'b').map((c) => (c.id === 'a' ? { ...c, label: 'Anna the host' } : c)) }));
  let { list } = look(file);
  assert.deepEqual([list.lines.map((l) => [l.id, l.name]), list.problems.length], [[['a', 'Anna the host'], ['c', 'Cleo']], 1]);
  assert.match(list.problems[0], /^Ben is no longer in the rundown/);
  edited((s) => ({ graphics: s.graphics.map((g) => (g.id === 'g1' ? { ...g, name: 'Lower third' } : g)) }));
  assert.equal(look(file).list.lines.length, 2, 'the graphic renamed');
  edited(() => ({ bindings: { 'Lower third': { f1: 'values.x' } } }));
  ({ list } = look(file));
  assert.deepEqual(list.lines, []);
  assert.match(list.problems.join(), /Title is not typed in a cue any more/);
  edited((s) => ({ bindings: undefined, graphics: s.graphics.map((g) => (g.id === 'g1' ? { ...g, id: 'g9' } : g)), cues: s.cues.map((c) => (c.sourceId === 'g1' ? { ...c, sourceId: 'g9', id: `new ${c.id}` } : c)) }));
  ({ list } = look(file));
  assert.deepEqual(list.lines, []);
  assert.match(list.problems.join(), /Name is no longer in the rundown/);
});

test('a cell with no value, or one its field cannot hold, keeps the cue’s and is named; an emptied text is empty', async () => {
  const file = await made();
  const set = (heading, text) => type(file, 'd', heading, text, 'Card');
  set('Points', '2026-02-01');
  set('Side', 'Middle');
  set('Logo shown', 'maybe');
  set('Name 1', '');
  set('Colour', '');
  set('Name 2', 'kept');
  const row = tab(file, 'Card').rows.indexOf(rowOf(file, 'd', 'Card'));
  tab(file, 'Card').noValue.push({ row, col: 6, why: '#REF!' });
  tab(file, 'Card').rows[row][6] = '';
  const seen = look(file);
  assert.deepEqual(seen.list.lines[0].fields.map((f) => [f.label, f.to]), [['Name', ''], ['Name', 'kept']]);
  for (const cell of ['Card G2 has no value (#REF!)', 'Card D2 cannot be', 'Card E2 cannot be', 'Card F2 cannot be']) assert.ok(seen.list.problems.some((p) => p.startsWith(cell)), cell);
  assert.equal(press(file, seen), null);
  assert.ok(look(file).list.problems.some((p) => p.startsWith('Card D2 cannot be')), 'and named every time');
  const { values } = show().cues.find((c) => c.id === 'd');
  assert.deepEqual([values.f0, values.f1, values.f2, values.f3, values.f4, values.f5, values.f6], ['', 'kept', '7', 'r', '0', '7 | Virtanen\n9 | Aho', '#00ff00']);
  // In a new row such a text is empty, never the copied cue's.
  const [empty] = empties(file);
  type(file, empty, 'Name', 'Dora');
  tab(file).noValue.push({ row: tab(file).rows.indexOf(rowOf(file, empty)), col: 2, why: 'no saved result' });
  assert.equal(press(file, look(file)), null);
  assert.deepEqual(words(empty), ['Dora', 'Dora', '']);
});

test('what is left out of the file', () => {
  const js = '';
  const graphics = [
    ...showOf().graphics,
    { id: 'q', name: 'Quiz', savedAt: '', template: template('Quiz', [field('f0', 'Question'), field('f1', 'Answer A'), field('f2', 'Answer B'), field('f3', 'Correct answer', 'dropdown', { items: [{ text: 'A', value: 'A' }, { text: 'B', value: 'B' }] })], { js }) },
    { id: 'j', name: 'Join', savedAt: '', template: template('Join', [field('f0', 'Join link')]) },
    { id: 'o', name: 'Package', savedAt: '', template: template('Package', [field('f0', 'Name')], { foreign: { kind: 'ograf' } }) },
    { id: 'l', name: 'Long', savedAt: '', template: structuredClone(NAME) },
    { id: 'p', name: 'Only a picture', savedAt: '', template: template('Only a picture', [field('f0', 'Picture', 'filelist')]) },
    { id: 'm', name: 'Many', savedAt: '', template: structuredClone(NAME) },
  ];
  const of = showOf({
    graphics,
    resultCues: { question: 'b' },
    cues: [
      ...showOf().cues.map((c) => (c.id === 'a' ? { ...c, stagedFrom: { candidateId: 'm', fields: ['f0'], at: '' } } : c)),
      ...['q', 'j', 'o', 'p'].map((id) => cue(`${id}1`, id, id, {})), cue('l1', 'l', 'l', { f0: 'x'.repeat(32_768) }),
      ...Array.from({ length: 201 }, (_, i) => cue(`m${i}`, 'm', `m${i}`, {})),
    ],
  });
  const view = bookView(of, true);
  assert.deepEqual(view.graphics.map((g) => [g.name, g.cues.map((c) => c.id)]), [['Name', ['a', 'c']], ['Card', ['d']]]);
  assert.deepEqual(view.left.map((l) => l.name).sort(), ['Ben', 'Join', 'Long', 'Many', 'Only a picture', 'Package', 'Quiz']);
  assert.deepEqual([...view.graphics[0].cues[0].off], ['f0']);
});

test('a field that a prepared message filled is not read for that cue', async () => {
  upsertShow(showOf({ cues: showOf().cues.map((c) => (c.id === 'a' ? { ...c, stagedFrom: { candidateId: 'm', fields: ['f0'], at: '' } } : c)) }));
  const file = await made();
  type(file, 'a', 'Name', 'Somebody else');
  assert.deepEqual(look(file).list.lines, []);
});

const office = ['/usr/bin/soffice', '/usr/bin/libreoffice'].find((p) => existsSync(p));
test('the same after another program has saved it', { skip: !office && 'LibreOffice is not here' }, async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cue-book-'));
  try {
    upsertShow(showOf({ cues: [...showOf().cues, cue('e', 'g1', ' ', { f0: 'a\r\nb\u0007', f1: '   ' }), cue('f', 'g1', '_x0041_', { f0: '=1+1 & <b>', f1: ' both ends ' })] }));
    const book = makeBook(bookView(show()), newId);
    writeFileSync(path.join(folder, 'cues.xlsx'), await bookFile(book.sheets));
    execFileSync(office, ['--headless', `-env:UserInstallation=file://${folder}/profile`, '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', path.join(folder, 'out'), path.join(folder, 'cues.xlsx')], { windowsHide: true, stdio: 'ignore', timeout: 100_000 });
    const read = await parseWorkbook(readFileSync(path.join(folder, 'out', 'cues.xlsx')));
    const { list } = look({ memory: newMemory(book), sheets: read.sheets });
    assert.deepEqual([list.lines, list.differs, list.problems], [[], [], []]);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('a text as a cell gives it back', () => {
  assert.deepEqual([' ', 'a\r\nb', 'x\u0001', 'half \ud83d', 'whole 😀', ' a '].map(asCell), ['', 'a\nb', 'x', 'half ', 'whole 😀', ' a ']);
});

test('a heading longer than its column shows whole', async () => {
  const of = showOf();
  of.graphics[1].template.fields[5].title = 'Table: Team | Played | Won | Drawn | Lost | Goals for | Goals against | Points | playing now';
  const zip = await JSZip.loadAsync(await bookFile(makeBook(bookView(of, true), newId).sheets));
  const firstRow = async (part) => /<row r="1"[^>]*>/.exec(await zip.file(`xl/worksheets/${part}.xml`).async('string'))[0];
  // The Name tab's headings are short; the Card tab's list has the long one.
  assert.deepEqual([await firstRow('sheet2'), await firstRow('sheet3')], ['<row r="1">', '<row r="1" ht="30" customHeight="1">']);
});
