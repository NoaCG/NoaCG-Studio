// covers: src/control/liveBook.ts, src/control/bookFile.ts, src/control/makeSheet.ts
// The live file for any production (docs/work-specs/type-on-graphic/spec.md, part 3; issue #4636): what goes
// in, that connecting it changes nothing, and what a graphic is given when somebody types in it. The presses
// are e2e/make-sheet.spec.ts.
import './lib/tsResolve.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BROKEN, typeAndSave } from './lib/sheetProgram.mjs';

const { liveBook, liveFileFor, liveView, planLive, tooMuch } = await import('../src/control/liveBook.ts');
const { kitSheetFor, samePlan } = await import('../src/control/makeSheet.ts');
const { parseWorkbook, parseXlsx } = await import('../src/control/fileSource.ts');
const { bookView, makeBook, readBook } = await import('../src/control/cueBook.ts');
const { bookFile } = await import('../src/control/bookFile.ts');
const { initialStatus, nextReadState } = await import('../src/control/sheetSource.ts');
const { LIVE_DATA_OPEN } = await import('../src/model/liveDataMark.ts');
const { parsePack } = await import('../src/packs/graphicsPack.ts');

const field = (id, ftype, title, value = '', more = {}) => ({ field: id, ftype, title, value, ...more });
const graphic = (name, fields, js = '') => ({ id: `id ${name}`, name, type: 'custom', template: { name, js, fields } });
const showOf = (graphics, cues = [], more = {}) => ({ id: 'show', name: 'Evening', graphics, cues: cues.map(([name, values, label = name], i) => ({ id: `c${i}`, sourceId: `id ${name}`, label, values })), ...more });
const one = (...fields) => showOf([graphic('Card', fields)]);
const list = (value, title = 'Rows', more) => one(field('f0', 'textarea', title, value, more));

const all = () => true;
const made = (show, chosen = all) => liveBook(liveView(show), show.name, chosen);
const plan = (show, book, read = book.read) => planLive(liveView(show), read, 's1', book);
const why = (p, name) => p.left.find((l) => l.graphic === name)?.why;
/** What each field would show once this is typed in the file: by the row's name, or by the field's id where there is one graphic. */
async function shows(show, typed = {}, book) {
  book ??= await made(show);
  const read = await parseXlsx(await typeAndSave(book.bytes, typed), 'NoaCG');
  assert.ok(read.ok);
  const cells = new Map(read.rows.slice(1).map((r, i) => [r[0], read.noValue?.some((c) => c.row === i + 1 && c.col === 1) ? null : r[1]]));
  return Object.fromEntries(book.rows.map((r) => [book.rows.every((o) => o.graphic === r.graphic) ? r.field : `${r.graphic} ${r.field}`, cells.get(r.name)]));
}
/** The names a workbook's tabs have. */
const tabs = async (book) => (await parseWorkbook(book.bytes)).sheets.map((s) => s.name);

test('connecting a new file changes nothing, and its formulas come to what NoaCG wrote', async () => {
  for (const id of ['home-ice', 'home-ground', 'squad-cup', 'duel-cup', 'toon-cup', 'baseline-basketball', 'fight-night']) {
    const { pack } = parsePack(readFileSync(new URL(`../public/packs/${id}.noacgpack.json`, import.meta.url), 'utf8'));
    const show = showOf(pack.graphics.map((g) => ({ id: `id ${g.template.name}`, name: g.template.name, type: g.template.type, template: g.template })), pack.rundown.map((c) => [c.graphic, c.values, c.label]));
    const book = await made(show);
    const p = plan(show, book);
    assert.deepEqual(p.changes, [], id);
    assert.equal(p.fills.length, liveView(show).can.length, id);
    assert.ok(!tooMuch(book, book.read, 's1', false), id);
    const saved = await parseXlsx(await typeAndSave(book.bytes), 'NoaCG');
    assert.deepEqual(saved.rows, book.read.rows, id);
    assert.equal(saved.noValue, undefined, id);
  }
});

