// guards: src/control/litNames.ts
//
// Whom the box that names a lit row means, the next and the previous name, and where the box goes when
// its list is edited (#4759).

import assert from 'node:assert/strict';
import nodeTest from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { litNaming, litNamesOf, LIT_NAMES_PAGE_JS, nameMarked, namesShown } = await import('../src/control/litNames.ts');
const page = (js) => {
  const context = vm.createContext({});
  vm.runInContext(js, context);
  return context;
};
/** The page script as the production build emits it: Vite's own rolldown, its target, minified. */
async function built() {
  const fromVite = createRequire(createRequire(join(root, 'package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const out = mkdtempSync(join(tmpdir(), 'lit-names-'));
  try {
    const bundle = await rolldown({ input: join(root, 'src/control/litNames.ts'), transform: { target: 'es2017' } });
    await bundle.write({ dir: out, format: 'es', minify: true, entryFileNames: 'lit-names.mjs' });
    await bundle.close();
    return (await import(pathToFileURL(join(out, 'lit-names.mjs')).href)).LIT_NAMES_PAGE_JS;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const makes = [
  ['the module', () => ({ litBoxes: litNaming(), nameMarked, namesShown })],
  ['the page script', () => page(LIT_NAMES_PAGE_JS)],
  ['the built page script', ((js) => () => page(js))(await built())],
];
let boxes, shown, marked;
const test = (title, run) => {
  for (const [name, make] of makes) nodeTest(`${name}: ${title}`, () => { ({ litBoxes: boxes, namesShown: shown, nameMarked: marked } = make()); run(); });
};

const ORDER = 'SERAPHINA | 18 HP\nALDRIC | CONCENTRATING\nOWLBEAR | BLOODIED\nTHANE | DODGING';
const without = (text, ...names) => text.split('\n').filter((line) => !names.includes(line.split('|')[0].trim())).join('\n');
const list = (value) => [...value];
/** A box beside its list: edits go through `follow`, presses through `step`. */
const box = (text, value, { onAir = true, reading = 'rows' } = {}) => ({
  text, value,
  edit(now) { this.value = boxes.follow('cue:f3', this.text, now, this.value, reading, onAir); this.text = now; return this.value; },
  press(dir) { this.value = boxes.step('cue:f3', this.text, this.value, dir, reading); return this.value; },
  lit() { return list(boxes.offers(this.text, reading))[boxes.at(this.text, this.value, reading)] ?? null; },
});

test('plus and minus go through the names and round at both ends, from a number too', () => {
  const b = box(ORDER, '2');
  assert.equal(b.lit(), 'ALDRIC');
  assert.deepEqual([1, 1, 1, -1, -1].map((dir) => b.press(dir)), ['OWLBEAR', 'THANE', 'SERAPHINA', 'THANE', 'OWLBEAR']);
  assert.equal(box(ORDER, '').press(1), 'ALDRIC');
  assert.equal(box(ORDER, '9').press(-1), 'OWLBEAR', 'a number past the end is the last row');
  assert.equal(box('', '1').press(1), '1');
});

test('somebody above or below falls: the box stays with its person, and a number on air becomes the name', () => {
  for (const value of ['2', 'ALDRIC']) {
    const b = box(ORDER, value);
    assert.equal(b.edit(without(ORDER, 'SERAPHINA')), 'ALDRIC');
    assert.equal(b.edit(without(b.text, 'THANE')), 'ALDRIC');
    assert.equal(b.press(1), 'OWLBEAR');
  }
  assert.equal(boxes.shown(ORDER, '2', 'rows'), 'ALDRIC', 'the name is shown before that too');
  assert.equal(boxes.shown(ORDER, 'BORIN', 'rows'), 'BORIN');
});

test('the lit one falls: the name stays and lights nobody, plus goes to the next one still there, minus to the one before', () => {
  const gone = () => { const b = box(ORDER, 'ALDRIC'); b.edit(without(ORDER, 'ALDRIC')); return b; };
  assert.equal(gone().value, 'ALDRIC');
  assert.equal(gone().lit(), null);
  assert.equal(gone().press(1), 'OWLBEAR');
  assert.equal(gone().press(-1), 'SERAPHINA');
  const later = gone();
  later.edit(without(later.text, 'OWLBEAR'));
  assert.equal(later.press(1), 'THANE', 'the next one falls too');
  const last = box(ORDER, 'THANE');
  last.edit(without(ORDER, 'THANE'));
  assert.equal(last.press(1), 'SERAPHINA', 'round to the first');
  const two = box(ORDER, 'ALDRIC');
  two.edit(without(ORDER, 'SERAPHINA', 'ALDRIC'));
  assert.equal(two.press(1), 'OWLBEAR', 'two leave at once');
  const back = gone();
  assert.equal(back.edit(ORDER), 'ALDRIC');
  assert.equal(back.lit(), 'ALDRIC');
  boxes = makes[0][1]().litBoxes;
  assert.equal(box(without(ORDER, 'ALDRIC'), 'ALDRIC').press(1), 'SERAPHINA', 'a page opened later');
});

test('a number on air is the name it means, also when that one leaves', () => {
  const b = box(ORDER, '2');
  assert.equal(b.edit(without(ORDER, 'ALDRIC')), 'ALDRIC');
  assert.equal(b.lit(), null);
  // Nobody is lit, and no further edit lights somebody by itself: not when the next one is renamed either.
  assert.equal(b.edit(without(b.text, 'SERAPHINA')), 'ALDRIC');
  assert.equal(b.edit(b.text.replace('OWLBEAR', 'BEAR')), 'ALDRIC');
  assert.equal(b.press(1), 'BEAR', 'the first one after who left');
  assert.equal(b.press(1), 'THANE');
  const typed = box(ORDER, '2');
  for (const name of ['', 'V', 'VON']) typed.edit(ORDER.replace('ALDRIC', name));
  assert.equal(typed.edit(without(typed.text, 'SERAPHINA')), 'VON');
  assert.equal(box(ORDER, '4').edit(without(ORDER, 'OWLBEAR')), 'THANE');
  assert.equal(box('GOBLIN | 7\nALDRIC | 9\nGOBLIN | 5', '3').edit('GOBLIN | 7\nALDRIC | 9'), 'GOBLIN (0)');
});

test('a car number that left or was corrected is not read as a place', () => {
  const gone = box('44 | a\n16 | b', '44');
  for (const text of ['', 'VER | a', 'VER | a\nNOR | b']) assert.equal(gone.edit(text), '44 (0)');
  assert.equal(gone.lit(), null);
  assert.equal(box('1 | a\n16 | b\n44 | c', '44').edit('1 | a\n16 | b\nHAM | c'), 'HAM');
  assert.equal(box('1 | a\n16 | b\n44 | c', '3').edit('1 | a\n16 | b'), '44 (0)');
});

test('a car number comes back with its row, as a name does', () => {
  const list = '16 | a\n44 | b\n7 | c';
  for (const onAir of [true, false]) {
    for (const value of ['44', 'X']) {
      const text = list.replace('44', value);
      const undone = box(text, value, { onAir });
      undone.edit('');
      assert.equal(undone.lit(), null);
      assert.equal(undone.edit(text), value);
    }
  }
  const away = box(list, '44');
  for (const text of ['16 | a\n7 | c', '16 | a\n8 | c']) assert.equal(away.edit(text), '44 (0)');
  assert.equal(away.edit(list), '44');
  // Of two with one number the other stays dark.
  const twins = box('44 | a\n44 | b', '44');
  for (const text of ['44 | b', '44 | c']) assert.equal(twins.edit(text), '44 (0)');
});

test('a newcomer whose name begins with the name of who left stays dark', () => {
  for (const [names, lit, typed] of [['GOBLIN\nALDRIC\nELF', 'GOBLIN', 'GOBLIN KING'], ['VER\nNOR', 'VER', 'VERSTAPPEN'], ['1\n7\n9', '1', '16']]) {
    const b = box(names, lit);
    const rest = without(names, lit);
    b.edit(rest);
    const letters = (from, to) => { for (let i = from; i <= to; i++) b.edit(`${rest}\n${typed.slice(0, i)}`); };
    letters(0, lit.length);
    assert.equal(b.lit(), lit, 'back by its whole name');
    letters(lit.length + 1, typed.length);
    assert.equal(b.lit(), null, typed);
    // The same with its other cells there first, and with the cell emptied in between.
    b.edit(`${rest}\n | 5`);
    letters(0, lit.length);
    b.edit(`${rest}\n${lit} | 5`);
    b.edit(`${rest}\n | 5`);
    b.edit(`${rest}\n${typed} | 5`);
    assert.equal(b.lit(), null, typed);
    // One the list never had, in a page opened just now.
    const late = box(rest, 'X');
    for (const text of ['X', 'XE', 'XEN']) late.edit(`${rest}\n${text}`);
    assert.equal(late.lit(), null);
    // Chosen, it is a person like the others, and so is one of a list put back.
    b.value = lit;
    b.text = names;
    b.press(1);
    b.press(-1);
    assert.equal(b.edit(names.replace(lit, 'NEW')), 'NEW');
    const undone = box(names, lit);
    undone.edit('');
    undone.edit(names);
    assert.equal(undone.edit(names.replace(lit, 'NEW')), 'NEW');
  }
});

test('off air a number is a place, and a name goes on to who took the place', () => {
  const off = { onAir: false };
  assert.equal(box(ORDER, '1', off).edit(`NEW | 1\n${ORDER}`), '1');
  assert.equal(box(ORDER, 'ALDRIC', off).edit(without(ORDER, 'SERAPHINA')), 'ALDRIC');
  assert.equal(box(ORDER, 'ALDRIC', off).edit(without(ORDER, 'ALDRIC')), 'OWLBEAR');
  assert.equal(box(ORDER, 'THANE', off).edit(without(ORDER, 'THANE')), 'SERAPHINA');
});

test('a corrected name is corrected in the box, letter by letter and through an empty cell', () => {
  const b = box(ORDER, 'ALDRIC');
  for (const name of ['ALDRI', 'ALDR', '', 'V', 'VON', 'VON STURM']) b.edit(ORDER.replace('ALDRIC', name));
  assert.equal(b.value, 'VON STURM');
  // Through the name of another row.
  const like = box('GOBLIN 1 | a\nGOBLIN | b', 'GOBLIN 1');
  assert.equal(like.edit('GOBLIN | a\nGOBLIN | b'), 'GOBLIN (1)');
  assert.equal(like.edit('GOBLIN X | a\nGOBLIN | b'), 'GOBLIN X');
  // The row is taken out, and later another one is put in its place: that is somebody else.
  const other = box(ORDER, 'ALDRIC');
  other.edit(without(ORDER, 'ALDRIC'));
  assert.equal(other.edit(ORDER.replace('ALDRIC', 'BORIN')), 'ALDRIC');
  assert.equal(other.lit(), null);
});

test('another order, and a whole new list', () => {
  const lines = ORDER.split('\n');
  assert.equal(box(ORDER, '2').edit([lines[1], lines[3], lines[0], lines[2]].join('\n')), 'ALDRIC');
  // A list pasted over the old one: the box stays at its place, as the graphic's light does.
  assert.equal(box(ORDER, '2').edit('ASH | 1\nELM | 2\nOAK | 3'), 'ELM');
  assert.equal(box(ORDER, 'ALDRIC').edit('ASH | 1\nELM | 2\nOAK | 3'), 'ELM');
  const cleared = box(ORDER, 'ALDRIC');
  assert.equal(cleared.edit(''), 'ALDRIC');
  assert.equal(cleared.edit(ORDER), 'ALDRIC');
  assert.equal(cleared.lit(), 'ALDRIC');
});

test('rows with one name are told by their count, and one that left lights nobody', () => {
  const goblins = 'GOBLIN | 7\nALDRIC | 20\nGOBLIN | 5\nGOBLIN | 3';
  assert.deepEqual(list(boxes.offers(goblins, 'rows')), ['GOBLIN (1)', 'ALDRIC', 'GOBLIN (2)', 'GOBLIN (3)']);
  const b = box(goblins, 'ALDRIC');
  assert.equal(b.press(1), 'GOBLIN (2)');
  assert.equal(b.edit('ALDRIC | 20\nGOBLIN | 5\nGOBLIN | 3'), 'GOBLIN (1)');
  const last = box('GOBLIN | 7\nGOBLIN | 5', 'GOBLIN (2)');
  assert.equal(last.edit('GOBLIN | 5'), 'GOBLIN (2)', 'it means the same row in the list on air');
  assert.equal(last.lit(), 'GOBLIN');
  for (const [lit, left] of [['GOBLIN (2)', 'GOBLIN | 7'], ['GOBLIN (1)', 'GOBLIN | 5'], ['goblin', 'GOBLIN | 5']]) {
    const gone = box('GOBLIN | 7\nGOBLIN | 5', lit);
    assert.equal(gone.edit(left), 'GOBLIN (0)');
    assert.equal(gone.lit(), null);
    assert.equal(gone.press(1), 'GOBLIN');
  }
  // A row whose whole name is "GOBLIN (2)" is never lit for another.
  const named = 'GOBLIN | a\nGOBLIN | b\nGOBLIN (2) | c';
  assert.deepEqual(list(boxes.offers(named, 'rows')), ['GOBLIN (1)', '2', 'GOBLIN (2)']);
});

test('one of two alike left: the other never takes its light, whatever is edited after', () => {
  const b = box('GOBLIN | 7\nGOBLIN | 5\nELF | 9', 'GOBLIN (2)');
  assert.equal(b.edit('GOBLIN | 7\nELF | 9'), 'GOBLIN (0)');
  assert.equal(b.edit('GOBLIN | 6\nELF | 9'), 'GOBLIN (0)');
  assert.equal(b.press(1), 'ELF');
  // A row whose whole name is a figure is never lit for another row's place.
  const figures = 'GOBLIN | a\nGOBLIN | b\nGOBLIN (2) | c\n2 | d';
  assert.deepEqual(list(boxes.offers(figures, 'rows')).map((value) => boxes.at(figures, value, 'rows')), [0, 1, 2, 3]);
});

test('a tower pasted in its short form keeps its competitor', () => {
  const b = box('VER +0.000\nNOR +1.284\nLEC +3.902', 'VER', { reading: 'spaced' });
  assert.equal(b.edit('NOR +0.000\nVER +0.312\nLEC +3.0'), 'VER');
  assert.equal(b.lit(), 'VER');
});

test('each list is counted as its graphic counts it', () => {
  const table = 'NAVI | 3\n | 0\n\nFAZE | 2\n';
  assert.equal(boxes.at(table, '4', 'places'), 1);
  assert.equal(boxes.at(table, '2', 'places'), -1, 'a place without a team');
  assert.equal(boxes.at(table, '9', 'places'), 1);
  assert.equal(boxes.at(table, '2', 'rows'), 1);
  const tower = 'VER +0.000\nVAN DER MARK +1.2 \nNOR | +1.284 | PIT\nLEC';
  assert.deepEqual(list(boxes.offers(tower, 'spaced')), ['VER', 'VAN DER MARK', 'NOR', 'LEC']);
  assert.equal(boxes.at('44 | a\n2 | b\n7 | c', '2', 'rows'), 1, 'a name comes before a number');
});

test('what is typed: a name, a whole number, or nothing', () => {
  const typed = (text) => boxes.typed(ORDER, text, 'rows');
  assert.deepEqual(['aldric ', '3', 'THA', '', ' '].map(typed), ['ALDRIC', 'OWLBEAR', null, null, null]);
  assert.equal(boxes.typed('', 'ANY ONE', 'rows'), 'ANY ONE');
  assert.deepEqual(list(shown(boxes.offers(ORDER, 'rows'), 'a')), ['SERAPHINA', 'ALDRIC', 'OWLBEAR', 'THANE']);
  assert.deepEqual(list(shown(boxes.offers(ORDER, 'rows'), 'th')), ['THANE']);
  const mark = (text, names) => marked(shown(boxes.offers(names, 'rows'), text), text, boxes.typed(names, text, 'rows'));
  assert.deepEqual(['ver', 'O', '', '1'].map((text) => mark(text, 'OLIVER\nVER')), [1, 0, -1, -1]);
  assert.equal(mark('goblin', 'HOBGOBLIN\nGOBLIN\nGOBLIN'), 1);
});

nodeTest('a graphic saved before this gets no box of names', () => {
  assert.equal(litNamesOf("function litRow() {\n var t = document.getElementById('f3');"), null);
  assert.equal(litNamesOf('function spotlitRow() {}'), null);
});

// Random rounds on air, of names that differ and of rows with one name: removed, added, moved and renamed,
// several edits between two presses. Each row is known by itself, so whoever the box says after an edit is
// who was lit, or nobody once that one left.
nodeTest('thirty thousand rounds of edits and presses never pass the light on', () => {
  let seed = 4759;
  const any = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let round = 0; round < 30000; round++) {
    boxes = litNaming();
    const reading = ['rows', 'places', 'spaced'][any(3)];
    const alike = any(2) === 0;
    const letter = any(3) ? 'N' : ''; // or car numbers
    let made = 0;
    const row = () => ({ name: alike && any(3) ? 'GOBLIN' : `${letter}${made + 1}`, cell: made++ });
    const line = (r) => `${r.name}${reading === 'spaced' ? ' +' : ' | '}${r.cell}`;
    let rows = Array.from({ length: 2 + any(5) }, row);
    const text = () => rows.map(line).join('\n');
    const at = any(rows.length);
    let lit = rows[at];
    const b = box(text(), any(2) ? String(at + 1) : [...boxes.offers(text(), reading)][at], { reading });
    const steps = [];
    for (let edit = 0; edit < 8; edit++) {
      const kind = any(5), place = any(rows.length);
      if (kind === 0 && rows.length > 1) rows = rows.filter((_, i) => i !== place);
      else if (kind === 1) rows = [...rows.slice(0, place), row(), ...rows.slice(place)];
      else if (kind === 2) rows = [...rows.slice(place), ...rows.slice(0, place)];
      else if (kind === 3) rows[place].name = `M${made++}`;
      else {
        // A press on plus or minus, and the light goes there.
        const was = rows.indexOf(lit);
        b.press(any(2) ? 1 : -1);
        lit = rows[boxes.at(b.text, b.value, reading)];
        assert.ok(lit, `${round}: ${steps.join(' / ')}`);
        if (was >= 0) assert.ok([1, rows.length - 1].includes(Math.abs(rows.indexOf(lit) - was)) || rows.length === 1, `${round}: ${steps.join(' / ')}`);
        continue;
      }
      b.edit(text());
      steps.push(`${b.text.split('\n').join(', ')}: ${b.value}`);
      if (!rows.includes(lit)) lit = null;
      // A figure is a place to the graphic unless a row has it for a name, and a place is not who was lit.
      if (/^\d+$/.test(b.value)) assert.ok(rows.some((r) => r.name === b.value), `${round}: ${steps.join(' / ')}`);
      assert.equal(rows[boxes.at(b.text, b.value, reading)] ?? null, lit, `${round}: ${steps.join(' / ')}`);
    }
  }
});
