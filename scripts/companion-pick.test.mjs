// guards: src/control/companionPick.ts, src/control/deviceSays.ts
//
// BUTTONS OF COMPANION FOR A PAGE (docs/work-specs/dashboard-pages/companion-rules.md): what is picked while Companion goes on
// changing, and what a device's button says under its name.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { NO_PICK, pickChanging, pickCues, pickRead, pickToggle } = await import('../src/control/companionPick.ts');
const { deviceSays } = await import('../src/control/deviceSays.ts');

const pageOf = (page, name, ...texts) => ({ page, name, last: false, rows: 4, columns: 8, pictures: 'setting', buttons: texts.flatMap((text, column) => (text === null ? [] : [{ page, row: 0, column, text }])) });
const A = '127.0.0.1:8000';

const read = (pick, page, again = true) => pickRead(pick, page, again);
const controls = (pick) => pickCues(pick, A).map(({ control }) => [control.name, control.pageName, control.anyName ?? false]);

test('buttons of several pages make cues in the order they were chosen', () => {
  let pick = read(read(NO_PICK, pageOf(1, 'Cameras', 'Wide', 'Close', '')), pageOf(2, 'Light', 'Red wash'));
  for (const key of ['2/0/0', '1/0/1', '1/0/2', '1/0/0', '1/0/0', '3/0/0']) pick = pickToggle(pick, key);
  assert.deepEqual(pickCues(pick, A).map(({ label, control: { page, column, name, pageName, address } }) => [label, page, column, name, pageName, address]), [
    ['Red wash', 2, 0, 'Red wash', 'Light', A],
    ['Close', 1, 1, 'Close', 'Cameras', A],
    ['Button 1/0/2', 1, 2, '', 'Cameras', A],
  ]);
  assert.ok(pickCues(pick, A).every(({ control }) => !('anyName' in control)), 'their names are checked');
});

test('one whose words go on changing while it is in view is checked by its place', () => {
  const clock = (text) => pageOf(1, 'Clock', text, 'Start');
  let pick = pickToggle(pickToggle(read(NO_PICK, clock('00:12'), false), '1/0/0'), '1/0/1');
  pick = read(pick, clock('00:13'));
  assert.deepEqual(pickChanging(pick), [], 'once may be somebody naming it');
  pick = read(read(pick, clock('00:13')), clock('00:14'));
  assert.deepEqual(pickChanging(pick), ['00:12 (now 00:14)']);
  assert.deepEqual(pickChanging(read(pick, clock('00:14'), false)), ['00:12 (now 00:14)'], 'after a turn of the page too');
  assert.deepEqual(controls(pick), [['00:12', 'Clock', true], ['Start', 'Clock', false]]);
});

test('a name that was put right, once or between two visits, stays checked', () => {
  const wide = (text) => pageOf(1, 'Cameras', text);
  let pick = read(NO_PICK, wide('Wdie'), false);
  for (const text of ['Wied', 'Wide', 'Wide 1']) pick = read(pick, wide(text), false);
  assert.deepEqual(controls(pickToggle(pick, '1/0/0')), [['Wide 1', 'Cameras', false]]);
  pick = read(read(NO_PICK, wide('Wdie'), false), wide('Wied'));
  pick = read(read(pick, wide('Wied'), false), wide('Wide'));
  assert.deepEqual(controls(pickToggle(pick, '1/0/0')), [['Wide', 'Cameras', false]], 'once in each of two visits');
});

test('what was chosen never becomes another button', () => {
  const pick = pickToggle(read(NO_PICK, pageOf(2, 'Light', 'Red wash', 'Blue'), false), '2/0/0');
  assert.deepEqual(controls(read(pick, pageOf(2, 'Light', 'Blue', 'Red wash'))), [['Red wash', 'Light', false]], 'swapped: its press is refused');
  assert.deepEqual(controls(read(pick, pageOf(2, 'Audio', 'Mute'))), [], 'another page stands there');
  assert.deepEqual(controls(read(pick, pageOf(2, 'Light', null, 'Blue'))), [], 'gone');
});

test('a button says what is wrong, else what Companion has on it where that is another name', () => {
  const cue = (over = {}, label = 'Wide shot') => ({ label, source: 'control', control: { v: 1, kind: 'companion', address: A, page: 1, row: 0, column: 0, name: 'Wide', pageName: 'Cameras', ...over } });
  const looks = (text, fault) => ({ [A]: { found: { buttons: text === null ? [] : [{ page: 1, row: 0, column: 0, text, ...(fault ? { fault } : {}) }], pages: [{ page: 1, name: 'Cameras' }] }, asked: [{ page: 1, row: 0, column: 0 }] } });
  assert.deepEqual(deviceSays(cue(), {}, null), {}, 'nobody has looked yet');
  assert.deepEqual(deviceSays(cue(), looks('Wide'), null), { shows: 'Wide' });
  assert.deepEqual(deviceSays(cue({}, 'Wide'), looks('Wide'), null), {});
  assert.deepEqual(deviceSays(cue({ anyName: true }), looks('00:12'), null), { shows: '00:12', alters: true });
  const word = (l) => deviceSays(cue(), l, null).warns?.word;
  assert.deepEqual([word(looks('Tight')), word(looks(null)), word(looks('Wide', true)), word({ [A]: { detail: 'It does not answer.' } })], ['Renamed', 'No button', 'Device fault', 'No Companion']);
  const scene = { label: 'Guests', source: 'control', control: { v: 1, kind: 'obs-scene', scene: 'Guests', transition: '' } };
  assert.deepEqual(deviceSays(scene, {}, { detail: 'OBS is closed.' }), { warns: { word: 'No OBS', title: 'OBS is closed.' } });
});
