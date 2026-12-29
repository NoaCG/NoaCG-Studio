// guards: src/control/heldRow.ts
//
// WHERE THE CURSOR GOES WHEN THE HELD ROW IS REMOVED ELSEWHERE (#5014). That the page moves it there, and
// holds SPACE for a moment, is e2e/configured/delete-on-air.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { rowAfter } = await import('../src/control/heldRow.ts');

const cues = (...ids) => ids.map((id) => ({ id, sourceId: id[0] }));
const gone = { id: 's2', sourceId: 's', at: 3 };

test('with its graphic up, the cursor goes to the cue that is up, else to the nearest of that graphic', () => {
  assert.equal(rowAfter(gone, cues('b1', 's1', 'c1', 'd1', 's3', 's4'), 's2'), 's3', 'one place after it, against one before');
  assert.equal(rowAfter(gone, cues('b1', 'c1', 's1', 'd1', 's3'), 's2'), 's1', 'the row just above');
  assert.equal(rowAfter(gone, cues('b1', 'c1', 's1', 's3'), 's2'), 's3', 'on a tie the one after');
  assert.equal(rowAfter(gone, cues('s4', 'c1', 's1', 's3'), 's4'), 's4', 'a colleague took another one');
});

test('off air, or with no other cue of it, the first cue is held as before', () => {
  assert.equal(rowAfter(gone, cues('b1', 's1'), undefined), null);
  assert.equal(rowAfter(gone, cues('b1', 'c1'), 's2'), null);
  assert.equal(rowAfter(gone, [], 's2'), null);
});