test('values that a spreadsheet likes to change stay as they are', async () => {
  const odd = ['', '=1+1', '+358', '@x', '2-1', '007', 'TRUE', '1e5', '_x0041_', ' lead and trail ', 'two\nlines', '#N/A', '😀 ß ı', '"quoted" & <b>', "it's", '10.5'];
  const show = one(...odd.map((v, i) => field(`f${i}`, 'textfield', `Text ${i}`, v)), field('f90', 'number', 'Number', '10.5'), field('f91', 'color', 'Colour', '#12ab34'));
  const got = await shows(show);
  odd.forEach((v, i) => assert.equal(got[`f${i}`], v));
  assert.deepEqual([got.f90, got.f91], ['10.5', '#12ab34']);
  // What cannot be written in a cell keeps its graphic out, and the others go on.
  for (const value of [' ', 'a\u0007b', 'x'.repeat(32_768), 'half \ud83d']) {
    const both = showOf([graphic('Bad', [field('f0', 'textfield', 'A', value)]), graphic('Good', [field('f0', 'textfield', 'A', 'x')])]);
    const p = plan(both, await made(both));
    assert.deepEqual(p.fills, ['Good'], JSON.stringify(value.slice(0, 9)));
    assert.ok(why(p, 'Bad'));
  }
});

test('a value is typed, emptied or broken', async () => {
  const show = one(field('f0', 'textfield', 'Name', 'Anna'), field('f1', 'number', 'Score', '3'), field('f2', 'textfield', 'Town', 'Turku'));
  assert.deepEqual(await shows(show, { 'Card!B4': 'Ben', 'Card!B5': null, 'Card!B6': BROKEN }), { f0: 'Ben', f1: '', f2: null });
  await assert.rejects(typeAndSave((await made(show)).bytes, { 'Card!A4': 'x' }), /locked/);
  await assert.rejects(typeAndSave((await made(show)).bytes, { 'NoaCG!B2': 'x' }), /locked/);
});

test('a switch and a menu take a word and give a value, and anything else is an error', async () => {
  const items = [{ text: 'Best *', value: 'b1' }, { text: 'Best ?', value: 'b2' }, { text: 'Same', value: 's1' }, { text: 'SAME', value: 's2' }];
  const show = one(field('f0', 'checkbox', 'On', '1'), field('f1', 'dropdown', 'Pick', 'b2', { items }), field('f2', 'dropdown', 'None or', 'x', { items: [{ text: 'None', value: '' }, { text: 'Ex', value: 'x' }] }));
  assert.deepEqual(await shows(show), { f0: '1', f1: 'b2', f2: 'x' });
  assert.deepEqual(await shows(show, { 'Card!B4': 'no', 'Card!B5': 'Best *', 'Card!B6': 'None' }), { f0: '0', f1: 'b1', f2: '' });
  assert.deepEqual(await shows(show, { 'Card!B4': 'YES', 'Card!B5': 's2', 'Card!B6': null }), { f0: '1', f1: 's2', f2: '' });
  // Two labels that a spreadsheet takes for one are shown by their values.
  assert.deepEqual(await shows(show, { 'Card!B4': 'maybe', 'Card!B5': 'Same', 'Card!B6': 'E*' }), { f0: null, f1: null, f2: null });
  assert.deepEqual(await shows(show, { 'Card!B4': null, 'Card!B5': null }), { f0: null, f1: null, f2: 'x' });
  // Two forms of one letter are one to some programs; a "-" in a label is only a "-".
  const alike = one(field('f0', 'dropdown', 'Pick', 'v2', { items: [{ text: 'ς', value: 'v1' }, { text: 'σ', value: 'v2' }, { text: 'Lower-third', value: 'v3' }] }));
  assert.equal((await shows(alike, { 'Card!B4': 'σ' })).f0, null);
  assert.equal((await shows(alike, { 'Card!B4': 'Lower-third' })).f0, 'v3');
  // One that is empty now stays empty.
  assert.equal((await shows(one(field('f0', 'checkbox', 'On', '')))).f0, '');
  const unknown = one(field('f0', 'dropdown', 'Pick', 'gone', { items }));
  assert.ok(why(plan(unknown, await made(unknown)), 'Card'));
});

