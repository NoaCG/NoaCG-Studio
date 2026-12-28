// gate: factory
// needs: browser
// guards: src/control/listShapes.ts, src/control/listTable.ts, src/control/listOrder.ts, src/control/contentFormats.ts, src/templates/**
//
// OUR OWN LISTS AS TABLES (#4765), over every catalog design built for real (the
// live-controls-catalog.test.mjs pattern). The shape is read from a design's own code, so this pins which
// list gets which columns and names every one that stays a text box, and holds each design's own drawing
// of an odd list to the cells its table shows. The edits are held to the text somebody would have typed,
// in the studio's functions and in the copy the exported operator pages carry.

import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { loadWizardModule, wizardBrowserScript } from './wizard-load.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (relative) => path.join(root, 'src', relative).replaceAll('\\', '/');

const ids = (family, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${family}${String(from + i).padStart(2, '0')}`);
/** Every list read from its design's code: the columns, how a line parts, and the designs. */
const TABLES = {
  'Option, Votes; last': ids('pl', 1, 18),
  'Map, Winner: A, B or -; first': ['mr01', 'mr02', 'mr03', 'mr05'],
  'Map, BAN or PICK, A or B; first': ['mr04'],
  'Period, Home, Away; first': ['sb09', 'sb10', 'sb11', 'sb12', 'sb25'],
  'Question, Name, Source; first': ids('qq', 1, 4),
  'Word, Count; last': ['wc01'],
  'Answer, Name; last': ['ow01'],
  'Name, Value; first': ['ig02', 'ig11', 'ig12', 'ig13'],
  'Time, Programme; first': ['ig06', 'ig08', 'ig09', 'ig10'],
  'Name, Number; first': ['ig24', 'ig25', 'ig32', 'ig33', 'ig34', 'ig38', 'ig43', 'ig46'],
  'Name, Figure; last': ['ig39'],
  'Name, W, L, +/-, PTS; first': ids('st', 1, 4),
  'Name, Time, Status; spaced': ids('tt', 1, 4),
  'When, Home, Result, Away; fixture': ids('ig', 26, 29),
  'Term, Explanation; second': [...ids('ig', 14, 17), 'ig40', 'ig41', 'ig42'],
  'Who, Action; second': ids('ig', 18, 21),
};
/** Lists that stay a text box, by family: running text and credits, whose lines are no rows of cells. A new
 *  design's list belongs in the table above. */
const TEXT = {
  'end credits': /^cr\d+$/,
  tickers: /^tk\d+$/,
  'the message of a notice': /^sn0[1-4]$/,
  'a race order parted by its last space': /^ig03$/,
};

/** What a design draws of ODD when its code parts a line as its table does. */
const ODD = 'Aa | 11 | 22\nBb | 33\nCc';
const SHOWN = {
  // The share of 22 and of 33 votes.
  'Option, Votes; last': /Aa \| 11 ?40%.*Bb ?60%.*Cc ?0%|40% ?Aa \| 11.*60% ?Bb.*0% ?Cc/,
  'Map, Winner: A, B or -; first': /1Aa·2Bb·3Cc·/,
  'Map, BAN or PICK, A or B; first': /1Aa11.*2Bb33.*3CcPENDING/,
  'Period, Home, Away; first': /Aa1122Bb33Cc/,
  'Question, Name, Source; first': /Aa11 · 22Bb33Cc/,
  'Word, Count; last': /CcBbAa \| 11/,
  'Answer, Name; last': /Aa \| 1122Bb33Cc/,
  'Name, Value; first': /Aa11Bb33/,
  'Time, Programme; first': /Aa11 \| 22Bb33/,
  'Name, Number; first': /11 \| 22Aa33Bb|Aa1122Bb33/,
  'Name, Figure; last': /Aa \| 1122Bb33/,
  'Name, W, L, +/-, PTS; first': /1Aa1122——2Bb33———3Cc————/,
  'Name, Time, Status; spaced': /1Aa11222Bb333Cc/,
  'When, Home, Result, Away; fixture': /Aa11v22/,
  'Term, Explanation; second': /Aa11 \| 22Bb33Cc/,
  'Who, Action; second': /Aa11 \| 22Bb33Cc/,
};

/** A line as the table reads it, and the short form that is the same line to the graphic. */
const SHORT = { spaced: ['Bb Dd | +1.2', 'Bb Dd +1.2'], second: ['| Bb', 'Bb'] };

const dir = mkdtempSync(path.join(tmpdir(), 'list-shapes-'));
const entryOf = (name, lines) => {
  const file = path.join(dir, name);
  writeFileSync(file, lines.join('\n'));
  return file;
};
let browser;
let page;
before(async () => {
  const entry = entryOf('page.ts', [
    `export { CATALOG, variantById } from '${src('templates/catalog.ts')}';`,
    `export { fieldDescriptors } from '${src('control/controlModel.ts')}';`,
    `export { withListShapes, underHeadings } from '${src('control/listShapes.ts')}';`,
    `export { listColumns, listShape, listLabel } from '${src('control/listTable.ts')}';`,
    `export { composeDocument } from '${src('preview/composeDocument.ts')}';`,
    `export { renderControlPanelHtml } from '${src('control/controlPanelHtml.ts')}';`,
  ]);
  const script = await wizardBrowserScript(entry, 'NOACG_LISTS');
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.addScriptTag({ content: script });
});
after(async () => {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
});

test('every list of a design of ours is a table, or named here as text', async () => {
  const found = await page.evaluate(() => {
    const { CATALOG, fieldDescriptors, withListShapes, underHeadings, listColumns, listShape, listLabel } = window.NOACG_LISTS;
    return Object.values(CATALOG).flat().flatMap((v) => {
      const t = v.create({});
      return underHeadings(withListShapes(fieldDescriptors(t.fields), t), (key) => t.fields.find((f) => f.field === key).value).filter((d) => d.kind === 'lines').map((d) => {
        const shape = listShape(d);
        return { id: v.id, columns: listColumns(d), reading: shape?.reading, label: d.label, said: listLabel(d) };
      });
    });
  });
  const tables = {};
  for (const f of found.filter((f) => f.reading)) (tables[`${f.columns.join(', ')}; ${f.reading}`] ??= []).push(f.id);
  for (const list of Object.values(tables)) list.sort();
  assert.deepEqual(tables, TABLES);
  for (const f of found.filter((f) => f.reading)) assert.doesNotMatch(f.said, /[|(]/, `${f.id} still explains its grammar over the table`);
  const text = found.filter((f) => !f.columns).map((f) => f.id);
  assert.deepEqual(text.filter((id) => !Object.values(TEXT).some((family) => family.test(id))), [], 'a list drawn as a text box that no family here names');
  for (const [name, family] of Object.entries(TEXT)) assert.ok(text.some((id) => family.test(id)), `no design is left under "${name}"`);
});

test('the columns of a standings table are its headings, as the graphic reads them', async () => {
  const { headedColumns, underHeadings } = await loadWizardModule(entryOf('headings.ts', [`export { headedColumns, underHeadings } from '${src('control/listShapes.ts')}';`]));
  assert.deepEqual(headedColumns('W | L |  | PTS |'), ['Name', 'W', 'L', 'PTS']);
  assert.deepEqual(headedColumns(' | '), []);
  assert.deepEqual(headedColumns('a|b|c|d|e|f|g|h|i|j'), []);
  const fields = [{ key: 'f2', kind: 'lines', label: 'Rows', list: { columns: [], reading: 'first', headings: 'f3' } }, { key: 'f3', kind: 'text', label: 'Headings' }];
  assert.deepEqual(underHeadings(fields, () => 'P | W')[0].list.columns, ['Name', 'P', 'W']);
  assert.deepEqual(underHeadings(fields, () => undefined)[0].list.columns, []);
  const others = fields.slice(1);
  assert.equal(underHeadings(others, () => ''), others);
});

test('a title that names columns comes first on the exported panel too', async () => {
  const lists = await page.evaluate(() => [['st01', 'f2', 'Table (Team | Won | Lost)'], ['pl01', 'f1', 'Options (Option | Votes)']].map(([id, field, title]) => {
    const { variantById, renderControlPanelHtml } = window.NOACG_LISTS;
    const t = variantById(id).create({});
    t.fields.find((f) => f.field === field).title = title;
    return /"list":\{"columns":(\[.*?\]),"clears":(?:true|false)(.*?)\}/.exec(renderControlPanelHtml(t, null, {})).slice(1);
  }));
  assert.deepEqual(lists, [['["Team","Won","Lost"]', ''], ['["Option","Votes"]', '']]);
});

test('each design parts a line as its table does, and draws its short form as the whole one', async () => {
  /** The words a design shows of each text, its counts run to their end. */
  const drawn = (id, texts) => page.evaluate(async ([id, texts]) => {
    const { variantById, fieldDescriptors, withListShapes, composeDocument } = window.NOACG_LISTS;
    const t = variantById(id).create({});
    const list = withListShapes(fieldDescriptors(t.fields), t).find((d) => d.list);
    const frame = document.createElement('iframe');
    frame.srcdoc = composeDocument(t);
    document.body.append(frame);
    await new Promise((done) => { frame.onload = done; });
    const w = frame.contentWindow;
    w.play();
    const out = [];
    for (const text of texts) {
      w.update(JSON.stringify({ [list.key]: text }));
      await new Promise((done) => { setTimeout(done, 20); });
      for (const tween of w.gsap.globalTimeline.getChildren(true, true, true)) if (tween.totalDuration() < 1000) tween.totalProgress(1);
      const shown = w.document.body.cloneNode(true);
      for (const e of shown.querySelectorAll('script, style, .noacg-data-source')) e.remove();
      shown.querySelector(`#${list.key}`)?.replaceChildren();
      out.push(shown.textContent.replace(/\s+/g, ' '));
    }
    frame.remove();
    return out;
  }, [id, texts]);
  for (const [shape, designs] of Object.entries(TABLES)) {
    for (const id of designs) {
      const [full, short] = SHORT[shape.split('; ')[1]] ?? ['Bb |', 'Bb'];
      const [odd, bar, none] = await drawn(id, [ODD, `Aa | 11\n${full}\nCc | 2`, `Aa | 11\n${short}\nCc | 2`]);
      assert.match(odd, SHOWN[shape], id);
      // A standings table draws a dash for a cell the line does not have, and the table writes no empty one at its end.
      if (id.startsWith('st')) assert.match(none, /2Bb————/, id);
      else assert.equal(bar, none, id);
    }
  }
});

