// guards: src/control/eventLog.ts, src/control/voteMark.ts
//
// THE ACTION LOG KEEPS THE OPERATOR'S PRESSES READABLE (#3467). A running vote's counts follow on
// air by themselves (control/resultFollow.ts), one update every changed reading; each carries its
// round and total on the wire (control/voteMark.ts). In the page's log, consecutive ones of a round
// on a graphic fold into one line that counts them, takes the newest time, and is not counted again
// when a folded row is delivered again, however long the vote ran. An operator's own Update, any
// press between, another round, or a late row from before the line is a line of its own. The command log the outputs
// read is not this: every row stays there.
//
// AN UPDATE'S LINE SAYS WHAT CHANGED, not how many values were sent: an Update sends all of them. A
// Take sends its data first, and that row is the Take's, never an "Updated" of its own.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { appendLogEntries, describeLogRow } = await import('../src/control/eventLog.ts');

const label = () => 'Vote';
const row = (id, graphic, msg, s = id) => describeLogRow({ id, graphic, msg, created_at: `2026-01-01T10:00:${String(s).padStart(2, '0')}Z` }, label);
const follow = (id, graphic = 'Board', round = 'r1') => row(id, graphic, { t: 'update', data: { f1: `Home | ${id}` }, vote: { round, total: id } });

test('consecutive vote follow updates on a graphic fold into one line; a press between starts a new one', () => {
  let log = appendLogEntries([], [row(1, 'Board', { t: 'cue', cue: 'c1' })]);
  log = appendLogEntries(log, [follow(2)]);
  log = appendLogEntries(log, [follow(3), follow(4)]);
  assert.equal(log.length, 2);
  assert.equal(log[0].text, 'Updated the vote counts 3 times');
  assert.equal(log[0].id, 4, 'the line is the newest row');
  assert.equal(log[0].at, '2026-01-01T10:00:04Z');
  assert.equal(log[1].text, 'Took “Vote”');
  // The operator's own Update is a line of its own (its count is told once the values before it are known), and the next follow starts a new line.
  log = appendLogEntries(log, [row(5, 'Board', { t: 'update', data: { f1: 'x', f2: 'y' } }), follow(6)]);
  assert.deepEqual(log.map((e) => e.text), ['Updated the vote counts', 'Updated', 'Updated the vote counts 3 times', 'Took “Vote”']);
  // Another graphic's follow does not fold into this one's.
  log = appendLogEntries(log, [follow(7, 'Other')]);
  assert.equal(log[0].graphic, 'Other');
  assert.equal(log[1].text, 'Updated the vote counts');
});

test('a vote on two graphics keeps one line for each, whatever order their updates come in (#4093)', () => {
  let log = appendLogEntries([], [row(1, 'Board', { t: 'cue', cue: 'c1' })]);
  for (let id = 2; id < 42; id += 1) log = appendLogEntries(log, [follow(id, id % 2 ? 'Strap' : 'Board')]);
  assert.deepEqual(log.map((e) => [e.id, e.graphic, e.text]), [[41, 'Strap', 'Updated the vote counts 20 times'], [40, 'Board', 'Updated the vote counts 20 times'], [1, 'Board', 'Took “Vote”']]);
  // Delivered again, nothing is counted twice; a press starts new lines.
  assert.equal(appendLogEntries(log, [follow(20), follow(21, 'Strap')]), log);
  log = appendLogEntries(log, [row(50, 'Strap', { t: 'stop' }), follow(51)]);
  assert.equal(log[0].text, 'Updated the vote counts');
});

test('a folded row delivered again is not counted again, however long the vote ran', () => {
  let log = [];
  for (let id = 100; id < 400; id += 1) log = appendLogEntries(log, [follow(id)]);
  assert.equal(log.length, 1);
  assert.equal(log[0].text, 'Updated the vote counts 300 times');
  // A refill replays rows from the start of the vote, and a few from the end.
  assert.equal(appendLogEntries(log, [follow(101), follow(150), follow(398), follow(399)]), log);
});

test('a late row from before the line, or another round, starts a line of its own', () => {
  // A refill brings a vote row the page missed, older than the line, and the Take after it.
  let log = appendLogEntries([], [follow(20)]);
  log = appendLogEntries(log, [follow(18), row(19, 'Board', { t: 'cue', cue: 'c1' })]);
  assert.deepEqual(log.map((e) => [e.id, e.text]), [[19, 'Took “Vote”'], [18, 'Updated the vote counts'], [20, 'Updated the vote counts']]);
  // A new vote on the same board, with nothing between: a new line.
  log = appendLogEntries(appendLogEntries([], [follow(30)]), [follow(31, 'Board', 'r2')]);
  assert.equal(log.length, 2);
  // A row with a malformed mark is an ordinary Update.
  assert.equal(row(40, 'Board', { t: 'update', data: { a: '1' }, vote: 1 }).text, 'Updated 1 field');
});

test("a page's own lines (negative ids, newest lowest) fold in the order they come", () => {
  const local = (id) => ({ ...follow(1), id });
  const log = appendLogEntries(appendLogEntries([], [local(-1)]), [local(-2)]);
  assert.equal(log.length, 1);
  assert.equal(log[0].id, -2);
  assert.equal(log[0].text, 'Updated the vote counts 2 times');
});

const snd = (n) => ({ snd: { i: 'page', b: 'x', p: 2, at: n } });
const take = (id, data, stamp = snd(id), graphic = 'Board') => [
  row(id, graphic, { t: 'update', data, ...stamp }), row(id + 1, graphic, { t: 'play', ...stamp }), row(id + 2, graphic, { t: 'cue', cue: 'c1', ...stamp }),
];
const update = (id, data, more = {}) => row(id, 'Board', { t: 'update', data, ...snd(id), ...more });
const texts = (log) => log.map((e) => e.text);

