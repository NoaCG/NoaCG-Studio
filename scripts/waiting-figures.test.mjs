// The figures that wait for Update (src/control/waitingFigures.ts; docs/work-specs/dashboard-pages/waiting-rules.md).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWaitingFigures } from '../src/control/waitingFigures.ts';

const home = (figure) => ({ graphic: 'Score', cueId: 'c1', key: 'home', figure });
const counted = (...figures) => {
  const w = createWaitingFigures();
  for (const figure of figures) w.put(home(figure), { from: '3', after: 0 });
  return w;
};

test('a second press keeps the figure on air that the first one counted from', () => {
  const w = counted('4', '5').of('c1', 'home');
  assert.deepEqual([w.figure, [...w.from]], ['5', ['3']]);
});

test('a press that the cue did not take is taken back to the one before', () => {
  const w = counted('4');
  w.put(home('5'), { from: '3', after: 0 })();
  assert.equal(w.of('c1', 'home').figure, '4');
  const none = createWaitingFigures();
  none.put(home('4'), { from: '3', after: 0 })();
  assert.deepEqual(none.inCue('c1'), []);
});

test('Undo of one press leaves the press before it waiting, and of them all nothing, and neither is said', () => {
  const w = counted('4', '5');
  assert.deepEqual(w.read('c1', { home: '4' }, () => '3'), []);
  assert.equal(w.of('c1', 'home').figure, '4');
  assert.deepEqual(w.read('c1', { home: '3' }, () => '3'), []);
  assert.deepEqual(w.inCue('c1'), []);
});

test('a step that is on air by then is a straight press that got there, no Undo', () => {
  assert.deepEqual(counted('4', '5').read('c1', { home: '4' }, () => '4').map(({ now }) => now), ['4']);
});

test('a figure that something else put in the cue replaces the one that waited, and is told once', () => {
  const w = counted('4', '5');
  assert.deepEqual(w.read('c1', { home: '9' }, () => '3').map(({ was, now }) => [was.figure, now]), [['5', '9']]);
  assert.deepEqual(w.read('c1', { home: '9' }, () => '3'), []);
  assert.deepEqual(counted('4').read('c2', { home: '9' }, () => '3'), [], 'another cue says nothing of this one');
});

test('an Update with no answer keeps it unsure, its figure may be on air, and hearing that Update ends it', () => {
  const w = counted('4');
  w.unsure('c1', { home: '4' }, 7);
  assert.deepEqual([w.of('c1', 'home').unsure, [...w.of('c1', 'home').from]], [7, ['3', '4']]);
  w.heard(6);
  assert.equal(w.inCue('c1').length, 1);
  w.heard(7);
  assert.equal(w.inCue('c1').length, 0);
  const left = counted('4');
  left.unsure('c1', { name: 'Ann' }, 7);
  assert.equal(left.of('c1', 'home').unsure, undefined, 'an Update that left the figure out says nothing of it');
});