/** The edits of a list, as the studio makes them (components/fields/useListRows.ts) and as the pages do. */
const EDITS = [
  ['a cell typed', 2, 'last', 'Yes | 10\nNo | 30', (e, t) => e.set(t, 0, 1, '55'), 'Yes | 55\nNo | 30'],
  ['a "|" typed in a cell parts nothing', 2, 'last', 'Yes | 10\nNo | 30', (e, t) => e.set(t, 2, 0, 'Either | or'), 'Yes | 10\nNo | 30\nEither / or'],
  ['a cell emptied', 2, 'last', 'Yes | 10\nNo | 30', (e, t) => e.set(t, 0, 1, ''), 'Yes\nNo | 30'],
  ['a row removed', 2, 'last', 'Yes | 10\nNo | 30', (e, t) => e.remove(t, 0), 'No | 30'],
  ['cells of a sheet pasted', 2, 'last', '', (e, t) => e.paste(t, 0, 0, 'Red\t4\nBlue\t6'), 'Red | 4\nBlue | 6'],
  ['lines with "|" pasted', 2, 'last', '', (e, t, _, l) => e.paste(t, 0, 0, l.pasted('Red | or blue | 4\nGreen | 6', 0)), 'Red | or blue | 4\nGreen | 6'],
  ['sorted', 2, 'last', 'Yes | 10\nNo | 30', (e, t, o) => o.sortedBy(t, ['Option', 'Votes'], 1, 'high', null), 'No | 30\nYes | 10'],
  ['a name with a "|" keeps it: its number typed', 2, 'last', 'Yes | no | 10\nNo | 30', (e, t) => e.set(t, 0, 1, '55'), 'Yes | no | 55\nNo | 30'],
  ['a name with a "|" keeps it: its number emptied', 2, 'last', 'Yes | no | 10\nNo | 30', (e, t) => e.set(t, 0, 1, ''), 'Yes | no |\nNo | 30'],
  ['a name with a "|" keeps it: sorted', 2, 'last', 'Yes | no | 10\nNo | 30', (e, t, o) => o.sortedBy(t, ['Option', 'Votes'], 1, 'high', null), 'No | 30\nYes | no | 10'],
  ['a line nobody edited keeps its spaces', 2, 'last', 'Yes|10\n  No   |30\n\nMaybe', (e, t) => e.set(t, 3, 1, '1'), 'Yes|10\n  No   |30\n\nMaybe | 1'],
  ['a middle cell left empty', 3, 'first', 'Q1 | 24 | 19', (e, t) => e.set(e.set(t, 1, 0, 'Q2'), 1, 2, '7'), 'Q1 | 24 | 19\nQ2 |  | 7'],
  ['a line with more than the columns', 2, 'first', 'Yes | 10 | x\nNo | 30', (e, t) => e.set(t, 0, 0, 'Oui'), 'Oui | 10 | x\nNo | 30'],
  ['an empty line holds its place when sorted', 2, 'first', 'Ann | 3\n\nBo | 9\nCy | 5', (e, t, o) => o.sortedBy(t, ['Name', 'PTS'], 1, 'high', null), 'Bo | 9\n\nCy | 5\nAnn | 3'],
  ['a "|" in the last cell keeps its spaces', 2, 'first', '20:00 | AC|DC live\n21:00 | The Debate', (e, t) => e.set(t, 0, 0, '20:15'), '20:15 | AC|DC live\n21:00 | The Debate'],
  ['a "|" typed in the last cell', 2, 'first', '20:00 | News', (e, t) => e.set(t, 0, 1, 'Q | A'), '20:00 | Q | A'],
  ['a "|" typed in a number moves nothing', 2, 'last', 'Goals | 3', (e, t) => e.set(t, 0, 1, '12 | 34'), 'Goals | 12 / 34'],
  ['a bar of its own in the last cell moves nothing', 2, 'last', 'Hello | Ann \u2758 BBC', (e, t) => e.set(t, 0, 0, 'Hi'), 'Hi | Ann \u2758 BBC'],
  ['a bar of its own in a text stays one', 3, 'first', 'Yes \u2758 or no? | Ann | Web', (e, t) => e.set(t, 0, 2, 'Chat'), 'Yes \u2758 or no? | Ann | Chat'],
  ['a time by its last spaces: typed', 3, 'spaced', 'VER +0.000\nDe Vries +1.284', (e, t) => e.set(t, 1, 1, '+2.1'), 'VER +0.000\nDe Vries | +2.1'],
  ['a time by its last spaces: emptied', 3, 'spaced', 'VER +0.000\nDe Vries +1.284', (e, t) => e.set(t, 1, 1, ''), 'VER +0.000\nDe Vries |'],
  ['a status without a time', 3, 'spaced', 'VER +0.000\nNOR', (e, t) => e.set(t, 1, 2, 'PIT'), 'VER +0.000\nNOR |  | PIT'],
  ['a time by its last spaces: sorted', 3, 'spaced', 'De Vries +1.284\nVER | +0.000 | PIT', (e, t, o) => o.sortedBy(t, ['Name', 'Time', 'Status'], 1, 'low', null), 'VER | +0.000 | PIT\nDe Vries +1.284'],
  ['times pasted', 3, 'spaced', '', (e, t, _, l) => e.paste(t, 0, 0, l.pasted('De Vries LEADER\nVER +1.284', 0)), 'De Vries | LEADER\nVER | +1.284'],
  ['names of two words pasted', 3, 'spaced', '', (e, t, _, l) => e.paste(t, 0, 0, l.pasted('Max Verstappen\nLando Norris', 0)), 'Max Verstappen |\nLando Norris |'],
  ['a match to come: its side typed', 4, 'fixture', 'SAT | Ayr | Bo\nSUN | Cy | 2-1 | Di', (e, t) => e.set(t, 0, 3, 'Bow'), 'SAT | Ayr | Bow\nSUN | Cy | 2-1 | Di'],
  ['a match to come: its result typed', 4, 'fixture', 'SAT | Ayr | Bo', (e, t) => e.set(t, 0, 2, '1-0'), 'SAT | Ayr | 1-0 | Bo'],
  ['a result taken away', 4, 'fixture', 'SAT | Ayr | 1-0 | Bo', (e, t) => e.set(t, 0, 2, ''), 'SAT | Ayr | Bo'],
  ['a result before its side', 4, 'fixture', 'SAT | Ayr', (e, t) => e.set(t, 0, 2, '1-0'), 'SAT | Ayr | 1-0 |'],
  ['a "|" typed in a match to come', 4, 'fixture', 'SAT | Ayr | Bo', (e, t) => e.set(t, 0, 3, 'A | B'), 'SAT | Ayr | A / B'],
  ['matches pasted', 4, 'fixture', '', (e, t, _, l) => e.paste(t, 0, 0, l.pasted('SAT | Ayr | Bo\nSUN | Cy | 2-1 | Di', 0)), 'SAT | Ayr | Bo\nSUN | Cy | 2-1 | Di'],
  ['a line without a first cell: typed', 2, 'second', 'Anna | Budget\nBook a room', (e, t) => e.set(t, 1, 1, 'Book the room'), 'Anna | Budget\nBook the room'],
  ['a line without a first cell: given one', 2, 'second', 'Book a room', (e, t) => e.set(t, 0, 0, 'Bo'), 'Bo | Book a room'],
  ['a first cell alone', 2, 'second', 'Anna | Budget', (e, t) => e.set(t, 0, 1, ''), 'Anna |'],
  ['a first cell emptied before a "|"', 2, 'second', 'Anna | This | that', (e, t) => e.set(t, 0, 0, ''), '| This | that'],
  ['matches pasted from the second column on', 4, 'fixture', 'SAT', (e, t, _, l) => e.paste(t, 0, 1, l.pasted('Ayr | 2-1 | Bo', 1)), 'SAT | Ayr | 2-1 | Bo'],
  ['actions pasted in their own column', 2, 'second', 'Anna\nBo |', (e, t, _, l) => e.paste(t, 0, 1, l.pasted('Book a room\nBudget', 1)), 'Book a room\nBo | Budget'],
  ['lines without a first cell pasted', 2, 'second', '', (e, t, _, l) => e.paste(t, 0, 0, l.pasted('Anna | Budget\nBook a room', 0)), 'Anna | Budget\nBook a room'],
  ['"#" is a word: typed beside', 2, 'last', '#noacg | 12\nlive | 4\nsport', (e, t) => e.set(t, 1, 1, '40'), '#noacg | 12\nlive | 40\nsport'],
  ['"#" is a word: sorted with the rest', 2, 'last', '#noacg | 12\nlive | 4\nsport', (e, t, o) => o.sortedBy(t, ['Word', 'Count'], 1, 'low', null), 'live | 4\n#noacg | 12\nsport'],
  ['"#" is a word: a row moved past it', 2, 'last', 'live | 4\n#noacg | 12', (e, t, o) => o.movedRow(t, 0, 1, ['Word', 'Count'], null), '#noacg | 12\nlive | 4'],
];

