// guards: src/control/listTable.ts
//
// A list box as a table: the columns its title names, and every edit of the text behind it, from the
// module, its source as the exported operator pages carry it, and that source as the build minifies it.

import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { listColumns, listEdits, listName, LIST_EDITS_PAGE_JS } = await import('../src/control/listTable.ts');
const page = (js) => {
  const context = vm.createContext({});
  vm.runInContext(js, context);
  return context.listEdits;
};
/** The page script as the production build emits it: Vite's own rolldown, its target, minified. */
async function built() {
  const fromVite = createRequire(createRequire(join(root, 'package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const out = mkdtempSync(join(tmpdir(), 'list-table-'));
  try {
    const bundle = await rolldown({ input: join(root, 'src/control/listTable.ts'), transform: { target: 'es2017' } });
    await bundle.write({ dir: out, format: 'es', minify: true, entryFileNames: 'list-table.mjs' });
    await bundle.close();
    return (await import(pathToFileURL(join(out, 'list-table.mjs')).href)).LIST_EDITS_PAGE_JS;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
const lines = (label) => listColumns({ kind: 'lines', label });

test('a list title that names its columns makes a table, any other does not', () => {
  assert.deepEqual(lines('Results (home | 6-4 | away | note)'), ['Home', '6-4', 'Away', 'Note']);
  assert.deepEqual(lines('F2 · Teams (one a line: team | games | goals)'), ['Team', 'Games', 'Goals']);
  assert.deepEqual(lines('Line-up: name | role'), ['Name', 'Role']);
  assert.deepEqual(lines('Players (one per line: "Name | role")'), ['Name', 'Role']);
  assert.deepEqual(lines('F2 · Match | Player | Race | Score'), ['Match', 'Player', 'Race', 'Score']);
  for (const plain of ['Items (use | between the two languages)', 'Items', 'Items (one per line)', 'Rows (one per line: "Team | value | value | …")', 'Maps (one per line: "Map | A / B / -")', 'Name | role', 'Teams (a | | b)']) assert.equal(lines(plain), null, plain);
  assert.equal(listColumns({ kind: 'text', label: 'A (b | c)' }), null);
});

for (const [name, make] of [['the module', listEdits], ['the page script', page(LIST_EDITS_PAGE_JS)], ['the built page script', page(await built())]]) {
  const e = make(3);
  const plain = (v) => JSON.parse(JSON.stringify(v));
  test(`${name}: cells are read however the line was spaced`, () => {
    assert.deepEqual(plain(e.rows('Ann | Zerg | 3\nBo |  | 2\nCy|Terran |\n\n# Final')), [['Ann', 'Zerg', '3'], ['Bo', '', '2'], ['Cy', 'Terran', ''], ['', '', ''], ['# Final', '', '']]);
    assert.deepEqual(plain(e.rows('')), []);
    assert.deepEqual(plain(e.rows('a | b | c | d')), [['a', 'b', 'c | d']]);
  });
  test(`${name}: an edit changes its own line alone, and a space may be typed`, () => {
    const was = 'Ann|Zerg|3\n# Final\nBo | Terran | 2';
    assert.equal(e.set(was, 2, 0, 'Bo '), 'Ann|Zerg|3\n# Final\nBo  | Terran | 2');
    assert.equal(e.rows(e.set(was, 2, 0, 'Bo '))[2][0], 'Bo ');
    assert.equal(e.set(was, 1, 0, '# Finals'), 'Ann|Zerg|3\n# Finals\nBo | Terran | 2');
    assert.equal(e.set(was, 0, 1, 'a|b'), 'Ann | a / b | 3\n# Final\nBo | Terran | 2');
    assert.equal(e.set('a | b | c | d', 0, 0, 'x'), 'x | b | c | d');
    assert.equal(e.set('a | b | c | d', 0, 2, 'c | 3'), 'a | b | c | 3');
  });
  test(`${name}: the row under the last is a new one, and rows emptied at the end go`, () => {
    assert.equal(e.set('', 0, 1, 'Zerg'), ' | Zerg | ');
    assert.equal(e.set('a | b | c', 1, 0, 'd'), 'a | b | c\nd |  | ');
    assert.equal(e.set('a | b | c\nd |  | ', 1, 0, ''), 'a | b | c');
    assert.equal(e.set('a |  | \nd | e | f', 0, 0, ''), '\nd | e | f');
    assert.equal(e.remove('a\nb\nc', 1), 'a\nc');
  });
  test(`${name}: Clear all keeps a first column that names the rows, and nothing else`, () => {
    const left = 'Final 1 |  | \nFinal 1 |  | \nGroup A |  | ';
    assert.equal(e.emptied('Final 1 | Ann | 3\nFinal 1|Bo|2\nGroup A | Cy | '), left);
    assert.equal(e.emptied(left), left);
    assert.equal(e.emptied('Arsenal | 3 | Bo\nArsenal | 1 | Di'), '');
    assert.equal(e.emptied('# Day 1\nAnn | 3 | Bo\n# Day 2\nCy | 1 | Di'), '');
    assert.equal(e.emptied('# Day 1\nM 1 | 3 | Bo\nM 2 | 1 | Di'), '# Day 1\nM 1 |  | \nM 2 |  | ');
    assert.equal(e.emptied('QF 1 | Ann | 3\n | Bo | 2\nQF 2 | Cy | 3\n | Di | 1'), 'QF 1 |  | \n\nQF 2 |  | ');
    assert.equal(e.emptied(''), '');
  });
  test(`${name}: Undo gives a list back with what was typed since, never one row's score beside another's name`, () => {
    assert.equal(e.restored('Ann|3|Bo\nCy | 1 | Di', 'F |  | '), 'Ann|3|Bo\nCy | 1 | Di\nF |  | ');
    const was = 'QF 1 | Ann | 3\nQF 2 | Bo | 5\nQF 3 | Cy | 7';
    assert.equal(e.restored(was, 'QF 2 |  | \nQF 3 |  | '), was);
    assert.equal(e.restored(was, 'QF 2 |  | 6\nQF 3 |  | '), 'QF 1 | Ann | 3\nQF 2 | Bo | 6\nQF 3 | Cy | 7');
    assert.equal(e.restored(was, 'Final | Zed | \nQF 2 |  | '), `${was}\nFinal | Zed | `);
    const pairs = 'QF 1 | Ann | 3\nQF 1 | Bo | 5\nQF 2 | Cy | 7';
    assert.equal(e.restored(pairs, 'QF 1 |  | \nQF 1 |  | 6\nQF 2 |  | '), 'QF 1 | Ann | 3\nQF 1 | Bo | 6\nQF 2 | Cy | 7');
    assert.equal(e.restored(pairs, 'QF 1 |  | 6\nQF 2 |  | '), `${pairs}\nQF 1 |  | 6`);
    assert.equal(e.restored(was, 'QF 1 |  | \nQF 2 |  | \nQF 3 |  | \nQF 4 | x | '), `${was}\nQF 4 | x | `);
    assert.equal(e.restored('Ann|3|Bo', ''), 'Ann|3|Bo');
    // A second Clear all takes what stands there, or what the first took from a list left alone.
    assert.equal(e.taken('Ann|3|Bo', ''), 'Ann|3|Bo');
    assert.equal(e.taken('Ann|3|Bo', 'Final | Zed | '), 'Final | Zed | ');
  });
  test(`${name}: cells copied from a sheet land from the cell on; one word is typed`, () => {
    assert.equal(e.paste('a | b | c', 0, 1, 'x\ty\tz\r\nq\tw\r\n'), 'a | x | y | z\n | q | w');
    assert.equal(e.paste('', 0, 0, 'Ann | Zerg | 3\nBo |  | 2'), 'Ann | Zerg | 3\nBo |  | 2');
    assert.equal(e.paste('', 0, 0, 'a\tb\tc\td\t\n'), 'a | b | c | d');
    assert.equal(e.paste('', 0, 0, 'a|b|c||e'), 'a | b | c |  | e');
    assert.equal(e.paste('', 0, 0, 'Ann'), null);
  });
}

test('what a title says beside its columns', () => {
  for (const [label, name] of [['Results (home | 6-4 | away)', 'Results'], ['F2 · Table: team | won | points', 'F2 · Table'], ['Match | Player | Score', ''], ['F2 · Match | Player | Score', 'F2']]) {
    assert.equal(listName(label), name, label);
  }
});