test('a list is a grid: rows added, removed, left open, and the "|" a person types', async () => {
  // Title in row 3, headings in row 4, the first line in row 5.
  const whole = list('North|3|1\nSouth|2|2');
  assert.equal((await shows(whole)).f0, 'North|3|1\nSouth|2|2');
  assert.equal((await shows(whole, { 'Card!A7': 'East', 'Card!B7': '1', 'Card!C7': '4' })).f0, 'North|3|1\nSouth|2|2\nEast|1|4');
  assert.equal((await shows(whole, { 'Card!A8': 'East', 'Card!B8': '-', 'Card!C8': '4' })).f0, 'North|3|1\nSouth|2|2\n\nEast|-|4');
  assert.equal((await shows(whole, { 'Card!A5': 'A|B\nC' })).f0, 'A/B C|3|1\nSouth|2|2');
  assert.equal((await shows(whole, { 'Card!A5': null, 'Card!B5': null, 'Card!C5': null })).f0, '\nSouth|2|2');
  // A row in the making keeps the whole list, corrections in other rows too.
  assert.equal((await shows(whole, { 'Card!A7': 'East', 'Card!A5': 'Nord' })).f0, null);
  const told = await parseWorkbook(await typeAndSave((await made(whole)).bytes, { 'Card!A7': 'East' }));
  const row = (n) => told.sheets.find((s) => s.name === 'Card').rows[n - 1][4];
  assert.deepEqual([row(5), row(7)], ['', 'Fill Column 2, or type -']);

  // Where some part may stay empty, a line needs what it starts with, and what the design's own lines all have.
  const note = async (show, typed, n) => (await parseWorkbook(await typeAndSave((await made(show)).bytes, typed))).sheets.find((t) => t.name === 'Card').rows[n - 1][4];
  const table = list('North|3|\nSouth|2|x', 'Table: Team | Played | Playing now');
  assert.equal((await shows(table, { 'Card!A7': 'East', 'Card!B7': '1' })).f0, 'North|3|\nSouth|2|x\nEast|1|');
  const moved = { 'Card!A5': null, 'Card!A8': 'North' };
  assert.equal((await shows(table, moved)).f0, null);
  assert.equal(await note(table, moved, 5), 'Fill Team, or type -');
  assert.equal((await shows(list('North|3\nSouth|2|x'), moved)).f0, null);
  // The first goal had an assist; the design shows one without.
  const goals = showOf([graphic('Card', [field('f0', 'textarea', 'Rows', '16:20|Aho||\n18:02|Virtanen|Koivu|')])], [['Card', { f0: '04:12|Virtanen|Koivu|' }]]);
  assert.equal((await shows(goals, { 'Card!A6': '05:00', 'Card!B6': 'Aho' })).f0, '04:12|Virtanen|Koivu|\n05:00|Aho||');
  // A bracket whose final names one player only, and credits with a second name under a role.
  const { neededParts } = await import('../src/control/liveBook.ts');
  const lines = (text) => text.split('\n').map((l) => l.split('|'));
  assert.deepEqual(neededParts(4, lines('SF|1|Kessa|Aho\nF|Final|Kessa|'), []), [0]);
  assert.deepEqual(neededParts(3, lines('16:00|A|2'), lines('16:00|A|2\n18:00|B|')), [0]);
  assert.deepEqual(neededParts(3, lines('16:00|A|2'), lines('x|y')), [0, 1, 2]);
  assert.deepEqual(neededParts(2, lines('# Crew\nCamera|Anna'), []), []);
  assert.deepEqual(neededParts(2, lines('Camera|Anna\n|Ben'), []), []);
  // An error is said in its own row only, and one that is not finished in its own.
  const wrong = { 'Card!C5': BROKEN };
  assert.deepEqual([await note(table, wrong, 5), await note(table, wrong, 6)], ['This row has an error', '']);

  // Lines with as many "|", some parts open: a new one gets them all. Others end at their last filled part.
  assert.equal((await shows(list('a | b |\nc |  | d'), { 'Card!A7': 'e' })).f0, 'a|b|\nc||d\ne||');
  assert.equal((await shows(list('# Crew\nCamera | Anna | Ben'), { 'Card!A7': 'Sound', 'Card!B7': 'Cleo' })).f0, '# Crew\nCamera | Anna | Ben\nSound | Cleo');
  assert.equal((await shows(list('one\n\nthree'), { 'Card!A8': 'four' })).f0, 'one\n\nthree\nfour');
  assert.equal((await shows(list('|7\nx|8'))).f0, '|7\nx|8');
  assert.equal((await shows(list(' indented\nplain  \n\n'))).f0, ' indented\nplain');
  // Emptied, it is empty.
  assert.equal((await shows(list('one\ntwo'), { 'Card!A5': null, 'Card!A6': null })).f0, '');
});

