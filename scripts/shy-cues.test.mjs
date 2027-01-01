// guards: src/model/shyCues.ts
//
// SHY CUES in Node (docs/work-specs/dashboard-pages/new-button-rules.md S): what is kept, what is hidden, and what the
// switch says.

import test from 'node:test';
import assert from 'node:assert/strict';

const { hiddenShy, markShy, readShy, shySays, writeShy } = await import('../src/model/shyCues.ts');

const stored = new Map();
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };
const cues = ['a', 'b', 'c'].map((id) => ({ id }));
const none = () => false;
const hidden = (shy, needed = none) => [...hiddenShy(shy, cues, needed)];

test('the first shy cue is hidden at once, a later one follows the switch', () => {
  const first = markShy({ ids: [], hide: false }, ['a'], true);
  assert.deepEqual([first, hidden(first)], [{ ids: ['a'], hide: true }, ['a']]);
  const shown = markShy({ ...first, hide: false }, ['a', 'b'], true);
  assert.deepEqual([shown, hidden(shown)], [{ ids: ['a', 'b'], hide: false }, []]);
  assert.deepEqual(markShy(shown, ['a'], false).ids, ['b']);
});

test('one that something needs seen has its row, and one that left the show counts for nothing', () => {
  const shy = { ids: ['a', 'c', 'gone'], hide: true };
  assert.deepEqual(hidden(shy), ['a', 'c']);
  assert.deepEqual(hidden(shy, (id) => id === 'c'), ['a']);
});

test('it is kept by production, and nothing is left when nothing is shy', () => {
  writeShy('s1', { ids: ['a'], hide: false });
  assert.deepEqual([readShy('s1'), readShy('s2')], [{ ids: ['a'], hide: false }, { ids: [], hide: true }]);
  writeShy('s1', { ids: [], hide: false });
  assert.equal(stored.size, 0);
  for (const bad of ['{', 'null', '{"ids":"a"}', '[1]']) {
    stored.set('spx-gfx-shy:s1', bad);
    assert.deepEqual(readShy('s1').ids, [], bad);
  }
});

test('the switch says how many have no row, and what a press does', () => {
  assert.deepEqual([shySays(12, 12, true), shySays(12, 11, true), shySays(12, 0, true), shySays(12, 0, false)], ['12 hidden · Show', '11 hidden · Show', 'Shy on', 'Hide 12']);
});
