// guards: src/control/layerMeeting.ts
// What the selected graphic's Take meets on its layer, and the words for it (#4552).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layerMeeting, layerMeetingSays } from '../src/control/layerMeeting.ts';

const g = (name, layer, foreign = false) => ({ name, layer, foreign });
const pool = [g('Goal', 14), g('Penalty', 14), g('Player', 14), g('Score', 12), g('Package', 14, true)];
const meet = (graphic, up, scenes = {}) => layerMeeting(pool, graphic, (n) => up.includes(n), (n) => scenes[n] ?? []);
const says = (...args) => { const m = meet(...args); return m && layerMeetingSays(m).text; };

test('nothing is said while nothing else is up on the layer', () => {
  assert.equal(meet('Penalty', []), null);
  assert.equal(meet('Penalty', ['Score']), null);
  assert.equal(meet('Score', ['Goal']), null);
});

test('a graphic that is up itself meets only what its Take would take off', () => {
  assert.equal(meet('Penalty', ['Penalty', 'Goal']), null);
  assert.equal(says('Penalty', ['Penalty', 'Goal', 'Package']), 'Replaces Package');
});

test('NoaCG graphics on one layer stay up together, and the words never claim a replacement or an order', () => {
  assert.equal(says('Penalty', ['Goal']), 'Goal is up on the same layer');
  assert.equal(says('Goal', ['Penalty']), 'Penalty is up on the same layer');
  const two = layerMeetingSays(meet('Penalty', ['Goal', 'Player']));
  assert.equal(two.text, 'Goal and 1 more are up on the same layer');
  assert.equal(two.title, 'Goal and Player are up on the same layer and stay up.');
});

test('an imported package replaces, whichever of the pair it is, and only what really goes off is named', () => {
  assert.equal(says('Package', ['Goal']), 'Replaces Goal');
  const mixed = layerMeetingSays(meet('Penalty', ['Goal', 'Package']));
  assert.equal(mixed.text, 'Replaces Package');
  assert.equal(mixed.title, 'The Take takes Package off. Goal is up on the same layer and stays up.');
});

test('a Take that an OBS scene refuses says so, and claims no replacement', () => {
  const m = meet('Penalty', ['Package'], { Penalty: ['a'], Package: ['b'] });
  assert.deepEqual(layerMeetingSays(m), { text: 'Take is refused while Package is up', title: 'Take is refused while Package is up: not in this OBS scene.' });
});

test('in an OBS scene a graphic meets that scene, outside every scene all that is up, as PREVIEW draws', () => {
  assert.equal(meet('Penalty', ['Goal'], { Penalty: ['a'], Goal: ['b'] }), null);
  assert.equal(meet('Penalty', ['Goal'], { Penalty: ['a'] }), null);
  assert.equal(says('Penalty', ['Goal'], { Goal: ['b'] }), 'Goal is up on the same layer');
  assert.equal(says('Penalty', ['Goal'], { Penalty: ['a', 'b'], Goal: ['b'] }), 'Goal is up on the same layer');
});
