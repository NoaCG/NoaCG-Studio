// guards: src/validation/stressValues.ts, src/validation/runtimeBench.ts, src/bridge/bridgeApi.ts
//
// One source for the stress values (#3086). `noacg validate`'s bench-stress pass and the stress
// frame (`noacg screenshot --state stress`) read the same data, so a frame that looks clean is
// the frame the gate judged. The bench used to put a 60-character name in the FIRST text field
// whatever its title: a scorebug whose first field is a three-letter tag failed bench-stress over
// a value that cannot occur, and its second name field was only doubled.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { benchValues, defaultData, leadStressData, stressData } from '../src/validation/stressValues.ts';

const template = (fields) => ({ fields });
const scorebug = template([
  { field: 'f0', ftype: 'textfield', title: 'Team tag', value: 'HOM' },
  { field: 'f1', ftype: 'textfield', title: 'Player name', value: 'Alex' },
  { field: 'f2', ftype: 'textfield', title: 'Away team', value: 'AWAY' },
  { field: 'f3', ftype: 'number', title: 'Score', value: '0' },
  { field: 'f4', ftype: 'button', title: 'Go', value: '' },
]);

test('a tag first and a name second: the long name goes in the name, never the tag', () => {
  const v = benchValues(scorebug, 'stress');
  assert.equal(v.f0, 'HOM HOM');
  assert.equal(v.f1, 'Alexandra Konstantopoulos-Vandermeulen');
  // A short all-caps name gets the long one in its own case.
  assert.equal(v.f2, 'BORUSSIA MÖNCHENGLADBACH');
  assert.equal(v.f3, '188');
});

test('the bench and the stress frame stress with the same values', () => {
  assert.deepEqual(benchValues(scorebug, 'stress'), stressData(scorebug));
});

test('both doors take the recipe from this module, not a copy of their own', () => {
  const bench = readFileSync(new URL('../src/validation/runtimeBench.ts', import.meta.url), 'utf8');
  const bridge = readFileSync(new URL('../src/bridge/bridgeApi.ts', import.meta.url), 'utf8');
  assert.match(bench, /benchValues\(template, 'stress'\)/);
  assert.match(bridge, /\bstressData\b[^;]*from '\.\.\/validation\/stressValues'/);
  assert.doesNotMatch(bridge, /function stressData/);
});

test('a non-name field is doubled, a number gains a digit, a list shows its longest option', () => {
  const v = stressData(template([
    { field: 'h', ftype: 'textfield', title: 'Headline', value: 'Breaking' },
    { field: 'n', ftype: 'number', title: 'Raised', value: '124213' },
    { field: 'l', ftype: 'textarea', title: 'Names', value: '# Cast\nOne\n\nTwo' },
    { field: 'e', ftype: 'textarea', title: 'Rows', value: '' },
    { field: 'd', ftype: 'dropdown', title: 'Answers shown', value: '2', items: [{ text: '2', value: '2' }, { text: '4', value: '4' }] },
  ]));
  assert.deepEqual(v, {
    h: 'Breaking Breaking',
    n: '1888888',
    l: '# Cast Cast\nOne One\n\nTwo Two',
    e: 'Stress line one\nStress line two\nStress line three',
    d: '4',
  });
});

test('the other bench passes keep their values; controls are left out of the frame data', () => {
  assert.deepEqual(benchValues(scorebug, 'marker').f0, 'Bench f0 marker');
  assert.equal(benchValues(scorebug, 'default').f3, '0');
  assert.equal('f4' in defaultData(scorebug), false);
});

test('a list line doubles its last cell, never its markup', () => {
  const v = stressData(template([
    { field: 'r', ftype: 'textarea', title: 'Rows', value: '# Cast\r\nProducer | Jane Doe\r\n18:00 | News\r\nBREAKING\tStorm warning' },
  ]));
  assert.equal(v.r, '# Cast Cast\nProducer | Jane Doe Jane Doe\n18:00 | News News\nBREAKING\tStorm warning Storm warning');
});

const linesOf = (value) => stressData(template([{ field: 'r', ftype: 'textarea', title: 'Rows', value }])).r;

test('an empty last cell doubles the cell before it and keeps its markup once (#3581)', () => {
  assert.equal(linesOf('Popcorn |'), 'Popcorn Popcorn |');
  assert.equal(linesOf('18:00 | News |'), '18:00 | News News |');
  assert.equal(linesOf('Popcorn\t'), 'Popcorn Popcorn\t');
  assert.equal(linesOf('Popcorn | 42 |'), 'Popcorn | 188 |');
  assert.equal(linesOf('# Cast |'), '# Cast Cast |');
  // Markup and nothing else stays as it is.
  assert.equal(linesOf('|'), '|');
  assert.equal(linesOf('# '), '# ');
});

