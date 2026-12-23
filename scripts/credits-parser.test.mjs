// guards: src/templates/endCredits/shared.ts
//
// Self-tests for the end-credits text format - the one field an operator pastes a whole
// credit list into (src/templates/endCredits/shared.ts, docs/END_CREDITS.md).
//
// The parser is authored INSIDE a template literal, so every backslash in it is doubled and a
// rule that reads correctly in the .ts file can still ship broken. These tests therefore read
// the source, cut the parser block out, undo the one escape a template literal applies, and
// run the result - which is character-for-character the JavaScript a generated template ships.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(path.join(projectRoot, 'src/templates/endCredits/shared.ts'), 'utf8');

// The parser lives in the exported CREDITS_PARSER_JS literal (shared by the catalog rolls and the
// imported-SVG credits roll), so the block runs from its first statement to the literal's end.
const start = source.indexOf('var ROLE_LABEL_MAX');
const end = source.indexOf('`;', start);
assert.ok(start > 0 && end > start, 'parser block not found in shared.ts');
const block = source.slice(start, end);
// The block is plain text inside a template literal: no interpolation, no backticks, and `\\`
// standing for the single backslash the emitted file gets. Anything else means this extraction
// has drifted from what it is reading, and a silently wrong test is worse than no test.
assert.ok(!block.includes('${') && !block.includes('`'), 'parser block is no longer plain text');