test('how long and how wide a list may be, and an empty one', async () => {
  const lines = (n) => Array.from({ length: n }, (_, i) => `Player ${i}|${i}`).join('\n');
  assert.equal((await shows(list(lines(200)))).f0, lines(200));
  const long = list(lines(201));
  assert.match(why(plan(long, await made(long)), 'Card'), /more than 200 rows/);
  // An empty one takes the columns of the graphic's own.
  const cue = (own) => showOf([graphic('Card', [field('f0', 'textarea', 'Rows', own)])], [['Card', { f0: '' }]]);
  assert.equal((await shows(cue('a|b'))).f0, '');
  assert.equal((await shows(cue('a|b'), { 'Card!A5': 'x', 'Card!B5': 'y' })).f0, 'x|y');
  assert.match(why(plan(cue(''), await made(cue(''))), 'Card'), /is empty/);
});

test('names of tabs and rows are one each, and two graphics alike keep their own', async () => {
  const names = ['NoaCG', 'Goal', 'GOAL', 'Start here', 'history', 'A/B', "'x'", '123', '😀', 'Choices', 'A.B', 'A B', 'x'.repeat(40), `${'x'.repeat(31)}y`, 'say "hi"'];
  const show = showOf(names.map((n) => graphic(n, [field('f0', 'textfield', 'Team', n), field('f1', 'textfield', 'Team', 'two'), field('f2', 'textfield', '7', 'seven')])));
  const book = await made(show);
  assert.deepEqual(plan(show, book).fills, names);
  const got = await tabs(book);
  assert.equal(new Set(got.map((t) => t.toLowerCase())).size, got.length);
  for (const t of got) assert.ok(t.length <= 31 && !/[[\]:*?/\\]|^'|'$/.test(t), t);
  assert.deepEqual([got[0], ...got.slice(-1)], ['Start here', 'NoaCG']);
  const values = await shows(show, {}, book);
  for (const n of names) assert.equal(values[`${n} f0`], n);

  const teams = showOf(['Home', 'Away'].map((n) => graphic(n, [field('f0', 'textfield', 'Coach', `${n} coach`), field('f1', 'textarea', 'Players', '1|A\n2|B')])));
  const after = await shows(teams, { 'Away!B4': 'Someone', 'Away!B9': 'Z' });
  assert.deepEqual(after, { 'Home f0': 'Home coach', 'Home f1': '1|A\n2|B', 'Away f0': 'Someone', 'Away f1': '1|Z\n2|B' });
});

test('a table that the titles make has a cell for each field', async () => {
  const rows = ['Red', 'Blue', 'Green'].flatMap((n, i) => [field(`n${i}`, 'textfield', `${n}: name`, n), field(`s${i}`, 'number', `${n}: score`, String(i)), field(`w${i}`, 'checkbox', `${n}: won`, '0')]);
  const show = one(field('t', 'textfield', 'Title', 'Finals'), ...rows);
  const got = await shows(show, { 'Card!C9': '12', 'Card!D9': 'yes' });
  assert.deepEqual([got.t, got.n1, got.s1, got.w1, got.s2, got.w2], ['Finals', 'Blue', '12', '1', '2', '0']);
});

test('which graphics are offered, and why the others are not', async () => {
  const words = [field('f0', 'textfield', 'Name', 'A'), field('f1', 'textfield', 'Title', 'B')];
  const show = showOf([
    graphic('Strap', words), graphic('Card', words), graphic('Alone', words), graphic('Fed', words), graphic('Photo', [field('f0', 'filelist', 'Photo', '')]),
    { ...graphic('Foreign', words), template: { ...graphic('Foreign', words).template, foreign: {} } },
    graphic('Reads', words, LIVE_DATA_OPEN),
  ], [['Strap', { f0: 'Anna' }], ['Strap', { f0: 'Ben' }], ['Card', { f0: 'A' }], ['Card', {}]], { bindings: { Fed: { f0: 'feed.s7.title' } } });
  const view = liveView(show);
  assert.deepEqual(view.can.map((g) => g.name), ['Card', 'Alone']);
  assert.deepEqual(view.left.map((l) => l.graphic), ['Strap', 'Fed', 'Photo', 'Foreign', 'Reads']);
  assert.equal(liveFileFor(show), true);
  assert.equal(liveFileFor({ ...show, graphics: show.graphics.slice(0, 2) }), false);
  for (const kind of ['file', 'sheet']) assert.equal(liveFileFor({ ...show, sources: [{ id: 's', kind }] }), false);
  assert.equal(liveFileFor({ ...show, sources: [{ id: 's', kind: 'feed' }] }), true);
  assert.equal(kitSheetFor(show), null);
});