test('an edit in the table is the text somebody would have typed, in the studio and on the exported pages', async () => {
  const studio = await loadWizardModule(entryOf('studio.ts', [
    `export { listLines, listClearing } from '${src('control/listShapes.ts')}';`,
    `export { listEdits } from '${src('control/listTable.ts')}';`,
    `export { orderingOf } from '${src('control/listOrder.ts')}';`,
  ]));
  const pages = { studio: { ...studio, ordering: studio.orderingOf(true), clearing: (shape) => studio.listClearing(['A', 'B', 'C', 'D'].slice(0, shape.columns), shape.reading && { columns: [], reading: shape.reading }) } };
  // The pages carry the functions as source: as written, and as the build emits them, minified.
  const fromVite = createRequire(createRequire(path.join(root, 'package.json')).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  for (const minify of [false, true]) {
    const bundle = await rolldown({ input: src('control/fieldTablePageJs.ts'), transform: { target: 'es2017' }, logLevel: 'silent' });
    const file = `page-${minify}.mjs`;
    await bundle.write({ dir, format: 'es', minify, entryFileNames: file });
    await bundle.close();
    const context = vm.createContext({ window: { addEventListener() {} }, document: { addEventListener() {} } });
    vm.runInContext((await import(pathToFileURL(path.join(dir, file)).href)).FIELD_TABLE_PAGE_JS, context);
    const list = (shape) => ({ key: 'f0', list: { columns: ['A', 'B', 'C', 'D'].slice(0, shape.columns), reading: shape.reading } });
    pages[minify ? 'the built page' : 'the page'] = {
      listLines: context.listLines, listEdits: context.listEdits, ordering: context.plainOrdering,
      clearing: (shape) => ({ emptied: (t) => context.emptiedList(list(shape), t).f0, taken: (was, now) => context.takenList(list(shape), was, now), restored: (was, now) => context.restoredList(list(shape), was, now) }),
    };
  }
  for (const [name, { listLines, listEdits, ordering, clearing }] of Object.entries(pages)) {
    for (const [what, columns, reading, was, edit, typed] of EDITS) {
      const lines = listLines(columns, reading);
      assert.equal(lines.out(edit(listEdits(columns, true), lines.into(was), ordering, lines), was), typed, `${name}: ${what}`);
      // Shown and handed back without an edit, a list stays as it is.
      for (const text of [was, typed]) assert.equal(lines.out(lines.into(text), text), text, `${name}: ${what}, untouched`);
    }
    // Lines that read the same keep each its own text: beside an edit of another line, of one of them, and sorted.
    const alike = listLines(3, 'first');
    const [short, empty, other] = ['NAVI | 3', 'NAVI | 3 |', 'Other | 4 | 5'];
    const rows = alike.into([short, empty, other].join('\n')).split('\n');
    const out = (...now) => alike.out(now.join('\n'), [short, empty, other].join('\n')).split('\n');
    assert.deepEqual(out(rows[0], rows[1], 'Other | 6 | 5'), [short, empty, 'Other | 6 | 5'], name);
    assert.deepEqual(out('NAVI | 9 | ', rows[1], rows[2]), ['NAVI | 9', empty, other], name);
    assert.deepEqual(out(rows[2], rows[0], rows[1]), [other, short, empty], name);
    assert.deepEqual(out(rows[0], rows[1], rows[1], 'New | 1 | 2'), [short, empty, short, 'New | 1 | 2'], name);
    const poll = clearing({ columns: 2, reading: 'last' });
    const was = 'Yes | no | 10\nNo|30';
    assert.equal(poll.emptied(was), '', name);
    assert.equal(poll.restored(was, ''), was, name);
    assert.equal(poll.restored(was, 'Maybe | 2'), `${was}\nMaybe | 2`, name);
    assert.equal(poll.taken(was, ''), was, name);
    assert.equal(poll.taken(was, 'Maybe | 2'), 'Maybe | 2', name);
    const periods = clearing({ columns: 3, reading: 'first' });
    assert.equal(periods.emptied('Q1 | 24 | 19\nQ2 | 22 | 25'), 'Q1\nQ2', name);
    assert.equal(periods.restored('Q1|24|19\nQ2 | 22 | 25', 'Q1\nQ2 | 7'), 'Q1|24|19\nQ2 | 7 | 25', name);
  }
});
