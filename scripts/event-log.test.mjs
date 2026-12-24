// guards: src/control/eventLog.ts, src/control/voteMark.ts
//
// THE ACTION LOG KEEPS THE OPERATOR'S PRESSES READABLE (#3467). A running vote's counts follow on
// air by themselves (control/resultFollow.ts), one update every changed reading; each carries its
// round and total on the wire (control/voteMark.ts). In the page's log, consecutive ones of a round
// on a graphic fold into one line that counts them, takes the newest time, and is not counted again
// when a folded row is delivered again, however long the vote ran. An operator's own Update, any
// press between, another round, or a late row from before the line is a line of its own. The command log the outputs
// read is not this: every row stays there.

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
  // The operator's own Update is a line of its own, and the next follow starts a new line.
  log = appendLogEntries(log, [row(5, 'Board', { t: 'update', data: { f1: 'x', f2: 'y' } }), follow(6)]);
  assert.deepEqual(log.map((e) => e.text), ['Updated the vote counts', 'Updated 2 fields', 'Updated the vote counts 3 times', 'Took “Vote”']);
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