test('only what is ticked goes in, and what moved between the list and the write is seen', async () => {
  const show = () => showOf(['One', 'Two', 'Three'].map((n) => graphic(n, [field('f0', 'textfield', 'Name', n), field('f1', 'textfield', 'Title', 'T')])), [['One', { f0: 'One' }], ['Two', { f0: 'Two' }]]);
  const book = await made(show(), (g) => g !== 'Two');
  assert.deepEqual(await tabs(book), ['Start here', 'One', 'Three', 'NoaCG']);
  const shown = plan(show(), book);
  assert.deepEqual([shown.fills, shown.entries.length, shown.left], [['One', 'Three'], 4, []]);
  assert.ok(samePlan(shown, plan(show(), book)));
  assert.deepEqual(plan(show(), await made(show(), () => false)).fills, []);

  const moved = (change) => { const s = show(); change(s); return plan(s, book); };
  assert.deepEqual(moved((s) => { s.cues[0].values = { f0: 'Uno' }; }).changes.map((c) => [c.from, c.to]), [['Uno', 'One']]);
  // A graphic without a cue shows its defaults, which can move too.
  assert.deepEqual(moved((s) => { s.graphics[2] = graphic('Three', [field('f0', 'textfield', 'Name', 'Tre'), field('f1', 'textfield', 'Title', 'T')]); }).changes, [{ graphic: 'Three', cue: 'Three', fieldId: 'f0', from: 'Tre', to: 'Three' }]);
  assert.match(why(moved((s) => { s.cues.push({ id: 'n', sourceId: 'id One', label: 'n', values: { f0: 'Else' } }); }), 'One'), /words of their own/);
  assert.match(why(moved((s) => { s.graphics[0].name = 'First'; }), 'One'), /not in the production/);
  assert.match(why(moved((s) => s.graphics.shift()), 'One'), /not in the production/);
  assert.match(why(moved((s) => s.graphics[0].template.fields.pop()), 'One'), /its fields are others/);
  assert.match(why(moved((s) => { s.bindings = { One: { f0: 'feed.s.x' } }; }), 'One'), /follows something/);
  for (const change of [(s) => { s.cues[0].values = { f0: 'Uno' }; }, (s) => s.graphics.shift()]) assert.ok(!samePlan(shown, moved(change)));

  // The saved file is typed in before it is connected, with something its field cannot hold too.
  const typed = await parseXlsx(await typeAndSave(book.bytes, { 'One!B4': 'Uno', 'Three!B4': BROKEN }), 'NoaCG');
  const later = plan(show(), book, typed);
  assert.deepEqual([later.fills, later.changes.length], [['One'], 1]);
  assert.match(why(later, 'Three'), /nothing it can show for Name/);
});

test('more than one write can carry is said before the save', async () => {
  const many = (n, size, fields = 1) => showOf(Array.from({ length: n }, (_, i) => graphic(`G${i}`, Array.from({ length: fields }, (_, f) => field(`f${f}`, 'textfield', `Quarter-final ${f}, upper player: name`, 'ä'.repeat(size))))));
  const over = async (show, typed = false) => { const book = await made(show); return tooMuch(book, book.read, 's1234567890', typed); };
  assert.equal(await over(many(40, 10)), false);
  assert.equal(await over(many(41, 10)), true);
  // What has to be escaped is escaped twice in what the reader keeps.
  const slashes = async (size) => over(showOf(['One', 'Two'].map((name) => graphic(name, [field('f0', 'textfield', 'Name', '\\'.repeat(size))]))), true);
  assert.deepEqual([await slashes(14_000), await slashes(17_000)], [false, true]);
  assert.equal(await over(many(2, 12_000)), false);
  assert.equal(await over(many(2, 13_000)), true);
  // Many short values: each goes with its path.
  assert.equal(await over(many(40, 5, 10)), false);
  assert.equal(await over(many(40, 5, 25)), true);
  // A file that was typed in may use the room that the first one leaves.
  assert.equal(await over(many(2, 15_000), true), false);
  assert.equal(await over(many(2, 21_000), true), true);
});

