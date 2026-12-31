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

test('buttons of several pages make cues in the order they were chosen', () => {
  let pick = pickRead(pickRead(NO_PICK, pageOf(1, 'Cameras', 'Wide', 'Close', '')), pageOf(2, 'Light', 'Red wash'));
  for (const key of ['2/0/0', '1/0/1', '1/0/2', '1/0/0', '1/0/0', '3/0/0']) pick = pickToggle(pick, key);
  assert.deepEqual(pickCues(pick, A).map(({ label, control: { page, column, name, pageName, address } }) => [label, page, column, name, pageName, address]), [
    ['Red wash', 2, 0, 'Red wash', 'Light', A],
    ['Close', 1, 1, 'Close', 'Cameras', A],
    ['Button 1/0/2', 1, 2, '', 'Cameras', A],
  ]);
  assert.ok(pickCues(pick, A).every(({ control }) => !('anyName' in control)), 'their names are checked');
});

test('one whose words change while it is in view is checked by its place; one that goes is let go of', () => {
  let pick = pickToggle(pickToggle(pickRead(NO_PICK, pageOf(1, 'Clock', '00:12', 'Start')), '1/0/0'), '1/0/1');
  assert.deepEqual(pickChanging(pick), []);
  pick = pickRead(pick, pageOf(1, 'Clock', '00:13', 'Start'));
  pick = pickRead(pick, pageOf(1, 'Clock', '00:13', 'Start'));
  assert.deepEqual(pickChanging(pick), ['00:13']);
  assert.deepEqual(pickCues(pick, A).map(({ control }) => [control.name, control.anyName ?? false]), [['00:13', true], ['Start', false]]);
  pick = pickRead(pick, pageOf(1, 'Clocks', '00:14', null));
  assert.deepEqual(pickCues(pick, A).map(({ control }) => [control.name, control.pageName]), [['00:14', 'Clocks']]);
});

test('a button says what is wrong, else what Companion has on it where that is another name', () => {
  const cue = (over = {}, label = 'Wide shot') => ({ label, source: 'control', control: { v: 1, kind: 'companion', address: A, page: 1, row: 0, column: 0, name: 'Wide', pageName: 'Cameras', ...over } });
  const looks = (text, fault) => ({ [A]: { found: { buttons: text === null ? [] : [{ page: 1, row: 0, column: 0, text, ...(fault ? { fault } : {}) }], pages: [{ page: 1, name: 'Cameras' }] }, asked: [{ page: 1, row: 0, column: 0 }] } });
  assert.deepEqual(deviceSays(cue(), {}, null), {}, 'nobody has looked yet');
  assert.deepEqual(deviceSays(cue(), looks('Wide'), null), { shows: 'Wide' });
  assert.deepEqual(deviceSays(cue({}, 'Wide'), looks('Wide'), null), {});
  assert.deepEqual(deviceSays(cue({ anyName: true }), looks('00:12'), null), { shows: '00:12' });
  const word = (l) => deviceSays(cue(), l, null).warns?.word;
  assert.deepEqual([word(looks('Tight')), word(looks(null)), word(looks('Wide', true)), word({ [A]: { detail: 'It does not answer.' } })], ['Renamed', 'No button', 'Device fault', 'No Companion']);
  const scene = { label: 'Guests', source: 'control', control: { v: 1, kind: 'obs-scene', scene: 'Guests', transition: '' } };
  assert.deepEqual(deviceSays(scene, {}, { detail: 'OBS is closed.' }), { warns: { word: 'No OBS', title: 'OBS is closed.' } });
});