test('a Take shows no Updated line, however its rows arrive, and delivered again adds nothing', () => {
  const rows = take(1, { f1: 'a', f2: 'b' });
  const lines = ['Took “Vote”', 'Played in'];
  assert.deepEqual(texts(appendLogEntries([], rows)), lines);
  let log = [];
  for (const r of rows) log = appendLogEntries(log, [r]);
  assert.deepEqual(texts(log), lines);
  assert.equal(appendLogEntries(log, rows), log);
  assert.deepEqual(texts(appendLogEntries(appendLogEntries([], [rows[1]]), [rows[0], rows[2]])), lines, 'the data row last');
  // A page's own rows carry no stamp: a Take of two graphics, then an Update.
  const own = [...take(1, { f1: 'a' }, {}), ...take(4, { f1: 'a' }, {}, 'Bug'), row(7, 'Bug', { t: 'update', data: { f1: 'c' } })].map((e) => ({ ...e, id: -e.id }));
  assert.deepEqual(texts(appendLogEntries([], own)), ['Updated 1 field', ...lines, ...lines]);
});

test("a feed's or another press's update beside a Take keeps its line", () => {
  const [data, play, cue] = take(10, { f1: 'a', f2: 'b' });
  const log = appendLogEntries([], [row(9, 'Board', { t: 'update', data: { f1: 'x' }, src: 'api' }), data, update(20, { f2: 'z' }), play, cue]);
  assert.deepEqual(texts(log), ['Took “Vote”', 'Played in', 'Updated 1 field', 'Updated 1 field']);
});

test('an Update says how many values changed, not how many were sent', () => {
  let log = appendLogEntries([], take(1, { f1: 'a', f2: 'b', f3: 'c' }));
  const press = (e) => { log = appendLogEntries(log, [e]); return log[0].text; };
  assert.equal(press(update(10, { f1: 'a', f2: 'x', f3: 'c' })), 'Updated 1 field');
  assert.equal(press(update(11, { f1: 'y', f2: 'z', f3: 'c' })), 'Updated 2 fields');
  assert.equal(press(update(12, { f1: 'y', f2: 'z', f3: 'c' })), 'Updated, nothing changed');
  // A button that sent a figure of its own is what the next Update is held against.
  press(row(13, 'Board', { t: 'event', event: 'goal', payload: { f1: '1' }, ...snd(13) }));
  assert.equal(press(update(14, { f1: '1', f2: 'z', f3: 'd' })), 'Updated 1 field');
  assert.equal(press(update(15, { f1: '1', f2: 'z', f3: 'd' }, { appearance: { x: 1 } })), 'Updated the place and size');
  assert.equal(press(update(16, {}, { typed: { v: 1, kind: 'values', values: { n: 3 } } })), 'Updated 1 field');
  // Opened in the middle of a show: what was there before is not known, and no count is made up.
  assert.equal(appendLogEntries([], [update(20, { f1: 'a', f2: 'b' })])[0].text, 'Updated');
});

test('the server’s correction of a Take or an Update takes no line, and is what the next Update is held against', () => {
  const [data, play, cue] = take(1, { n: 'a', s: '1' });
  const fixed = (id, s) => row(id, 'Board', { t: 'update', data: { s }, src: 'operator' }, 1);
  const rows = [data, fixed(1.5, '2'), play, cue];
  let log = appendLogEntries([], rows);
  assert.deepEqual(texts(log), ['Took “Vote”', 'Played in']);
  assert.equal(appendLogEntries(log, rows), log);
  log = appendLogEntries(log, [update(10, { n: 'b', s: '2' })]);
  assert.equal(log[0].text, 'Updated 1 field');
  // A feed's row between a Take's rows is newer than the Take's data.
  const [d, p, c] = take(20, { n: 'b', s: '2' });
  log = appendLogEntries(log, [d, row(20.5, 'Board', { t: 'update', data: { s: '3' }, src: 'api' }), p, c, update(30, { n: 'b', s: '3' })]);
  assert.equal(log[0].text, 'Updated, nothing changed');
});

test('a vote board’s figures sent with its button are the button’s; an unstamped Update before a button keeps its line', () => {
  const press = snd(50);
  const log = appendLogEntries([], [row(1, 'Board', { t: 'update', data: { f1: '3' }, ...press }), row(2, 'Board', { t: 'event', event: 'close', ...press })]);
  assert.deepEqual(texts(log), ['Pressed “close”']);
  const own = [row(1, 'Board', { t: 'update', data: { f1: '3' } }), row(2, 'Board', { t: 'event', event: 'close' })].map((e) => ({ ...e, id: -e.id }));
  assert.deepEqual(texts(appendLogEntries([], own)), ['Pressed “close”', 'Updated 1 field']);
});

test('a busy feed does not cost an Update its count', () => {
  let log = appendLogEntries([], take(1, { n: 'a', s: '0' }));
  for (let id = 10; id < 400; id += 1) log = appendLogEntries(log, [row(id, 'Board', { t: 'update', data: { s: String(id) }, src: 'api' }, 1)]);
  assert.equal(log.length, 200);
  assert.equal(appendLogEntries(log, [update(500, { n: 'b', s: '399' })])[0].text, 'Updated 1 field');
});

test('the Out sent to a graphic that was off, so that a folder sends it no more, is not a line (#4862)', () => {
  const ends = { of: 'all', id: 'p' };
  assert.equal(row(1, 'Board', { t: 'stop', ends: { ...ends, idle: true } }), null);
  assert.ok(row(2, 'Board', { t: 'stop', ends }));
});
