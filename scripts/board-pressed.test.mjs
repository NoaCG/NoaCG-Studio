// guards: src/control/boardPressed.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { boardPressed } = await import('../src/control/boardPressed.ts');
const { turnedNote } = await import('../src/control/takeTurned.ts');

const at = (...presses) => {
  let now = 0;
  const b = boardPressed(() => now);
  for (const [when, target, sent] of presses) { now = when; b.pressed(target, sent); }
  return b;
};

test('preview-rules.md P8: to PREVIEW, what is up is not taken off at once, and what is off is taken at once', () => {
  const b = at([1000, 'anna', false]);
  assert.ok(b.held('anna', 1200, true));
  assert.ok(!b.held('anna', 1200, false), 'a cue and TAKE as fast as they can follow');
  assert.ok(!b.held('anna', 1700, true), 'after that it is the toggle');
  assert.ok(!b.held('score', 1200, true));
});

test('preview-rules.md P8: sent straight to air, TAKE of the same cue waits also before it is drawn', () => {
  const b = at([1000, 'anna', true]);
  assert.ok(b.held('anna', 1100, false));
  assert.ok(b.held('anna', 1100, true));
  // To PREVIEW in between: still sent a moment ago.
  assert.ok(at([1000, 'anna', true], [1100, 'anna', false]).held('anna', 1200, false));
});

test('preview-rules.md P8: another button pressed in between ends no wait', () => {
  for (const sent of [true, false]) assert.ok(at([1000, 'anna', sent], [1200, 'score', true]).held('anna', 1400, true));
});

test('preview-rules.md P8: the note', () => {
  assert.match(turnedNote('Anna', 'pressed'), /^Anna had just been pressed on the dashboard, so this press did nothing/);
});
