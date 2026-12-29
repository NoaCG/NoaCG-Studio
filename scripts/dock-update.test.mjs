// guards: src/control/dockUpdate.ts
//
// UPDATE IN THE LIVE DOCK (docs/work-specs/obs-scene-operations/spec.md AC-12): a half typed name is not
// offered, a goal is never taken back, and the button never means another cue than the one it did.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createDockUpdates, DOCK_UPDATE_NEW_MS, DOCK_UPDATE_SETTLED_MS } = await import('../src/control/dockUpdate.ts');

const cue = (id, fields, more = {}) => ({
  graphic: `G${id}`,
  cueId: id,
  label: `Cue ${id}`,
  fields: Object.entries(fields).map(([key, value]) => ({ key, label: key === 'f1' ? 'Name' : key === 'score' ? 'Score' : key, value })),
  figures: new Set(['score']),
  place: false,
  ...more,
});
function dock() {
  let t = 1_000_000;
  const read = createDockUpdates(() => t);
  return { read, after: (ms) => { t += ms; } };
}

test('saved text is offered once it has stood still, and again only after a new pause', () => {
  const { read, after } = dock();
  assert.equal(read([cue('a', { f1: 'An' })]), null);
  after(DOCK_UPDATE_SETTLED_MS - 1);
  assert.equal(read([cue('a', { f1: 'Anna B' })]), null, 'still being typed');
  after(DOCK_UPDATE_SETTLED_MS);
  assert.equal(read([cue('a', { f1: 'Anna B' })]).can, false, 'the button has only just come');
  after(DOCK_UPDATE_NEW_MS);
  assert.deepEqual(read([cue('a', { f1: 'Anna B' })]), { graphic: 'Ga', cueId: 'a', label: 'Cue a', says: 'Name: Anna B', texts: { f1: 'Anna B' }, can: true, more: 0 });
  assert.equal(read([cue('a', { f1: 'Anna Berg' })]), null);
  assert.equal(read([]), null);
});

test('a figure that a press moves, or a place, is never the dock\'s to send', () => {
  const { read, after } = dock();
  const goal = [cue('a', { score: '0' })];
  const place = [cue('a', {}, { place: true })];
  for (const [waiting, says] of [[goal, 'Score differs. Use the production page.'], [place, 'Place, size or style differs. Use the production page.']]) {
    read(waiting);
    after(DOCK_UPDATE_SETTLED_MS);
    read(waiting);
    after(DOCK_UPDATE_NEW_MS);
    const offer = read(waiting);
    assert.equal(offer.says, says);
    assert.equal(offer.can, false);
  }
});

test('a text beside a goal that differs is offered alone', () => {
  const { read, after } = dock();
  const waiting = [cue('a', { f1: 'Anna', score: '0' })];
  read(waiting);
  after(DOCK_UPDATE_SETTLED_MS);
  read(waiting);
  after(DOCK_UPDATE_NEW_MS);
  const { says, texts, can } = read(waiting);
  assert.deepEqual({ says, texts, can }, { says: 'Name: Anna', texts: { f1: 'Anna' }, can: true });
});

test('the place keeps its cue while others come, and the next one waits before it can be pressed', () => {
  const { read, after } = dock();
  const a = cue('a', { f1: 'Anna' });
  const b = cue('b', { f1: 'Bo', f2: 'Reporter' });
  read([b]);
  after(DOCK_UPDATE_SETTLED_MS);
  read([a, b]);
  after(DOCK_UPDATE_SETTLED_MS);
  let offer = read([a, b]);
  assert.deepEqual([offer.cueId, offer.says, offer.can, offer.more], ['b', '2 texts changed', true, 1]);
  // Sent: the second click of a double click must not send the next one.
  offer = read([a]);
  assert.deepEqual([offer.cueId, offer.can], ['a', false]);
  after(DOCK_UPDATE_NEW_MS);
  assert.equal(read([a]).can, true);
});

test('a cue the dock cannot send never hides one that it can', () => {
  const { read, after } = dock();
  const moved = cue('a', {}, { place: true });
  const goal = cue('b', { score: '0' });
  read([moved, goal]);
  after(DOCK_UPDATE_SETTLED_MS);
  assert.equal(read([moved, goal]).cueId, 'a');
  const name = cue('c', { f1: 'Anna' });
  read([moved, goal, name]);
  after(DOCK_UPDATE_SETTLED_MS);
  assert.deepEqual([read([moved, goal, name]).cueId, read([moved, goal, name]).can], ['c', false], 'it has only just come');
  after(DOCK_UPDATE_NEW_MS);
  const offer = read([moved, goal, name]);
  assert.deepEqual([offer.cueId, offer.can, offer.more], ['c', true, 2]);
});

test('its words: an emptied text, a list and a long text', () => {
  const says = (value) => {
    const { read, after } = dock();
    read([cue('a', { f1: value })]);
    after(DOCK_UPDATE_SETTLED_MS);
    return read([cue('a', { f1: value })]).says;
  };
  assert.equal(says(''), 'Name: empty');
  assert.equal(says('One\nTwo'), 'Name changed');
  assert.equal(says('x'.repeat(41)), 'Name changed');
});
