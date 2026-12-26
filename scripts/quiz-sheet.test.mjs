// guards: src/control/quizSheet.ts, src/control/dataSheet.ts
//
// A quiz from a spreadsheet (issue #764): which graphics qualify, how a header row and a file
// without one read, every refusal naming its row, the values a question's cue gets, and the
// .xlsx read through the file source's own reader.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import JSZip from 'jszip';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function load(entry) {
  const bundle = await rolldown({ input: entry, platform: 'neutral', external: ['jszip'], plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const jszip = JSON.stringify(import.meta.resolve('jszip'));
  const code = output[0].code.replaceAll('from "jszip"', `from ${jszip}`).replaceAll('import("jszip")', `import(${jszip})`);
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`);
}

const { quizFields, readQuizSheet, readSheetFile, quizCueValues, sheetCueAuto, boundQuizFields, SHEET_MAX_ROWS } = await load(path.join(root, 'src/control/quizSheet.ts'));

const field = (field, title, value = '') => ({ field, ftype: 'textfield', title, value });
/** The show board's fields, as the catalog compiles them. */
const showBoard = {
  fields: [
    field('f0', 'Question', 'Which planet?'),
    field('f1', 'Answer A', 'Venus'), field('f2', 'Answer B', 'Mars'), field('f3', 'Answer C', 'Pluto'), field('f4', 'Answer D', 'Titan'),
    field('f5', 'Correct answer', 'B'), field('f6', 'Selected answer', ''), field('f7', 'Answers shown', '4'),
  ],
};
/** A fixed three-answer board with an audience result. */
const threeBoard = {
  fields: [field('f0', 'Question'), field('f1', 'Answer A'), field('f2', 'Answer B'), field('f3', 'Answer C'), field('f4', 'Correct answer'), field('f5', 'Selected answer'), field('f6', 'Audience results', '40,60')],
};
const show = quizFields(showBoard);
const three = quizFields(threeBoard);

test('a quiz board qualifies by its field titles; anything else does not', () => {
  assert.deepEqual(show, { question: 'f0', answers: ['f1', 'f2', 'f3', 'f4'], correct: 'f5', count: 'f7', clear: ['f6'] });
  assert.deepEqual(three.clear, ['f5', 'f6']);
  assert.equal(quizFields({ fields: [field('f0', 'Name'), field('f1', 'Title')] }), null);
  assert.equal(quizFields({ fields: [field('f0', 'Question'), field('f1', 'Answer A'), field('f2', 'Correct answer')] }), null, 'one answer is not a quiz');
  assert.equal(quizFields({ ...showBoard, foreign: { manifest: {} } }), null, 'an imported OGraf package plays typed data');
});

test('a header row is recognised by plain names in any order, and other columns are reported', () => {
  const sheet = readQuizSheet([
    ['#', 'correct', 'QUESTION', 'A', 'Answer B', 'answer c', 'D'],
    ['1', 'B', 'Which planet is red?', 'Venus', 'Mars', 'Pluto', 'Titan'],
    [],
    ['2', 'a', 'Largest ocean, by far?', 'Pacific', 'Atlantic', '', ''],
  ], show);
  assert.equal(sheet.ok, true);
  assert.deepEqual(sheet.ignored, ['#']);
  assert.deepEqual(sheet.questions, [
    { row: 2, question: 'Which planet is red?', answers: ['Venus', 'Mars', 'Pluto', 'Titan'], correct: 'B' },
    { row: 4, question: 'Largest ocean, by far?', answers: ['Pacific', 'Atlantic'], correct: 'A' },
  ]);
});

test('without a header each row is the question, its answers, then the correct answer last', () => {
  const sheet = readQuizSheet([
    ['Which planet is red?', 'Venus', 'Mars', 'Pluto', 'Titan', 'B'],
    ['Three answers, fixed width', 'One', 'Two', 'Three', '', 'C'],
    ['Ragged row', 'Yes', 'No', 'a'],
  ], show);
  assert.equal(sheet.ok, true);
  assert.deepEqual(sheet.questions.map((q) => [q.row, q.answers.length, q.correct]), [[1, 4, 'B'], [2, 3, 'C'], [3, 2, 'A']]);
});

test('a malformed file is refused whole, naming the row', () => {
  const refuse = (rows, fields, error) => assert.deepEqual(readQuizSheet(rows, fields), { ok: false, error });
  refuse([['Question', 'A', 'B']], show, 'The header row has no Correct column.');
  refuse([['Question', 'A', 'Correct']], show, 'The header row needs at least two answer columns, Answer A and Answer B.');
  refuse([['Question', 'A', 'B', 'Correct']], show, 'That file has no questions.');
  refuse([], show, 'That file has no questions.');
  refuse([['Question', 'A', 'B', 'Correct'], ['Q1', 'x', 'y', 'A'], ['', 'x', 'y', 'B']], show, 'Row 3 has no question.');
  refuse([['Q1', 'x', '', 'z', 'A']], show, 'Row 1 skips answer B.');
  refuse([['Q1', 'a', 'b', 'c', 'd', 'e', 'A']], show, 'Row 1 has 5 answers. This graphic shows at most 4.');
  refuse([['Q1', 'a', 'A']], show, 'Row 1 needs at least two answers.');
  refuse([['Q1', 'a', 'b', 'c', 'd', 'A']], three, 'Row 1 has 4 answers. This graphic shows 3.');
  refuse([['Q1', 'a', 'b', 'A']], three, 'Row 1 has 2 answers. This graphic shows 3.');
  refuse([['Question', 'A', 'B', 'Correct'], ['Q1', 'x', 'y', '']], show, 'Row 2 has no correct answer.');
  refuse([['Q1', 'a', 'b', 'c', 'D']], show, 'Row 1: the correct answer must be A, B or C.');
  refuse([['Q1', 'a', 'b', 'c', 'Nowhere']], show, 'Row 1: without a header row the last cell is the correct answer, as a letter A, B or C.');
  const many = Array.from({ length: SHEET_MAX_ROWS + 1 }, (_, i) => [`Q${i}`, 'a', 'b', 'A']);
  refuse(many, show, `That file has ${SHEET_MAX_ROWS + 1} questions. Import at most ${SHEET_MAX_ROWS} at a time.`);
});

test('header columns: a bare letter past the board is another column, a gap is refused at the header', () => {
  const numbered = readQuizSheet([['N', 'Question', 'A', 'B', 'C', 'Correct'], ['14', 'Q', 'x', 'y', 'z', 'C']], three);
  assert.deepEqual([numbered.ok, numbered.ignored], [true, ['N']]);
  assert.deepEqual(readQuizSheet([['Question', 'A', 'B', 'D', 'Correct'], ['Q', 'x', 'y', 'z', 'A']], show), { ok: false, error: 'The header row skips Answer C.' });
  assert.deepEqual(readQuizSheet([['Question', 'A', 'B', 'C', 'Answer E', 'Correct'], ['Q', 'x', 'y', 'z', '', 'A'], ['Q2', 'x', 'y', 'z', 'w', 'A']], three),
    { ok: false, error: 'The header row skips Answer D.' });
});

test('the correct answer: a key left out is refused, and a letter that is also another answer\'s words is refused', () => {
  // Without a header the key is the row's last filled cell, as a letter: a key left out puts an
  // answer's words there, which is refused, never read as the key.
  const noKey = 'Row 1: without a header row the last cell is the correct answer, as a letter A or B.';
  assert.deepEqual(readQuizSheet([['Capital of France?', 'Paris', 'Rome', 'Lyon', '']], show), { ok: false, error: 'Row 1: without a header row the last cell is the correct answer, as a letter A or B.' });
  assert.deepEqual(readQuizSheet([['Capital of France?', 'Paris', 'Rome', 'Paris', '']], show), { ok: false, error: noKey });
  // With a header, the words are a key too, and a letter that is also another answer's words is refused.
  const header = ['Question', 'A', 'B', 'C', 'D', 'Correct'];
  assert.deepEqual(readQuizSheet([header, ['Which vitamin?', 'D', 'K', 'C', 'A', 'A']], show), { ok: false, error: 'Row 2: "A" names answer A by its letter and answer D by its words.' });
  assert.equal(readQuizSheet([header, ['Which vitamin?', 'D', 'K', 'C', 'A', 'C']], show).questions[0].correct, 'C', 'the letter and the words agree');
  assert.equal(readQuizSheet([header, ['Capital?', 'Rome', 'Paris', '', '', 'paris']], show).questions[0].correct, 'B', 'the answer\'s own words');
});

test('rows padded to the widest, as an .xlsx is, keep each row\'s own key', () => {
  const sheet = readQuizSheet([['Q1', 'x', 'y', 'B', '', ''], ['Q2', 'a', 'b', 'c', 'd', 'D']], show);
  assert.deepEqual(sheet.questions.map((q) => [q.answers.length, q.correct]), [[2, 'B'], [4, 'D']]);
});

test('a header naming one column twice is refused, naming it', () => {
  assert.deepEqual(readQuizSheet([['Question', 'A', 'B', 'A', 'Correct'], ['Q', 'x', 'y', 'z', 'A']], show), { ok: false, error: 'The header row has A twice.' });
  assert.deepEqual(readQuizSheet([['Question', 'A', 'Answer B', 'B', 'Correct'], ['Q', 'x', 'y', 'z', 'A']], show), { ok: false, error: 'The header row has B twice.' });
  assert.deepEqual(readQuizSheet([['Question', 'A', 'B', 'Correct', 'correct answer'], ['Q', 'x', 'y', 'A', 'B']], show), { ok: false, error: 'The header row has correct answer twice.' });
});

test('a fixed board takes a four-answer header whose fourth column is empty, and refuses a row that fills it', () => {
  const header = ['Question', 'Answer A', 'Answer B', 'Answer C', 'Answer D', 'Correct'];
  assert.equal(readQuizSheet([header, ['Q1', 'a', 'b', 'c', '', 'C']], three).ok, true);
  assert.deepEqual(readQuizSheet([header, ['Q1', 'a', 'b', 'c', '', 'C'], ['Q2', 'a', 'b', 'c', 'd', 'C']], three), { ok: false, error: 'Row 3 has 4 answers. This graphic shows 3.' });
});

test('a question\'s values: the graphic\'s defaults, its answers, the count, and the pick and audience cleared', () => {
  const defaults = { f0: 'd', f1: 'd', f2: 'd', f3: 'd', f4: 'd', f5: 'B', f6: 'C', f7: '4' };
  assert.deepEqual(quizCueValues(defaults, show, { row: 2, question: 'Q', answers: ['x', 'y'], correct: 'B' }),
    { f0: 'Q', f1: 'x', f2: 'y', f3: '', f4: '', f5: 'B', f6: '', f7: '2' });
  const fixed = quizCueValues({ f6: '40,60' }, three, { row: 1, question: 'Q', answers: ['a', 'b', 'c'], correct: 'C' });
  assert.equal(fixed.f6, '');
  assert.equal('f7' in fixed, false);
});

test('a Duration column gives seconds on air, an empty cell gives none, and anything else is refused by row', () => {
  const header = ['Question', 'A', 'B', 'Correct', 'duration'];
  const read = (cell) => readQuizSheet([header, ['Q1', 'x', 'y', 'A', cell]], show);
  const seconds = (cell) => read(cell).questions[0].duration;
  assert.deepEqual(['20', '7.5', '7,5', '30 s', '30S'].map(seconds), [20, 7.5, 7.5, 30, 30]);
  assert.equal('duration' in read('').questions[0], false);
  assert.deepEqual(read('20').ignored, []);
  for (const cell of ['0:30', '0', '-5', '86401', 'long', '1e2', '1,200', '1.200']) {
    assert.deepEqual(read(cell), { ok: false, error: 'Row 2: Duration must be seconds, from 0.5 to 86400.' }, cell);
  }
  assert.deepEqual(readQuizSheet([[...header, 'Duration'], ['Q1', 'x', 'y', 'A', '5', '6']], show), { ok: false, error: 'The header row has Duration twice.' });
});

test('a question\'s timing: its Duration over the cue\'s own length, keeping what the cue does then', () => {
  const q = { row: 2, question: 'Q', answers: ['x', 'y'], correct: 'A' };
  assert.deepEqual(sheetCueAuto(undefined, { ...q, duration: 20 }), { after: 20, then: 'out' });
  assert.deepEqual(sheetCueAuto({ after: 8, then: 'next' }, { ...q, duration: 20 }), { after: 20, then: 'next' });
  assert.deepEqual(sheetCueAuto({ after: 8, then: 'next' }, q), { after: 8, then: 'next' });
  assert.equal(sheetCueAuto(undefined, q), undefined);
});

test('a field bound to production data is named, so the import can refuse', () => {
  assert.deepEqual(boundQuizFields(show, { f0: 'quiz.question', f9: 'x' }), ['f0']);
  assert.deepEqual(boundQuizFields(show, undefined), []);
});

const asFile = (name, data) => ({
  name,
  size: typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength,
  arrayBuffer: async () => (typeof data === 'string' ? new TextEncoder().encode(data).buffer : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)),
});

test('files: a CSV with Excel\'s BOM and semicolons, an .xlsx, and what is refused', async () => {
  const csv = await readSheetFile(asFile('quiz.csv', '﻿Question;A;B;Correct\r\n"Comma, inside?";Yes;No;A\r\n'));
  assert.deepEqual(csv, { ok: true, rows: [['Question', 'A', 'B', 'Correct'], ['Comma, inside?', 'Yes', 'No', 'A']] });
  assert.equal(readQuizSheet(csv.rows, show).ok, true);

  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Quiz" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file('xl/sharedStrings.xml', '<sst><si><t>Question</t></si><si><t>Correct</t></si><si><r><t>Rich </t></r><r><t>&amp; plain</t></r></si></sst>');
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>A</t></is></c><c r="C1" t="inlineStr"><is><t>B</t></is></c><c r="D1" t="s"><v>1</v></c></row>'
    + '<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>1990</v></c><c r="C3"><v>2000</v></c><c r="D3" t="inlineStr"><is><t>b</t></is></c></row>'
    + '</sheetData></worksheet>');
  const xlsx = await readSheetFile(asFile('quiz.xlsx', await zip.generateAsync({ type: 'uint8array' })));
  assert.equal(xlsx.ok, true);
  const sheet = readQuizSheet(xlsx.rows, show);
  assert.deepEqual(sheet.questions, [{ row: 3, question: 'Rich & plain', answers: ['1990', '2000'], correct: 'B' }]);

  // Excel's plain CSV is Windows-1252, and a file cut inside a letter is refused (issue #4059).
  assert.deepEqual((await readSheetFile(asFile('w.csv', new Uint8Array(Buffer.from('Name\nJärvinen\n', 'latin1'))))).rows, [['Name'], ['Järvinen']]);
  assert.match((await readSheetFile(asFile('cut.csv', new TextEncoder().encode('Miljä').slice(0, -1)))).error, /middle of a letter/);
  // An error cell is empty and named.
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1" t="e"><v>#N/A</v></c></row></sheetData></worksheet>');
  assert.deepEqual(await readSheetFile(asFile('quiz.xlsx', await zip.generateAsync({ type: 'uint8array' }))),
    { ok: true, rows: [['1']], noValue: [{ row: 0, col: 1, why: '#N/A' }], note: 'No value in B1 (#N/A), read as empty.' });

  assert.deepEqual(await readSheetFile(asFile('quiz.csv', '1,#N/A\n')), { ok: true, rows: [['1', '']], noValue: [{ row: 0, col: 1, why: '#N/A' }], note: 'No value in B1 (#N/A), read as empty.' });
  // A key lost to an error is no key: the last answer, itself a letter, never takes its place.
  const lost = await readSheetFile(asFile('quiz.csv', 'Which blood type?;AB;0;A;#N/A\n'));
  assert.deepEqual(readQuizSheet(lost.rows, show, lost.noValue), { ok: false, error: 'Row 1 has no correct answer.' });

  assert.deepEqual(await readSheetFile(asFile('quiz.xls', 'x')), { ok: false, error: 'Choose a CSV or Excel (.xlsx) file.' });
  assert.equal((await readSheetFile(asFile('quiz.xlsx', 'not a zip'))).ok, false);
  assert.deepEqual(await readSheetFile({ ...asFile('gone.csv', 'x'), arrayBuffer: async () => { throw new Error('NotFoundError'); } }),
    { ok: false, error: 'That file could not be read. Save it again as .xlsx or CSV.' });
  assert.deepEqual(await readSheetFile({ ...asFile('big.csv', 'x'), size: 2_000_000 }), { ok: false, error: 'That file is larger than 1 MB.' });
});

test('the check of a graphic\'s sheet clears a cell that a formula empties on purpose, below one that failed', async () => {
  const { checkGraphicSheet } = await load(path.join(root, 'src/control/dataSheet.ts'));
  const template = { type: 'lower-third', js: '', html: '', fields: [field('f0', 'Name', 'Ann'), field('f1', 'Role', 'Host')] };
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  const text = (at, t) => `<c r="${at}" t="inlineStr"><is><t>${t}</t></is></c>`;
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>'
    + `<row r="1">${text('A1', 'Field ID')}${text('B1', 'Label')}${text('C1', 'Value')}</row>`
    + `<row r="2">${text('A2', 'f0')}${text('B2', 'Name')}<c r="C2" t="e"><f>X()</f><v>#N/A</v></c></row>`
    + `<row r="3">${text('A3', 'f1')}${text('B3', 'Role')}<c r="C3" t="str"><f>""</f><v></v></c></row>`
    + '</sheetData></worksheet>');
  const check = await checkGraphicSheet(template, asFile('s.xlsx', await zip.generateAsync({ type: 'uint8array' })));
  assert.deepEqual([check.fields.map((f) => [f.field, f.value]), check.missing], [[['f1', '']], ['Name']]);
});

test('the check reads the sheet of a workbook that gives the graphic the most, or the one asked for', async () => {
  const { checkGraphicSheet } = await load(path.join(root, 'src/control/dataSheet.ts'));
  const template = { type: 'lower-third', js: '', html: '', fields: [field('f0', 'Name', 'Ann'), field('f1', 'Role', 'Host')] };
  const { readFileSync } = await import('node:fs');
  const cup = asFile('cup.xlsx', readFileSync(path.join(root, 'packs/duel-cup/cup-sheet-example.xlsx')));
  const card = { ...template, fields: [field('f0', 'Event name', ''), field('f1', 'Caster 1', '')] };
  const read = await checkGraphicSheet(card, cup);
  assert.notEqual(read.workbook.sheet, read.workbook.sheets[0], 'the instructions were read');
  assert.ok(read.fields.length > 0);
  const asked = await checkGraphicSheet(card, cup, read.workbook.sheets[0]);
  assert.deepEqual([asked.workbook.sheet, asked.fields], [read.workbook.sheets[0], []]);
  assert.equal((await checkGraphicSheet(card, cup, 'Gone')).ok, false);
});