test('the two files are told apart', async () => {
  const show = one(field('f0', 'textfield', 'Name', 'Anna'));
  const read = await parseWorkbook((await made(show)).bytes);
  assert.match(readBook(read.sheets).error, /feeds the graphics by itself/);
  assert.match(read.sheets[0].rows.flat().join(' '), /Cues in a spreadsheet/);
});

test('as a Google Sheet it has its own words and paths, and lists come last for both', async () => {
  const show = showOf([graphic('Table', [field('f0', 'textarea', 'Rows', 'a|1\nb|2'), field('f1', 'textfield', 'Title', 'Cup')]), graphic('Host', [field('f0', 'textfield', 'Name', 'Ann')])]);
  const [file, sheet] = await Promise.all(['file', 'sheet'].map((kind) => liveBook(liveView(show), 'Evening', all, kind)));
  assert.deepEqual(sheet.read, file.read);
  const kinds = sheet.rows.map((r) => r.kind === 'lines');
  assert.ok(kinds.includes(true) && kinds.indexOf(true) > kinds.lastIndexOf(false), JSON.stringify(kinds));
  const said = (await parseWorkbook(sheet.bytes)).sheets[0].rows.flat().join('\n');
  assert.doesNotMatch(said, /Excel|Ctrl|AutoSave/);
  const plan = planLive(liveView(show), sheet.read, 's1', sheet, 'sheet');
  assert.equal(plan.changes.length, 0);
  assert.ok(plan.entries.length > 0 && plan.entries.every((e) => e.path.startsWith('sheet.s1.values.')));
});

test('another file saved over the live one is one line, and no value moves (#4829)', async () => {
  const rows = ['Host', 'Guest', 'Team', 'City'];
  const show = one(...rows.map((title, i) => field(`f${i}`, 'textfield', title, `${title} now`)));
  const book = await made(show);
  const connected = new Set(book.rows.map((r) => `file.s1.values.${r.name}`));
  const at = (held, read, more = {}) => nextReadState(held, read, { sourceId: 's1', shape: 'values', connected, ...more }, 1_000, 'this');
  const { next: held } = at({ snapshot: {}, content: null, status: initialStatus('this') }, book.read);
  assert.deepEqual(held.status.problems, []);

  let id = 0;
  const cues = makeBook(bookView({ ...show, cues: [{ id: 'c1', sourceId: 'id Card', label: 'Card', values: {} }] }, true), () => `n${(id += 1)}`);
  const wrong = at(held, await parseXlsx(await bookFile(cues.sheets), 'NoaCG'));
  assert.deepEqual(wrong.writes, {});
  assert.deepEqual(wrong.next.snapshot, held.snapshot);
  assert.equal(wrong.next.status.state, 'ok');
  assert.deepEqual(wrong.next.status.problems, ['This is the file with the show’s cues, not the live file. Save the live file here again. The graphics keep their values']);
  assert.deepEqual(at(wrong.next, book.read), { next: { ...held, status: { ...held.status } }, writes: {} });

  // Most of the values gone: another file. One gone, or one in two, is a file being worked on.
  const without = (n) => at(held, { ...book.read, rows: book.read.rows.slice(0, book.read.rows.length - n) }).next.status.problems;
  assert.deepEqual(without(3), ['3 of the 4 values the graphics follow are not in this file, such as “Card: City”, so they keep what they have. If it is another file, save the right one here again. If names were changed in it, change them back']);
  // What else is wrong is still said.
  const broken = at(held, { ...book.read, rows: [book.read.rows[0], ['Card: Host', ''], ['1', 'x']], noValue: [{ row: 1, col: 1, why: '#REF!' }] }).next.status.problems;
  assert.equal(broken.length, 3);
  assert.match(broken[0], /^3 of the 4 values/);
  assert.match(broken.join(' '), /#REF!/);
  const teams = [['Name', 'Value'], ...['Ajax', 'Inter', 'Lazio', 'Porto', 'Roma'].flatMap((team) => [[team, '1'], [team, '2']])];
  assert.match(at(held, { ...book.read, rows: teams }).next.status.problems[0], /^4 of the 4 values/);
  assert.equal(without(2).length, 2);
  assert.match(without(1)[0], /is missing from the tab, so it keeps its value/);
});
