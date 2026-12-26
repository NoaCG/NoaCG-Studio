// guards: src/model/closingSaves.ts
// The note a closing page leaves (#4514): it changes only a record that still says what the edit was
// made on, so it can neither bring back an old text nor undo what another tab stored since.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { closingLists, closingNote, forgetClosing, keepClosing, withClosing } from '../src/model/closingSaves.ts';

const kept = new Map();
let full = false;
globalThis.localStorage = {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); kept.set(k, String(v)); },
  removeItem: (k) => kept.delete(k),
};
beforeEach(() => { kept.clear(); full = false; });

const N = 'note', K = 'spx-gfx-shows';
const show = (word, at, more = {}) => ({ id: 'a', name: 'Show', graphics: [{ id: 'g', html: 'PICTURE' }], word, updatedAt: at, ...more });
const other = { id: 'b', word: 'other' };
const v1 = show('', 1), v2 = show('Half', 2), v3 = show('Halftime', 3);

test('the edit is taken in where none of the writes landed, or only the first', () => {
  keepClosing(N, K, [[v1, other], [v2, other]], [v3, other]);
  assert.deepEqual(withClosing(N, K, [v1, other]), [v3, other]);
  assert.deepEqual(withClosing(N, K, [v2, other]), [v3, other]);
  assert.deepEqual(closingLists(N), [K]);
});

test('a record that has the edit, was changed since, or is gone is left alone', () => {
  keepClosing(N, K, [[v1, other]], [v3, other]);
  assert.equal(withClosing(N, K, [v3, other]), null);
  assert.equal(withClosing(N, K, [show('Theirs', 4), other]), null);
  assert.equal(withClosing(N, K, [show('', 1, { deleted: true }), other]), null);
  assert.equal(withClosing(N, K, [other]), null);
});

test('a member that was removed is removed, and what did not change is not copied', () => {
  keepClosing(N, K, [[show('x', 1, { note: 'old' })]], [show('x', 2)]);
  assert.equal(JSON.stringify(withClosing(N, K, [show('x', 1, { note: 'old' })])), JSON.stringify([show('x', 2)]));
  assert.ok(!kept.get(N).includes('PICTURE'));
});

test('a member changed and changed back is put right on the state in between', () => {
  const back = show('', 3);
  keepClosing(N, K, [[v1], [v2]], [back]);
  assert.deepEqual(withClosing(N, K, [v2]), [back]);
  assert.deepEqual(withClosing(N, K, [v1]), [back]);
});

test('a record made and then edited before either landed is noted from where it was made', () => {
  keepClosing(N, K, [[], [v1]], [v3]);
  assert.deepEqual(withClosing(N, K, [v1]), [v3]);
});

test('a note too large to leave room for the others is not made', () => {
  keepClosing(N, K, [[v1]], [show('x'.repeat(600_000), 2)]);
  assert.equal(kept.size, 0);
});

test('nothing changed, nothing stored; a new record is not noted', () => {
  keepClosing(N, K, [[v1]], [v1]);
  keepClosing(N, K, [[]], [v1]);
  assert.equal(kept.size, 0);
});

test('two closing pages keep both their edits, and only the note that was taken in is forgotten', () => {
  keepClosing(N, K, [[v1, other]], [v3, other]);
  const taken = closingNote(N, K);
  keepClosing(N, K, [[v1, other]], [v1, { ...other, word: 'second' }]);
  assert.deepEqual(withClosing(N, K, [v1, other]), [v3, { ...other, word: 'second' }]);
  forgetClosing(N, K, taken);
  assert.notEqual(closingNote(N, K), null);
  forgetClosing(N, K, closingNote(N, K));
  assert.equal(kept.size, 0);
});

test('a full storage, a damaged note and a newer version change nothing', () => {
  full = true;
  keepClosing(N, K, [[v1]], [v3]);
  full = false;
  assert.equal(kept.size, 0);
  for (const raw of ['{', 'null', JSON.stringify({ v: 2, lists: { [K]: {} } })]) {
    kept.set(N, raw);
    keepClosing(N, K, [[v1]], [v3]);
    assert.equal(withClosing(N, K, [v1]), null);
    assert.equal(kept.get(N), raw);
  }
});
