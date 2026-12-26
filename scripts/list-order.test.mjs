// guards: src/control/listOrder.ts
//
// The order of a list's rows: the rule a graphic declares, one column by a press, and one row moved.

import assert from 'node:assert/strict';
import test from 'node:test';

const { counted, movedRow, ordered, orderOf, orderRuleOf, readOrderRule, sortedBy, valueOf } = await import('../src/control/listOrder.ts');

const LEAGUE = ['Team', 'Won', 'Drawn', 'Lost', 'For', 'Against', 'Points'];
const rule = (json, columns = LEAGUE) => readOrderRule(JSON.stringify(json), columns);
const league = rule({
  count: { points: { Won: 3, Drawn: 1 } },
  by: [{ column: 'Points', top: 'high' }, { sum: { For: 1, Against: -1 }, top: 'high' }, { column: 'For', top: 'high' }],
});
const names = (text) => text.split('\n').map((line) => line.split('|')[0].trim());

test('a win adds its points, the team moves up, and ordering twice changes nothing', () => {
  const [ash, elm, oak] = ['Ash | 4 | 1 | 0 | 9 | 3 | 13', 'Elm | 4 | 0 | 1 | 9 | 5 | 12', 'Oak | 4 | 0 | 1 | 8 | 4 | 9'];
  const won = counted(elm, elm.replace('Elm | 4', 'Elm | 5'), LEAGUE, league);
  assert.equal(won, 'Elm | 5 | 0 | 1 | 9 | 5 | 15');
  const table = [ash, won, oak].join('\n');
  const next = ordered(table, LEAGUE, league);
  assert.deepEqual(names(next), ['Elm', 'Ash', 'Oak']);
  assert.deepEqual(orderOf(table, LEAGUE, league), [1, 0, 2]);
  assert.equal(ordered(next, LEAGUE, league), next);
});

test('points taken from a team stay taken, and points typed by hand stay as typed', () => {
  // Oak has three points taken away: 9, not 12.
  const oak = 'Oak | 4 | 0 | 1 | 8 | 4 | 9';
  assert.equal(counted(oak, oak.replace('Oak | 4', 'Oak | 5'), LEAGUE, league), 'Oak | 5 | 0 | 1 | 8 | 4 | 12');
  assert.equal(counted(oak, 'Oak | 5 | 0 | 1 | 8 | 4 | 20', LEAGUE, league), 'Oak | 5 | 0 | 1 | 8 | 4 | 20');
  assert.equal(counted(oak, oak.replace('Oak', 'Oaks'), LEAGUE, league), 'Oaks | 4 | 0 | 1 | 8 | 4 | 9');
  assert.equal(counted('', 'New | 2 | 1', LEAGUE, league), 'New | 2 | 1 |  |  |  | 7');
  assert.equal(counted(oak, oak.replace('Oak | 4', 'Oak | x'), LEAGUE, league), 'Oak | x | 0 | 1 | 8 | 4 | 9');
});

test('equal points fall to the next key, and rows equal in all keep their order', () => {
  assert.deepEqual(names(ordered('A | 1 | 0 | 0 | 2 | 1\nB | 1 | 0 | 0 | 5 | 1\nC | 1 | 0 | 0 | 2 | 1', LEAGUE, league)), ['B', 'A', 'C']);
});

test('low wins for times; a gap counts from the best time, and a row without a time goes last', () => {
  const columns = ['Pos', 'Driver', 'Time'];
  const laps = rule({ by: [{ column: 'Time', top: 'low', gaps: true }], place: 'Pos' }, columns);
  assert.equal(ordered('1 | Ada | DNF\n2 | Bo | +0.4\n3 | Cy | 1:02.3\n4 | Di | +0.4\n5 | Ed |', columns, laps),
    '1 | Cy | 1:02.3\n2 | Bo | +0.4\n2 | Di | +0.4\n | Ada | DNF\n | Ed |');
});

test('golf: under par first, and the rule says what a word is worth', () => {
  const columns = ['Name', 'Score'];
  const golf = rule({ by: [{ column: 'Score', top: 'low', words: { E: 0 } }] }, columns);
  assert.deepEqual(names(ordered('A | +2\nB | e\nC | \u22125\nD | WD', columns, golf)), ['C', 'B', 'A', 'D']);
});

test('groups under headings order among themselves', () => {
  const columns = ['Name', 'Pts'];
  const by = rule({ by: [{ column: 'pts', top: 'high' }] }, columns);
  assert.equal(ordered('# Group A\nA | 1\nB | 2\n\n# Group B\nC | 3\nD | 9', columns, by), '# Group A\nB | 2\nA | 1\n\n# Group B\nD | 9\nC | 3');
});

