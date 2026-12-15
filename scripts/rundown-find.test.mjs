// guards: src/model/rundownFind.ts
//
// The rundown's find box (show-control-surfaces AC-4): every typed word, anywhere in the cue's
// label, field summary, note or folder name, case- and accent-insensitive, in rundown order.

import test from 'node:test';
import assert from 'node:assert/strict';

const { findMatches, findWords, foldText } = await import('../src/model/rundownFind.ts');

const entries = [
  { id: 'a', texts: ['Strap', 'Aino Example · Helsinki', null, 'Candidates'] },
  { id: 'b', texts: ['Strap', 'Liisa Esimerkki', 'Ask about the count', undefined] },
  { id: 'c', texts: ['Äino Exämple', '', '', ''] },
  { id: 'd', texts: ['Sponsor', '', '', 'Breaks'] },
];

test('every word must appear, in any order and any of the texts', () => {
  assert.deepEqual(findMatches(entries, 'example aino'), ['a', 'c']);
  assert.deepEqual(findMatches(entries, 'aino helsinki'), ['a']);
  assert.deepEqual(findMatches(entries, 'aino count'), []);
});

test('case and accents do not matter, either side', () => {
  assert.deepEqual(findMatches(entries, 'AINO'), ['a', 'c']);
  assert.deepEqual(findMatches(entries, 'äino'), ['a', 'c']);
  assert.equal(foldText('Ÿÿ Éé'), 'yy ee');
});

test('the note and the folder name are searched', () => {
  assert.deepEqual(findMatches(entries, 'count'), ['b']);
  assert.deepEqual(findMatches(entries, 'breaks'), ['d']);
});

test('a blank query matches nothing, and words split on any whitespace', () => {
  assert.deepEqual(findMatches(entries, '   '), []);
  assert.deepEqual(findWords('  Aino\tExample \n'), ['aino', 'example']);
});
