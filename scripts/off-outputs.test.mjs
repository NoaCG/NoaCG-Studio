// guards: src/control/offOutputs.ts
//
// A TAKE OF A GRAPHIC THE OUTPUTS DO NOT HAVE YET (#4120): what the page says, when that line goes,
// and what a page whose copy of the publication is behind learns from the server.

import test from 'node:test';
import assert from 'node:assert/strict';

const { ADDING_AGAIN, notTakenNote, outputsMemory, storedNames, withoutSettledNote } = await import('../src/control/offOutputs.ts');
const never = () => new Promise(() => {});

test('the line goes once the outputs have its graphic, and no other line does', () => {
  const said = notTakenNote('Alert', ADDING_AGAIN);
  assert.equal(said, 'Alert was not taken: it is not on the outputs yet. It is being added now. Take it again in a few seconds.');
  assert.equal(withoutSettledNote(said, ['Strap', 'Alert']), null);
  assert.equal(withoutSettledNote(said, ['Strap']), said);
  assert.equal(withoutSettledNote('✓ Take: Alert', ['Alert']), '✓ Take: Alert');
  assert.equal(withoutSettledNote(null, ['Alert']), null);
});

test('only a stored publication that names the graphic lets the Take go; no answer in time does not', async () => {
  const stored = { g: { Alert: 'd1' } };
  assert.equal(await storedNames('Alert', async () => stored, never), true);
  assert.equal(await storedNames('Strap', async () => stored, never), false);
  assert.equal(await storedNames('Alert', async () => null, never), false);
  assert.equal(await storedNames('Alert', () => Promise.reject(new Error('offline')), never), false);
  assert.equal(await storedNames('Alert', never, async () => {}), false);
});

test('a graphic the server said the outputs have is not asked for again, until the page has a newer stamp', () => {
  const memory = outputsMemory();
  const stamp = { g: {} };
  assert.equal(memory.has('p1', stamp, 'B'), false);
  memory.add('p1', stamp, 'B');
  assert.equal(memory.has('p1', stamp, 'B'), true);
  assert.equal(memory.has('p1', stamp, 'C'), false);
  assert.equal(memory.has('p2', stamp, 'B'), false, 'another production');
  memory.add('p1', { g: {} }, 'C');
  assert.equal(memory.has('p1', stamp, 'B'), false, 'another stamp');
});