const { parseCredits, parseCreditItems, creditGroupRows } = new Function(
  'escapeHtml',
  `${block.replace(/\\\\/g, '\\')}\nreturn { parseCredits: parseCredits, parseCreditItems: parseCreditItems, creditGroupRows: creditGroupRows };`,
)((s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'));

/** The entries of a single-section list, which is what most of these cases are. */
function only(text) {
  const sections = parseCredits(text);
  assert.equal(sections.length, 1, `expected one section, got ${sections.length}`);
  return sections[0];
}

test('a role ending in a colon collects every name beneath it', () => {
  assert.deepEqual(only('Camera:\nJonas Berg\nLena Fors\nPetri Salo'), [
    { type: 'group', role: 'Camera', names: ['Jonas Berg', 'Lena Fors', 'Petri Salo'] },
  ]);
});

test('a semicolon is read exactly as a colon is', () => {
  assert.deepEqual(only('Camera;\nJonas Berg'), [
    { type: 'group', role: 'Camera', names: ['Jonas Berg'] },
  ]);
});

test('the inline form is the same rule with the name on the same line', () => {
  assert.deepEqual(only('Director: Alex Rivera'), [
    { type: 'group', role: 'Director', names: ['Alex Rivera'] },
  ]);
});

test('the next role closes the one above it', () => {
  assert.deepEqual(only('Director:\nAlex Rivera\nProducer:\nSam Chen'), [
    { type: 'group', role: 'Director', names: ['Alex Rivera'] },
    { type: 'group', role: 'Producer', names: ['Sam Chen'] },
  ]);
});

test('a tab separates role from name - what a Google Doc table pastes as', () => {
  assert.deepEqual(only('Director\tAlex Rivera'), [
    { type: 'group', role: 'Director', names: ['Alex Rivera'] },
  ]);
});

test('the original pipe form still parses', () => {
  assert.deepEqual(only('Director | Alex Rivera'), [
    { type: 'group', role: 'Director', names: ['Alex Rivera'] },
  ]);
});

test('a hash line is a department heading and closes the role above it', () => {
  assert.deepEqual(only('Camera:\nJonas Berg\n# POST\nEditor: Sam Chen'), [
    { type: 'group', role: 'Camera', names: ['Jonas Berg'] },
    { type: 'heading', text: 'POST' },
    { type: 'group', role: 'Editor', names: ['Sam Chen'] },
  ]);
});

test('a blank line starts a new section and closes the open role', () => {
  const sections = parseCredits('Camera:\nJonas Berg\n\nSam Chen');
  assert.equal(sections.length, 2);
  assert.deepEqual(sections[0], [{ type: 'group', role: 'Camera', names: ['Jonas Berg'] }]);
  assert.deepEqual(sections[1], [{ type: 'entry', text: 'Sam Chen' }]);
});

test('a list pasted with no marks at all still reads - the floor', () => {
  assert.deepEqual(only('Anna Lind\nBengt Ohlsson\nCecilia Ruiz'), [
    { type: 'entry', text: 'Anna Lind' },
    { type: 'entry', text: 'Bengt Ohlsson' },
    { type: 'entry', text: 'Cecilia Ruiz' },
  ]);
});

// A production's own text file: roles in capitals, names beneath, no colons anywhere.
test('capitals mark a role in a list that marks roles no other way', () => {
  const sections = parseCredits('A-HOST\nAnna Perret\n\nKRAN & ROBOTKAMEROR\nJonas Stenholm\n\nGÄSTER\nOlivia Aminoff\nFilip Sahlstedt\n\n2026');
  assert.deepEqual(sections, [
    [{ type: 'group', role: 'A-HOST', names: ['Anna Perret'] }],
    [{ type: 'group', role: 'KRAN &amp; ROBOTKAMEROR', names: ['Jonas Stenholm'] }],
    [{ type: 'group', role: 'GÄSTER', names: ['Olivia Aminoff', 'Filip Sahlstedt'] }],
    [{ type: 'entry', text: '2026' }],
  ]);
});

test('capitals mean nothing in a list that uses colons', () => {
  assert.deepEqual(only('Music:\nABBA\nProducer:\nSam Chen'), [
    { type: 'group', role: 'Music', names: ['ABBA'] },
    { type: 'group', role: 'Producer', names: ['Sam Chen'] },
  ]);
});

test('a capitals role follows straight on from the names of the one above', () => {
  assert.deepEqual(only('CAMERA\nJonas Berg\nSOUND\nLena Fors'), [
    { type: 'group', role: 'CAMERA', names: ['Jonas Berg'] },
    { type: 'group', role: 'SOUND', names: ['Lena Fors'] },
  ]);
});

// The bug the marked-heading rule exists to kill: nearly every credit roll ends on a sentence,
// and while headings were promoted by POSITION that sentence was set in accent caps.
test('the sentence a roll ends on is a plain line, not a heading', () => {
  const thanks = 'Special thanks to everyone who made this show possible';
  assert.deepEqual(only(thanks), [{ type: 'entry', text: thanks }]);
});

test('a sentence that happens to contain a colon is not a job title', () => {
  const long = 'And now the moment every one of us has been waiting for: the credits';
  assert.deepEqual(only(`Camera:\nJonas Berg\n${long}`), [
    { type: 'group', role: 'Camera', names: ['Jonas Berg', long] },
  ]);
});

test('a name keeps a colon that arrives after the role mark', () => {
  assert.deepEqual(only('Music: Theme: A Long Way Home'), [
    { type: 'group', role: 'Music', names: ['Theme: A Long Way Home'] },
  ]);
});

test('a line that is only a colon is not a role', () => {
  assert.deepEqual(only(':'), [{ type: 'entry', text: ':' }]);
});

test('every value is escaped on the way out of the parser', () => {
  assert.deepEqual(only('Camera <b>:\n<script>alert(1)</script>'), [
    {
      type: 'group',
      role: 'Camera &lt;b&gt;',
      names: ['&lt;script&gt;alert(1)&lt;/script&gt;'],
    },
  ]);
});

test('trailing whitespace from a paste does not hide the role mark', () => {
  assert.deepEqual(only('  Camera:  \n  Jonas Berg  '), [
    { type: 'group', role: 'Camera', names: ['Jonas Berg'] },
  ]);
});

test('creditGroupRows says a group in the original row vocabulary', () => {
  assert.deepEqual(
    creditGroupRows({ type: 'group', role: 'Camera', names: ['Jonas', 'Lena'] }),
    [
      { type: 'credit', role: 'Camera', name: 'Jonas' },
      { type: 'entry', text: 'Lena' },
    ],
  );
  assert.deepEqual(
    creditGroupRows({ type: 'group', role: 'Camera', names: [] }),
    [{ type: 'heading', text: 'Camera' }],
  );
});

test("commas separate a role's names, inline or on their own line, but never a loose line", () => {
  assert.deepEqual(only('Camera: Kim Park, Jo Berg\nLena Fors, Petri Salo'), [
    { type: 'group', role: 'Camera', names: ['Kim Park', 'Jo Berg', 'Lena Fors', 'Petri Salo'] },
  ]);
  assert.deepEqual(only('Sound\tAri Moss, Robin Vale'), [
    { type: 'group', role: 'Sound', names: ['Ari Moss', 'Robin Vale'] },
  ]);
  assert.deepEqual(only('Special thanks to everyone, near and far'), [
    { type: 'entry', text: 'Special thanks to everyone, near and far' },
  ]);
});

test("a schedule's item keeps its commas: the text after its time is one slot", () => {
  assert.deepEqual(parseCreditItems('13:00 | Lunch, foyer\nCoffee, tea and cake\n14:00\tPanel: Kim, Jo'), [[
    { type: 'group', role: '13:00', names: ['Lunch, foyer', 'Coffee, tea and cake'] },
    { type: 'group', role: '14:00', names: ['Panel: Kim, Jo'] },
  ]]);
  // A time with its item on the next line is still one slot, never an empty one.
  assert.deepEqual(parseCreditItems('13:00 |\nLunch'), [[{ type: 'group', role: '13:00', names: ['Lunch'] }]]);
  // The same line read as credits splits at the comma, which is what a credit list wants.
  assert.deepEqual(only('13:00 | Lunch, foyer'), [{ type: 'group', role: '13:00', names: ['Lunch', 'foyer'] }]);
});

test("a schedule's leading time is the time whole, typed with or without a separator (#2963)", () => {
  const slot = (role, name) => ({ type: 'group', role, names: [name] });
  assert.deepEqual(parseCreditItems('13:00 Lunch\n9:30 Doors open\n13.00 Panel: Kim, Jo\n14:00'), [[
    slot('13:00', 'Lunch'),
    slot('9:30', 'Doors open'),
    slot('13.00', 'Panel: Kim, Jo'),
    { type: 'group', role: '14:00', names: [] },
  ]]);
  // On the 12-hour clock its AM or PM belongs to the time, however it is written (#4008).
  for (const time of ['8:14 PM', '8:14PM', '08.14 am', '12:00 p.m.', '8:14 p.m', '8:14 a. m.', '8:14\u202fPM', '8:14\u00a0PM']) {
    for (const mark of [' | ', '|', '\t', ' ']) assert.deepEqual(parseCreditItems(`${time}${mark}Lunch`), [[slot(time, 'Lunch')]], time + mark);
    assert.deepEqual(parseCreditItems(time), [[{ type: 'group', role: time, names: [] }]]);
  }
  // Words that only start like it stay in the item, and a 24-hour time takes none.
  assert.deepEqual(parseCreditItems('8:14 AMA awards\n9:00 Am Rhein\n8:14\tPM briefing\n13:00 PM briefing'), [[
    slot('8:14', 'AMA awards'),
    slot('9:00', 'Am Rhein'),
    slot('8:14', 'PM briefing'),
    slot('13:00', 'PM briefing'),
  ]]);
  // A further separator inside the item is kept, a tab pasted out of a table reading as a pipe.
  assert.deepEqual(parseCreditItems('13:00 | Lunch | foyer\n14:00\tPanel\tRoom 2\n15:00 Talk | Hall\n16:00|Close'), [[
    slot('13:00', 'Lunch | foyer'),
    slot('14:00', 'Panel | Room 2'),
    slot('15:00', 'Talk | Hall'),
    slot('16:00', 'Close'),
  ]]);
  // A time line is a marked role, so a capitals line in a schedule stays an item.
  assert.deepEqual(parseCreditItems('13.00 Lunch\nKEYNOTE'), [[{ type: 'group', role: '13.00', names: ['Lunch', 'KEYNOTE'] }]]);
  // Credit lists keep their own reading: the colon still ends a role there.
  assert.deepEqual(only('13:00 Lunch'), [{ type: 'group', role: '13', names: ['00 Lunch'] }]);
  assert.deepEqual(only('Camera	Kim	Jo'), [{ type: 'group', role: 'Camera', names: ['Kim Jo'] }]);
});