test('no rule, one that is not JSON, or one naming an unknown column is no rule', () => {
  assert.equal(readOrderRule(null, LEAGUE), null);
  assert.equal(readOrderRule('points', LEAGUE), null);
  assert.equal(rule({ by: [] }), null);
  assert.equal(rule({ by: [{ column: 'Score', top: 'high' }] }), null);
  assert.equal(rule({ by: [{ column: 'Points' }] }), null);
  assert.equal(rule({ by: [{ column: 'Points', top: 'high' }], count: { Points: { Wins: 3 } } }), null);
  assert.equal(rule({ by: [{ column: 'Points', top: 'high' }], place: 'Pos' }), null);
});

test('a heading press sorts numbers either way and words from A', () => {
  const list = 'Oak | 9\nElm | 12\nAsh | \nBay | 10';
  assert.deepEqual(names(sortedBy(list, ['Team', 'Pts'], 1, 'high')), ['Elm', 'Bay', 'Oak', 'Ash']);
  assert.deepEqual(names(sortedBy(list, ['Team', 'Pts'], 1, 'low')), ['Oak', 'Bay', 'Elm', 'Ash']);
  assert.deepEqual(names(sortedBy(list, ['Team', 'Pts'], 0, 'high')), ['Ash', 'Bay', 'Elm', 'Oak']);
});

test('a row moves one step and stops at the ends', () => {
  assert.equal(movedRow('A\nB\nC', 2, -1), 'A\nC\nB');
  assert.equal(movedRow('A\nB\nC', 0, -1), 'A\nB\nC');
  assert.equal(movedRow('A\nB\nC', 2, 1), 'A\nB\nC');
});

test('values read as people write them', () => {
  for (const [text, value] of [['1 204', 1204], ['2,5', 2.5], ['1,204', 1204], ['12,345,678', 12345678], ['1:02.3', 62.3], ['1:00:00', 3600], ['\u22123', -3], ['+5', 5], ['2-1', null], ['', null], ['12 pts', null], ['.612', 0.612], ['45 %', 45], ['1:02,345', 62.345]]) {
    assert.equal(valueOf(text), value, text);
  }
});

test('a comma among clocks is a decimal one', () => {
  const columns = ['Name', 'Time'];
  const laps = rule({ by: [{ column: 'Time', top: 'low' }] }, columns);
  assert.deepEqual(names(ordered('A | 1:02,345\nB | 59,999\nC | 58,100', columns, laps)), ['C', 'B', 'A']);
  assert.deepEqual(names(sortedBy('A | 1:02,345\nB | 59,999\nC | 58,100', columns, 1, 'low')), ['C', 'B', 'A']);
});

test('an emptied row goes last and parts nothing', () => {
  assert.equal(ordered('A | 9\n\nC | 27', ['Name', 'Pts'], rule({ by: [{ column: 'Pts', top: 'high' }] }, ['Name', 'Pts'])), 'C | 27\nA | 9\n');
});

test('a counted cell that was typed in keeps what was typed, also what it held before', () => {
  assert.equal(counted('Elm | 4 | 0 | 1 | 9 | 5 | 12', 'Elm | 5 | 0 | 1 | 9 | 5 | 12', LEAGUE, league, (col) => col === 6), 'Elm | 5 | 0 | 1 | 9 | 5 | 12');
});

test('places stay where they stand when a row is moved by hand', () => {
  const columns = ['Pos', 'Name'];
  assert.equal(movedRow('1 | A\n2 | B', 1, -1, columns, rule({ by: [{ column: 'Name', top: 'high' }], place: 'Pos' }, columns)), '1 | B\n2 | A');
});

test('ordering twice changes nothing, with places, words, headings and emptied rows', () => {
  const columns = ['Pos', 'Name', 'Pts'];
  const by = rule({ by: [{ column: 'Pts', top: 'high' }], place: 'Pos' }, columns);
  assert.equal(ordered('1 | A | 9\n2 |  | \n | C | DNF', columns, by), '1 | A | 9\n | C | DNF\n |  | ');
  let seed = 7;
  const pick = (from) => from[(seed = (seed * 1103515245 + 12345) % 2147483648) % from.length];
  for (let n = 0; n < 5000; n += 1) {
    const list = Array.from({ length: 6 }, () => pick(['', '# Group', `${pick(['', '1', '2'])} | ${pick(['', 'A', 'B'])} | ${pick(['', '3', '9', 'DNF'])}`])).join('\n');
    const once = ordered(list, columns, by);
    assert.equal(ordered(once, columns, by), once, JSON.stringify(list));
  }
});

