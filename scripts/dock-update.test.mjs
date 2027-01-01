// guards: src/control/dockUpdate.ts
//
// UPDATE IN THE LIVE DOCK (docs/work-specs/obs-scene-operations/spec.md AC-12): a half typed name is not
// offered, a goal is never taken back, and the button never means another cue than the one it did.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createDockUpdates, noOfferWords, DOCK_UPDATE_NEW_MS, DOCK_UPDATE_SETTLED_MS } = await import('../src/control/dockUpdate.ts');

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

test('when air is known again, a text waits its pause anew: the dock\'s copy may be older than what aired', () => {
  const { read, after } = dock();
  const waiting = [cue('a', { f1: 'Anna' })];
  read(waiting, false);
  after(DOCK_UPDATE_SETTLED_MS);
  read(waiting, false);
  after(DOCK_UPDATE_NEW_MS);
  assert.equal(read(waiting, false).can, true);
  assert.equal(read(waiting, true), null);
  after(DOCK_UPDATE_SETTLED_MS);
  assert.ok(read(waiting, true));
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

test('a goal beside a waiting text changes nothing about its offer', () => {
  const { read, after } = dock();
  const waits = (score, name = 'Anna') => [cue('a', { f1: name, ...(score === null ? {} : { score }) })];
  // A stale figure moves every second from the start: the text is offered after its three seconds.
  for (let s = 0; s < DOCK_UPDATE_SETTLED_MS / 1000; s++) {
    assert.equal(read(waits(String(s))), null);
    after(1_000);
  }
  read(waits('7'));
  after(DOCK_UPDATE_NEW_MS);
  const offer = read(waits('8'));
  assert.deepEqual([offer.says, offer.can, offer.texts], ['Name: Anna', true, { f1: 'Anna' }]);
  // The goal makes the saved figure agree with air, a late save makes it differ, and it agrees again; a
  // figure of another cue goes the same way.
  assert.deepEqual(read(waits(null)), offer);
  assert.deepEqual(read(waits('1')), offer);
  assert.deepEqual(read(waits(null)), offer);
  assert.deepEqual(read([...waits(null), cue('b', { score: '2' })]), offer);
  // The save that brings the figure brings another name: that name waits as any other.
  assert.equal(read(waits('2', 'Anna B')), null);
});

test('a figure on its own is named once it has stood still', () => {
  const { read, after } = dock();
  read([cue('a', { score: '0' })]);
  after(DOCK_UPDATE_SETTLED_MS - 1_000);
  read([cue('a', { score: '1' })]);
  after(DOCK_UPDATE_SETTLED_MS - 1_000);
  assert.equal(read([cue('a', { score: '1' })]), null);
  after(1_000);
  assert.equal(read([cue('a', { score: '1' })]).says, 'Score differs. Use the production page.');
});

test('a figure that waited long gives a new text beside it no head start, nor takes over from a sent one', () => {
  const { read, after } = dock();
  read([cue('a', { score: '0' })]);
  after(10_000);
  assert.equal(read([cue('a', { score: '0' })]).says, 'Score differs. Use the production page.');
  assert.equal(read([cue('a', { f1: 'An', score: '0' })]), null);
  after(DOCK_UPDATE_SETTLED_MS);
  assert.equal(read([cue('a', { f1: 'An', score: '0' })]).says, 'Name: An');
  assert.equal(read([cue('a', { score: '0' })]), null, 'sent: the figure stands its own three seconds first');
});

test('while another place is asked for a goal leaves the line, and the text waits anew once it is not', () => {
  const { read, after } = dock();
  const placed = (fields) => [cue('a', fields, { place: true })];
  read(placed({ f1: 'Anna', score: '0' }));
  after(DOCK_UPDATE_SETTLED_MS);
  const says = 'Place, size or style differs. Use the production page.';
  assert.equal(read(placed({ f1: 'Anna', score: '0' })).says, says);
  assert.equal(read(placed({ f1: 'Anna' })).says, says);
  assert.equal(read([cue('a', { f1: 'Anna' })]), null);
  read(placed({ score: '0' }));
  after(DOCK_UPDATE_SETTLED_MS);
  read(placed({ score: '0' }));
  assert.equal(read(placed({ score: '1' })).says, says);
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

test('a text waits again after a time in which air was not known', () => {
  const { read, after } = dock();
  const a = [cue('a', { f1: 'Anna' })];
  read(a);
  after(DOCK_UPDATE_SETTLED_MS);
  assert.equal(read(a).cueId, 'a');
  read([]);
  assert.equal(read(a), null);
  after(DOCK_UPDATE_SETTLED_MS - 1);
  assert.equal(read(a), null);
});

test('with nothing to offer it says why, and a goal is no changed text', () => {
  assert.equal(noOfferWords(null, 'checking what is on air'), 'Checking what is on air');
  assert.equal(noOfferWords(null, 'cannot see what is on air'), 'Cannot see what is on air');
  assert.equal(noOfferWords(null, null), 'Cannot see what is on air', 'read once, and lost since');
  assert.equal(noOfferWords([]), 'No changed text to send');
  assert.equal(noOfferWords([cue('a', { score: '0' })]), 'No changed text to send');
  assert.equal(noOfferWords([cue('a', {}, { place: true })]), 'No changed text to send');
  assert.equal(noOfferWords([cue('a', { score: '0' }), cue('b', { f1: 'An' })]), 'A changed text waits');
});

test('a name of another row, with its figures waiting too, is not offered', () => {
  const { read, after } = dock();
  const a = [cue('a', { f1: 'South', score: '90' }, { row: true })];
  read(a);
  after(DOCK_UPDATE_SETTLED_MS + DOCK_UPDATE_NEW_MS);
  read(a);
  after(DOCK_UPDATE_NEW_MS);
  const { says, can, texts } = read(a);
  assert.deepEqual([says, can, texts], ['Another row is chosen. Use Update all on the dashboard.', false, {}]);
});
