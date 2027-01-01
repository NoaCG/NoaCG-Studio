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

test('preview-rules.md V5: after a press that did not go to PREVIEW one Take is stopped, with the second of its double tap', () => {
  let now = 0;
  const b = boardPressed(() => now);
  assert.ok(!b.afterMiss('ben', 0));
  b.missed('ben');
  now = 60_000;
  assert.ok(b.afterMiss('ben', 60_000), 'however long after');
  assert.ok(b.afterMiss('ben', 60_300), 'a double tap');
  assert.ok(!b.afterMiss('ben', 60_800), 'pressed again');
  b.missed('ben');
  b.pressed('score', true);
  assert.ok(b.afterMiss('ben', 61_000), 'another button went straight to air: the same is on PREVIEW');
  b.pressed('ben', false);
  assert.ok(!b.afterMiss('ben', 61_000), 'it was put there by a press');
  b.missed('ben');
  assert.ok(!b.afterMiss('anna', 62_000), 'the rundown put something else there');
  assert.ok(!b.afterMiss('ben', 62_000));
});

test('preview-rules.md P8: the note', () => {
  assert.match(turnedNote('Anna', 'pressed'), /^Anna had just been pressed on the dashboard, so this press did nothing/);
  assert.match(turnedNote('Ben', 'missed'), /did not go to Preview, so this one did nothing. Press again if you mean Ben/);
});