test('the rule is read from the field\'s own element, in either quotes', () => {
  const by = '{"by":[{"column":"Points","top":"high"}]}';
  const expected = { by: [{ column: 'Points', top: 'high' }], count: {}, place: undefined };
  assert.deepEqual(orderRuleOf(`<div id="f1"></div>\n<div class="holder" id="f2" data-order='${by}'>A | 1</div>`, 'f2', LEAGUE), expected);
  assert.deepEqual(orderRuleOf(`<div data-order="${by.replaceAll('"', '&quot;')}" hidden id='f2'>`, 'f2', LEAGUE), expected);
  assert.equal(orderRuleOf(`<div id="f1" data-order='${by}'></div><div id="f2"></div>`, 'f2', LEAGUE), null);
  assert.equal(orderRuleOf('<div id="f2">data-order</div>', 'f2', LEAGUE), null);
});

test('a counted cell leaves the others as typed, also a space at the end of a word', () => {
  assert.equal(counted('Bo | 2 | 0 | 0 | 0 | 0 | 6', 'Bo  | 3 | 0 | 0 | 0 | 0 | 6', LEAGUE, league), 'Bo  | 3 | 0 | 0 | 0 | 0 | 9');
  assert.equal(counted('Bo | 2', 'Bo von | 3', LEAGUE, league), 'Bo von | 3 |  |  |  |  | 9');
  const notes = ['Team', 'Won', 'Note', 'Points'];
  assert.equal(counted('Bo | 2 | two ', 'Bo | 3 | two ', notes, rule({ by: [{ column: 'Points', top: 'high' }], count: { Points: { Won: 3 } } }, notes)), 'Bo | 3 | two  | 9');
});

test('a word declared for a dash has its value in a sum too', () => {
  const golf = ['Name', 'Out', 'In'];
  const total = rule({ by: [{ sum: { Out: 1, In: 1 }, top: 'low', words: { '-': 0 } }] }, golf);
  assert.deepEqual(names(ordered('A | 1 | 1\nB | - | -\nC | |', golf, total)), ['B', 'A', 'C']);
});

test('emptied wins take their points along, and the next ones count from there', () => {
  const none = counted('Bo | 2 | | | | | 6', 'Bo | | | | | | 6', LEAGUE, league);
  assert.equal(none.split('|')[6].trim(), '0');
  assert.equal(counted(none, none.replace('Bo |', 'Bo | 4'), LEAGUE, league).split('|')[6].trim(), '12');
  for (const empty of ['', '-', '–']) assert.equal(counted(`A | ${empty} | ${empty} | | | | 0`, `A | 1 | ${empty} | | | | 0`, LEAGUE, league).split('|')[6].trim(), '3');
  // Points given without the wins behind them are not counted twice as the wins are filled in.
  assert.equal(counted('A | | | | | | 40', 'A | 13 | | | | | 40', LEAGUE, league).split('|')[6].trim(), '40');
});

test('a heading press reads gaps and words as the rule does', () => {
  const race = ['Name', 'Time'];
  const gaps = rule({ by: [{ column: 'Time', top: 'low', gaps: true }] }, race);
  assert.deepEqual(names(sortedBy('B | +1.2\nLead | 1:02.3\nA | +0.4', race, 1, 'low', gaps)), ['Lead', 'A', 'B']);
  assert.deepEqual(names(sortedBy('B | +1.2\nLead | 1:02.3\nA | +0.4', race, 1, 'high', gaps)), ['B', 'A', 'Lead']);
});

test('a rule is read from an element alone, however its attributes are written', () => {
  const text = (top) => JSON.stringify({ by: [{ column: 'B', top }] });
  const top = (html) => orderRuleOf(html, 'f2', ['A', 'B'])?.by[0].top;
  const live = `<div id="f2" data-order='${text('low')}'></div>`;
  for (const other of [`<!-- <div id="f2" data-order='${text('high')}'></div> -->`, `<script>var t = '<div id="f2" data-order=x>';</script>`, `<p title="x id='f2' " data-order='${text('high')}'></p>`, '<!-- a > b -->', '<style>a<b{}</style>', '1 < 2']) assert.equal(top(other + live), 'low', other);
  assert.equal(top(`<div class=list id=f2 hidden data-order='${text('high')}'>`), 'high');
  assert.equal(top(`<div id="f2" data-order="${text('high').replaceAll('"', '&#34;')}">`), 'high');
  assert.equal(top(`<div id="f2" data-order="${text('high').replaceAll('"', '&#x22;')}">`), 'high');
  assert.equal(top(`<!-- <div id="f2" data-order='${text('high')}'>`), undefined);
  for (const hostile of ['<!--', '<a ', '<a x="', "<a x='<a ", '<script>', '<a x=y ', '<', '<a b ']) {
    const from = performance.now();
    orderRuleOf(`${hostile.repeat(20_000)}data-order`, 'f2', ['A']);
    assert.ok(performance.now() - from < 1000, `slow on ${hostile}`);
  }
});
