// guards: src/control/offOutputs.ts
//
// A TAKE OF A GRAPHIC THE OUTPUTS DO NOT HAVE YET (#4120): what the page says, when that line goes,
// and what a page whose copy of the publication is behind learns from the server.

import test from 'node:test';
import assert from 'node:assert/strict';

const { ADDING_AGAIN, createOffOutputs, notTakenNote, storedNames, withoutSettledNote } = await import('../src/control/offOutputs.ts');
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

/** A page and its server, the reads counted. */
function rig(page = {}) {
  const r = { page: { id: 'p1', stamp: { g: { Strap: 'd0' } }, addsByItself: true, waitsFor: () => 'Publish changes to play it.', ...page }, stored: { g: { Strap: 'd0' } }, reads: 0 };
  r.off = createOffOutputs({ read: async () => ((r.reads += 1), r.stored), wait: never }, () => r.page);
  return r;
}

test('a Take is judged by the page first, and the server is asked before it is refused', async () => {
  const r = rig();
  assert.equal(r.off.ask('Strap'), null, 'the outputs have it: no wait at all');
  assert.equal(rig({ stamp: null }).off.ask('Alert'), null, 'unpublished, or not read yet');
  assert.equal(await r.off.ask('Alert'), ADDING_AGAIN);
  assert.equal(await rig({ addsByItself: false }).off.ask('Alert'), 'Publish changes to play it.');
  assert.equal(await rig({ updating: { line: 'Updating the outputs' } }).off.ask('Alert'), 'Updating the outputs');
  assert.equal(await rig({ updating: { line: null } }).off.ask('Alert'), ADDING_AGAIN);
});

test('what the server said the outputs have is not asked again while the page keeps its stamp', async () => {
  const r = rig();
  r.stored = { g: { Strap: 'd0', Alert: 'd1' } };
  assert.equal(await r.off.ask('Alert'), null);
  assert.equal(r.off.ask('Alert'), null);
  assert.equal(r.off.why('Alert'), null);
  assert.equal(r.reads, 1);
  r.page = { ...r.page, stamp: { g: { Strap: 'd2' } } };
  assert.equal(r.off.why('Alert'), ADDING_AGAIN, 'a newer stamp is the page\'s own word again');
  r.page = { ...r.page, id: 'p2' };
  assert.equal(r.off.why('Alert'), ADDING_AGAIN, 'another production');
});

test('a publish the page hears of while it asks lets the Take go; another production opened meanwhile does not', async () => {
  const r = rig();
  const asked = r.off.ask('Alert');
  r.page = { ...r.page, stamp: { g: { Alert: 'd1' } } };
  assert.equal(await asked, null);
  const moved = rig();
  const late = moved.off.ask('Alert');
  moved.page = { ...moved.page, id: 'p2', stamp: { g: { Alert: 'd1' } } };
  assert.equal(await late, ADDING_AGAIN);
});
