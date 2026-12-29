// What an All out sent late leaves up (#5092, src/control/lateAllOut.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { judgeRows, lateAllOut, newerNote, PRESS_MARGIN_MS } from '../src/control/lateAllOut.ts';

const PRESS = 1_000_000;
/** This page's clock runs 300 ms ahead of the server's, delay included. */
const OFFSET = 300;
const written = (afterPress) => new Date(PRESS - OFFSET + afterPress).toISOString();
const row = (t, afterPress, own) => ({ graphic: 'G', t, written: written(afterPress), ...(own === undefined ? {} : { own: PRESS + own }) });

/** What the rows since the press leave up and name, for one graphic that was on at the press. */
const judge = (rows, { offset = OFFSET, on = true, head } = {}) => {
  const all = lateAllOut({ epoch: 'E', seq: 1, at: PRESS, offset, on: new Map([['G', on]]) });
  judgeRows(all, rows, head === undefined ? null : () => head);
  return { left: all.left.has('G'), named: all.named.has('G') };
};
const goesOff = { left: false, named: false };
const staysNamed = { left: true, named: true };

test('what another page put on air after the press stays up and is named', () => {
  assert.deepEqual(judge([row('stop', 5_000), row('cue', 5_000), row('play', 6_000), row('cue', 6_000)]), staysNamed);
  assert.deepEqual(judge([row('play', 6_000)]), staysNamed, 'a Re-take');
  assert.deepEqual(judge([row('play', 6_000)], { on: false }), staysNamed, 'not known to be up at the press');
});

test('what was up at the press goes off, whatever changed it since', () => {
  assert.deepEqual(judge([]), goesOff);
  for (const t of ['update', 'event', 'next', 'step', 'cue', 'snap']) assert.deepEqual(judge([row(t, 9_000)]), goesOff, t);
  assert.deepEqual(judge([row('stop', 5_000), row('update', 6_000)]), goesOff, 'an update puts nothing on air');
});

test('a Snap that puts a graphic on air counts as a Take', () => {
  assert.deepEqual(judge([row('stop', 5_000), row('snap', 6_000)]), staysNamed);
  assert.deepEqual(judge([row('snap', 6_000)], { on: false }), staysNamed);
});

test('one taken off again, or off by the end of the log, is left alone and not named', () => {
  assert.deepEqual(judge([row('play', 6_000), row('stop', 7_000)]), { left: true, named: false });
  assert.deepEqual(judge([row('play', 6_000)], { head: false }), { left: true, named: false });
  assert.deepEqual(judge([row('play', 6_000)], { head: true }), staysNamed);
});

test("another page's Take this page had not heard goes off when it was made before the press", () => {
  assert.deepEqual(judge([row('play', -500)]), goesOff);
  assert.deepEqual(judge([row('play', PRESS_MARGIN_MS)]), goesOff);
  assert.deepEqual(judge([row('play', PRESS_MARGIN_MS + 1)]), staysNamed);
  assert.deepEqual(judge([row('play', -500)], { offset: null }), goesOff, 'no live row yet: the clocks are taken to agree');
  assert.deepEqual(judge([row('play', 6_000)], { offset: null }), staysNamed);
});

test("this page's own Take goes off when pressed before the All out, and stays without a word after it", () => {
  assert.deepEqual(judge([row('play', 6_000, -1_000)]), goesOff, 'written late, pressed before');
  assert.deepEqual(judge([row('play', 6_000, 5_000), row('update', 7_000)]), { left: true, named: false });
  assert.deepEqual(judge([row('play', 6_000, 5_000), row('play', 7_000)]), staysNamed, "a colleague's Take over it");
});

test('one found newer stays left out when a later read says less', () => {
  const all = lateAllOut({ epoch: 'E', seq: 1, at: PRESS, offset: OFFSET, on: new Map() });
  judgeRows(all, [row('play', 6_000)], null);
  judgeRows(all, [], null);
  assert.deepEqual([[...all.left], [...all.named]], [['G'], ['G']]);
});

test('the sentence names what stayed', () => {
  assert.equal(newerNote('Strap'), 'All out did not take Strap off: another page put it on air meanwhile.');
});