test('a number in the last cell gets a digit more in its own format, never "42 42" (#3581)', () => {
  assert.equal(linesOf('Popcorn | 42'), 'Popcorn | 188');
  assert.equal(linesOf('Popcorn | 7'), 'Popcorn | 18');
  assert.equal(linesOf('Turnout | 4.5'), 'Turnout | 18.8');
  assert.equal(linesOf('Turnout | 4,25'), 'Turnout | 18,88');
  assert.equal(linesOf('Yes | 42%'), 'Yes | 188%');
  assert.equal(linesOf('Distance | 3.5 km'), 'Distance | 18.8 km');
  assert.equal(linesOf('Price\t$5'), 'Price\t$18');
  assert.equal(linesOf('Change | -3'), 'Change | -18');
  assert.equal(linesOf('Price | 5 €'), 'Price | 18 €');
  assert.equal(linesOf('Raised | 1,250,000'), 'Raised | 18,888,888');
  assert.equal(linesOf('Raised | 1 250.50'), 'Raised | 18 888.88');
  // One separator groups the thousands; a different one after them is the decimal point.
  assert.equal(linesOf('Price | 1,250.500'), 'Price | 18,888.888');
  assert.equal(linesOf('Price | 1.250,50'), 'Price | 18.888,88');
  assert.equal(linesOf('Waited | 42 minutes'), 'Waited | 188 minutes');
});

test('a text last cell and a line with no markup still double as before', () => {
  assert.equal(linesOf('Producer | Jane Doe\n18:00 | News 2'), 'Producer | Jane Doe Jane Doe\n18:00 | News 2 News 2');
  // A number with no cell markup is a line of text (a year, a heading), not a list value.
  assert.equal(linesOf('Popcorn\n2026\n# 2026'), 'Popcorn Popcorn\n2026 2026\n# 2026 2026');
  // A time is not a number to widen.
  assert.equal(linesOf('Kick-off | 18:00'), 'Kick-off | 18:00 18:00');
  // An ordinal is a word, not a number with a unit.
  assert.equal(linesOf('Place | 1st'), 'Place | 1st 1st');
});

test('a long run of tabs or markup stresses in linear time', () => {
  // A regex for "markup and spaces at the end" backtracked exponentially on tabs: 28 took 29 s.
  for (const value of ['a' + '\t'.repeat(10_000) + 'x', 'a' + '| '.repeat(5_000) + 'x', 'a' + '\t'.repeat(10_000), '#' + ' \t'.repeat(5_000) + '|']) {
    const start = performance.now();
    linesOf(value);
    assert.ok(performance.now() - start < 200, `${JSON.stringify(value.slice(0, 12))}... took ${Math.round(performance.now() - start)} ms`);
  }
  assert.equal(linesOf('a\t\t\tx'), 'a\t\t\tx x');
  assert.equal(linesOf('a | | 5'), 'a | | 18');
});

test('the parts before a list line\'s last one are grown on their own, but never a value the graphic reads (#769)', () => {
  const list = (value) => leadStressData(template([{ field: 'f0', ftype: 'textarea', title: 'Rows', value }]))?.f0 ?? null;
  assert.equal(list('Maya Okonkwo | 42\nLucas Berg | 17'), 'Maya Okonkwo Maya Okonkwo | 42\nLucas Berg Lucas Berg | 17');
  assert.equal(list('10:30 | Opening words | A2'), '10:30 | Opening words Opening words | A2');
  // A time, a code, a lower-case key and a word two lines share stay as they are.
  assert.equal(list('10:30 | A2\nFIN | 3\nyellow | Berg\nHome team | 1\nHome team | 2'), null);
  assert.equal(list('LIVE | 3\n12 March | Oslo\ncrest.png | Berg\n#FFAABB | 4'), null);
  assert.equal(list('Producer | Jane'), 'Producer Producer | Jane');
  const agenda = template([{ field: 'f0', ftype: 'textarea', title: 'Talks', value: 'Maya Okonkwo | 42' }, { field: 'f1', ftype: 'number', title: 'Now', value: '1' }]);
  assert.equal(leadStressData(agenda).f1, '1', 'a number that chooses the row keeps choosing it');
  assert.equal(list('Only words\n# Heading'), null);
});

test('a table\'s field is judged by its column, whatever its row and its remark say (#4584)', () => {
  const titled = (title, value) => stressData(template([{ field: 'f0', ftype: 'textfield', title, value }])).f0;
  const person = 'Alexandra Konstantopoulos-Vandermeulen';
  const team = 'Borussia Mönchengladbach';
  for (const title of ['Place 1: name', 'Final, upper: name (winner of semi-final 1)', 'Short track, lane 1: Name', 'Heat 2: lane 4: name', 'Home, player 1: name', 'Place 1: name (optional)']) {
    assert.equal(titled(title, 'Kalle Virta'), person, title);
  }
  for (const title of ['Place 1: club', 'Home: name', 'Away team: name', 'Match 1: home']) assert.equal(titled(title, 'Ridge AC'), team, title);
  // The column is a tag, a role or a time: a long name there cannot occur.
  for (const title of ['Player 1: tag', 'Name: role', 'Player 1: team colour', 'Place 1: time', 'Name 1: country', 'Winner: name | club']) {
    assert.equal(titled(title, 'ABC'), 'ABC ABC', title);
  }
  // No column: read whole, as before.
  assert.equal(titled('Start time of the host (HH:MM)', '19:00'), '19:00 19:00');
  assert.equal(titled('Name (first and last)', 'Al'), 'Al Al');
});
