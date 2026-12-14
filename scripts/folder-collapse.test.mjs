// guards: src/model/folderCollapse.ts
//
// Folder collapse is per browser (show-control-surfaces AC-5): its record reads back, a corrupt one
// reads as none, a newer build's is left alone, a browser with no record starts from the flags the
// production still stores, and the drawn folders carry this browser's state and not the stored flag.

import test from 'node:test';
import assert from 'node:assert/strict';

const { encodeFolderCollapse, readFolderCollapse, storedCollapse, withCollapse, FOLDER_COLLAPSE_VERSION } = await import('../src/model/folderCollapse.ts');

test('a record reads back what was written, stamped with the version', () => {
  const raw = encodeFolderCollapse(['b', 'a', 'a']);
  assert.deepEqual(JSON.parse(raw), { v: FOLDER_COLLAPSE_VERSION, collapsed: ['a', 'b'] });
  const read = readFolderCollapse(raw);
  assert.deepEqual([...read.ids], ['a', 'b']);
  assert.equal(read.writable, true);
  assert.deepEqual([...readFolderCollapse(encodeFolderCollapse([])).ids], []);
});

test('no record, a corrupt one, or an unstamped one reads as none; a newer one is read-only', () => {
  assert.deepEqual(readFolderCollapse(null), { ids: null, writable: true });
  assert.deepEqual(readFolderCollapse('{oops'), { ids: null, writable: true });
  assert.deepEqual(readFolderCollapse('{"collapsed":["a"]}'), { ids: null, writable: true });
  assert.deepEqual(readFolderCollapse(JSON.stringify({ v: FOLDER_COLLAPSE_VERSION + 1, collapsed: ['a'] })), { ids: null, writable: false });
});

test('the starting state is the production\'s stored flags', () => {
  const folders = [{ id: 'a', name: 'A', collapsed: true }, { id: 'b', name: 'B' }, { id: 'c', name: 'C', collapsed: false }];
  assert.deepEqual([...storedCollapse(folders)], ['a']);
  assert.deepEqual([...storedCollapse(undefined)], []);
});

test('the drawn folders carry this browser\'s state, and an unchanged folder is the same object', () => {
  const a = { id: 'a', name: 'A', collapsed: true };
  const b = { id: 'b', name: 'B' };
  const c = { id: 'c', name: 'C', collapsed: false };
  const drawn = withCollapse([a, b, c], new Set(['b']));
  assert.deepEqual(drawn, [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', collapsed: true }, { id: 'c', name: 'C' }]);
  assert.equal(withCollapse([a, b], new Set(['a']))[0], a);
  assert.equal(withCollapse([a, b], new Set(['a']))[1], b);
  // The stored record is never touched.
  assert.equal(a.collapsed, true);
});
