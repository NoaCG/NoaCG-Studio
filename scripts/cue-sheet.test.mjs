// guards: src/control/cueSheet.ts, src/control/sheetCues.ts, src/control/quizSheet.ts
//
// Cues from a spreadsheet for graphics other than quiz boards (issue #764): which fields a file can
// fill, columns matched by title, the optional Duration, what each kind of field takes, and every
// refusal naming its row.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jszip = JSON.stringify(import.meta.resolve('jszip'));
async function load(entry) {
  const bundle = await rolldown({ input: path.join(root, entry), platform: 'neutral', external: ['jszip'], plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const code = output[0].code.replaceAll('from "jszip"', `from ${jszip}`).replaceAll('import("jszip")', `import(${jszip})`);
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`);
}
const { readCueSheet, sheetFields } = await load('src/control/cueSheet.ts');
const { deliveredSheetCues, readGraphicSheet, withNote } = await load('src/control/sheetCues.ts');

const field = (field, title, ftype = 'textfield', more = {}) => ({ field, ftype, title, value: '', ...more });
const guest = sheetFields({ fields: [field('f0', 'Name'), field('f1', 'Title'), field('f9', 'Seconds', 'hidden')] });
const refused = (rows, error, fields = guest, images) => assert.deepEqual(readCueSheet(rows, fields, images), { ok: false, error });

test('a file fills the fields the operator edits, and an imported OGraf package has none', () => {
  assert.deepEqual(guest.map((d) => d.key), ['f0', 'f1']);
  assert.deepEqual(sheetFields({ fields: [field('f0', 'Name')], foreign: {} }), []);
});

test('one cue per row, columns matched by title in any order and case, blank rows skipped, the rest reported', () => {
  assert.deepEqual(readCueSheet([['Table', ' NAME', 'title', 'Duration', ''], ['4', 'Anna Berg', 'Host', '8', 'x'], [], ['5', 'Bo Lind', '', '']], guest), {
    ok: true,
    cues: [
      { row: 2, label: 'Anna Berg', values: { f0: 'Anna Berg', f1: 'Host' }, duration: 8 },
      { row: 4, label: 'Bo Lind', values: { f0: 'Bo Lind', f1: '' } },
    ],
    ignored: ['Table'],
  });
  // A field with no column is not in the values, so the cue's own stays.
  assert.deepEqual(readCueSheet([['Name'], ['Anna']], guest).cues[0].values, { f0: 'Anna' });
});

test('a graphic with its own Duration field takes the column as that field', () => {
  const [cue] = readCueSheet([['Title', 'Duration'], ['Piece', '9:24']], sheetFields({ fields: [field('f0', 'Title'), field('f1', 'Duration')] })).cues;
  assert.deepEqual(cue, { row: 2, label: 'Piece', values: { f0: 'Piece', f1: '9:24' } });
});

test('each kind of field takes a cell in its own form, and a colour, choice or switch left empty keeps the cue\'s', () => {
  const fields = sheetFields({ fields: [
    field('n', 'Score', 'number'), field('c', 'Colour', 'color'), field('t', 'Live', 'checkbox'), field('p', 'Photo', 'filelist'),
    field('s', 'Side', 'dropdown', { items: [{ text: 'On the left', value: 'left' }, { text: 'Right', value: 'right' }] }),
    field('l', 'Items', 'textarea'), field('x', 'Line'),
  ] });
  const head = ['Score', 'Colour', 'Live', 'Photo', 'Side', 'Items', 'Line'];
  const read = (...row) => readCueSheet([head, row], fields, ['images/anna.png']).cues[0].values;
  assert.deepEqual(read('3', '#ff0000', 'TRUE', 'anna.png', 'on the LEFT', 'a\nb', 'one\r\ntwo'),
    { n: '3', c: '#ff0000', t: '1', p: 'images/anna.png', s: 'left', l: 'a\nb', x: 'one two' });
  assert.deepEqual(read('', '', '', '', '', '', 'only'), { n: '', p: '', l: '', x: 'only' });
  assert.equal(read('', '', '', 'https://example.com/a.png', '', '', '').p, 'https://example.com/a.png');
  const bad = (row, error) => refused([head, row], error, fields, ['images/anna.png']);
  bad(['many'], 'Row 2: Score cannot be "many".');
  bad(['', '', 'maybe'], 'Row 2: Live cannot be "maybe".');
  bad(['', '', '', 'bo.png'], 'Row 2: Photo cannot be "bo.png".');
  assert.equal(read('', 'ff0000').c, '#ff0000');
  bad(['', 'banana'], 'Row 2: Colour cannot be "banana".');
  // Two pictures of one file name: the full path says which, the name alone is refused.
  const logos = ['images/home/logo.png', 'images/away/logo.png'];
  refused([head, ['', '', '', 'logo.png']], 'Row 2: Photo cannot be "logo.png".', fields, logos);
  assert.equal(readCueSheet([head, ['', '', '', logos[1]]], fields, logos).cues[0].values.p, logos[1]);
  bad(['', '', '', '', 'Up'], 'Row 2: Side cannot be "Up".');
});

test('a file that does not fit is refused whole, naming what is wrong', () => {
  refused([], 'That file has no rows.');
  refused([['Anna Berg', 'Host'], ['Bo Lind', 'Chef']], "The first row must name columns after this graphic's fields: Name, Title.");
  refused([['Name'], ['Anna']], 'This graphic has 2 fields named Name, so a column cannot fill just one. Rename them first.',
    sheetFields({ fields: [field('f0', 'Name'), field('f1', 'Name')] }));
  refused([['Name', 'Title']], 'That file has no rows under its header.');
  refused([['Name', 'Title', 'name'], ['a', 'b', 'c']], 'The header row has name twice.');
  refused([['Name', 'Duration', 'Duration'], ['a', '1', '2']], 'The header row has Duration twice.');
  refused([['Name', 'Table'], ['Anna', '1'], ['', '2']], 'Row 3 has nothing for this graphic.');
  refused([['Name', 'Duration'], ['Anna', '0:30']], 'Row 2: Duration must be seconds, from 0.5 to 86400.');
  refused([['Name'], ...Array.from({ length: 201 }, (_, i) => [`Guest ${i}`])], 'That file has 201 rows. Import at most 200 at a time.');
});

test('a delivery takes a quiz as questions and anything else by its columns, and refuses a timing the caller would drop', async () => {
  const deliver = (fields, text, name = 'show.csv', timed) => deliveredSheetCues({ fields, assets: [] }, new File([text], name), timed);
  const strap = [field('f0', 'Name'), field('f1', 'Title')];
  assert.deepEqual(await deliver(strap, 'Name;Phone\nAnna;123\nBo;456'), {
    ok: true, cues: [{ label: 'Anna', values: { f0: 'Anna' } }, { label: 'Bo', values: { f0: 'Bo' } }], ignored: ['Phone'],
  });
  const quiz = [field('q', 'Question'), field('a', 'Answer A'), field('b', 'Answer B'), field('c', 'Correct answer'), field('s', 'Selected answer')];
  assert.deepEqual((await deliver(quiz, 'Question,A,B,Correct\nBigger?,Sun,Moon,A')).cues, [
    { label: '1. Bigger?', values: { q: 'Bigger?', a: 'Sun', b: 'Moon', c: 'A', s: '' } },
  ]);
  // The door refuses a label over 120 characters; the value stays whole.
  const long = 'x'.repeat(130);
  const [cue] = (await deliver(strap, `Name\n${long}`)).cues;
  assert.deepEqual([cue.label.length, cue.values.f0], [120, long]);
  const [emoji] = (await deliver(strap, `Name\n${'x'.repeat(118)}🎉🎉`)).cues;
  assert.equal(emoji.label, `${'x'.repeat(118)}…`);
  // An empty Duration column loses nothing; a filled one would.
  assert.equal((await deliver(strap, 'Name,Duration\nAnna,')).ok, true);
  assert.match((await deliver(strap, 'Name,Duration\nAnna,8')).error, /cannot set Duration/);
  assert.deepEqual((await deliver(strap, 'Name,Duration\nAnna,8\nBo,', 'show.csv', true)).cues, [
    { label: 'Anna', values: { f0: 'Anna' }, duration: 8 }, { label: 'Bo', values: { f0: 'Bo' } },
  ]);
  assert.match((await deliver([], 'Name\nAnna')).error, /no fields/);
  // What the file could not give is said with the cues, and with a refusal it may have caused.
  assert.equal(withNote({ ok: true, cues: [], ignored: [] }, 'No value in B2.').note, 'No value in B2.');
  assert.equal(withNote({ ok: false, error: 'Row 2 has no question.' }, 'No value in B2.').error, 'Row 2 has no question. No value in B2.');
  assert.match((await deliver(strap, 'Name\nAnna', 'show.ods')).error, /CSV or Excel/);
});

// Issue #4171: the board of a quiz drawn elsewhere, with a Round of its own.
// Its table names the answer key's field as the quiz recipe itself does, with and without rows drawn.
const { quizRecipe } = await load('src/templates/behaviours/quiz.ts');
const quizTable = (rows) => `var NOACG_BEHAVIOUR = ${JSON.stringify({
  version: 1, recipe: 'quiz', fields: { correctAnswer: 'f5' }, paint: [],
  kinds: { f5: quizRecipe.fields({ rows: ['A', 'B', 'C'], options: {}, bound: () => rows }).find((f) => f.key === 'correctAnswer').spec },
})};`;
const quizBoard = (js, more = []) => ({
  fields: [field('f0', 'Question'), ...['A', 'B', 'C'].map((k, i) => field(`f${i + 1}`, `Answer ${k}`)), field('f5', 'Correct answer'), field('f6', 'Selected answer'), field('f7', 'Round'), ...more],
  assets: [],
  js,
});
const QUIZ_HEAD = ['Round', 'Question', 'A', 'B', 'C', 'Correct', 'Notes'];

test('an imported quiz board with answer rows takes from two answers up to its own number', () => {
  const rows = [QUIZ_HEAD, ['ROUND 1', 'Which?', 'x', 'y', 'z', 'C', ''], ['ROUND 2', 'True or false?', 'True', 'False', '', 'A', 'n']];
  const read = readGraphicSheet(rows, quizBoard(quizTable(true)));
  assert.equal(read.ok, true, read.error);
  assert.deepEqual(read.cues.map((c) => c.values), [
    { f0: 'Which?', f1: 'x', f2: 'y', f3: 'z', f5: 'C', f6: '', f7: 'ROUND 1' },
    { f0: 'True or false?', f1: 'True', f2: 'False', f3: '', f5: 'A', f6: '', f7: 'ROUND 2' },
  ]);
  assert.deepEqual(read.ignored, ['Notes']);
  // Its plates stay up without their answers, so a short question would air empty plates.
  assert.deepEqual(readGraphicSheet(rows, quizBoard(quizTable(false))), { ok: false, error: 'Row 3 has 2 answers. This graphic shows 3.' });
  assert.deepEqual(readGraphicSheet(rows, quizBoard('')), { ok: false, error: 'Row 3 has 2 answers. This graphic shows 3.' });
  assert.deepEqual(readGraphicSheet([QUIZ_HEAD, ['', 'Which?', 'x', '', '', 'A']], quizBoard(quizTable(true))), { ok: false, error: 'Row 2 needs at least two answers.' });
});

// Issue #4623. That every built-in quiz carries the function is held in e2e/quiz-show.spec.ts.
test('a built-in quiz that draws nothing for an answer with no text takes fewer answers, and one saved before that does not', () => {
  const rows = [QUIZ_HEAD, ['', 'True or false?', 'True', 'False', '', 'A', '']];
  const read = readGraphicSheet(rows, quizBoard('function applyEmptyAnswers() {\n}\n'));
  assert.equal(read.ok, true, read.error);
  assert.deepEqual([read.cues[0].values.f2, read.cues[0].values.f3, read.cues[0].values.f5], ['False', '', 'A']);
  assert.deepEqual(readGraphicSheet([QUIZ_HEAD, ['', 'Which?', 'x', 'y', '', 'C', '']], quizBoard('function applyEmptyAnswers() {\n}\n')), { ok: false, error: 'Row 2: the correct answer must be A or B.' });
  assert.deepEqual(readGraphicSheet(rows, quizBoard('function revealAnswer() {\n}\n')), { ok: false, error: 'Row 2 has 2 answers. This graphic shows 3.' });
});

test('a quiz board\'s other fields: an empty cell empties the text, and a column that cannot fill one field never does', () => {
  const rows = [QUIZ_HEAD, ['', 'Which?', 'x', 'y', 'z', 'C']];
  assert.equal(readGraphicSheet(rows, quizBoard('')).cues[0].values.f7, '');
  const two = readGraphicSheet(rows, quizBoard('', [field('f8', 'round')]));
  assert.deepEqual([two.ignored, 'f7' in two.cues[0].values], [['Round', 'Notes'], false]);
  assert.deepEqual(readGraphicSheet([['round', ...QUIZ_HEAD], ['', ...rows[1]]], quizBoard('')), { ok: false, error: 'The header row has Round twice.' });
  // The pick starts empty whatever the file says: a question never comes up already answered.
  const picked = readGraphicSheet([['Selected answer', ...QUIZ_HEAD], ['A', ...rows[1]]], quizBoard(''));
  assert.deepEqual([picked.cues[0].values.f6, picked.ignored], ['', ['Selected answer', 'Notes']]);
  const seconds = quizBoard('', [field('f8', 'Prize', 'number')]);
  assert.deepEqual(readGraphicSheet([[...QUIZ_HEAD, 'Prize'], [...rows[1], '', 'much']], seconds), { ok: false, error: 'Row 2: Prize cannot be "much".' });
});
