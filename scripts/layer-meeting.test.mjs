// guards: src/control/layerMeeting.ts
// What the selected graphic's Take meets on its layer, and the words for it (#4552).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layerPeers } from '../src/control/ografOutcome.ts';
import { layerMeeting, layerMeetingSays } from '../src/control/layerMeeting.ts';

const g = (name, layer, foreign = false) => ({ name, layer, foreign });
const pool = [g('Goal', 14), g('Penalty', 14), g('Player', 14), g('Score', 12), g('Package', 14, true)];
const meet = (graphic, up, scenes = {}) => layerMeeting(pool, graphic, layerPeers(pool, graphic, [(n) => scenes[n] ?? []]), (n) => up.includes(n), (n) => scenes[n] ?? []);
const says = (...args) => { const m = meet(...args); return m && layerMeetingSays(m).text; };

test('nothing is said while nothing else is up on the layer', () => {
  assert.equal(meet('Penalty', []), null);
  assert.equal(meet('Penalty', ['Score']), null);
  assert.equal(meet('Score', ['Goal']), null);
});

test('a graphic that is up itself meets only what its Take would take off', () => {
  assert.equal(meet('Penalty', ['Penalty']), null);
  assert.equal(says('Penalty', ['Penalty', 'Goal']), 'Replaces Goal');
  assert.equal(meet('Penalty', ['Penalty', 'Goal'], { Penalty: ['a'], Goal: ['a', 'b'] }), null);
});

test('a Take replaces what is up on its layer, NoaCG graphics and packages alike, and names it', () => {
  assert.equal(says('Penalty', ['Goal']), 'Replaces Goal');
  assert.equal(says('Package', ['Goal']), 'Replaces Goal');
  const two = layerMeetingSays(meet('Penalty', ['Goal', 'Player']));
  assert.deepEqual(two, { text: 'Replaces Goal and 1 more', title: 'The Take takes Goal and Player off.' });
});

test('a graphic that also belongs to another OBS scene stays up, and the words never claim a replacement or an order', () => {
  const scenes = { Penalty: ['a'], Goal: ['a', 'b'], Player: ['a'] };
  assert.deepEqual(layerMeetingSays(meet('Penalty', ['Goal'], scenes)), { text: 'Goal is up on the same layer', title: 'Goal is up on the same layer and stays up.' });
  const mixed = layerMeetingSays(meet('Penalty', ['Goal', 'Player'], scenes));
  assert.deepEqual(mixed, { text: 'Replaces Player', title: 'The Take takes Player off. Goal is up on the same layer and stays up.' });
});

test('a Take that an OBS scene refuses says so, and claims no replacement', () => {
  const m = meet('Penalty', ['Package'], { Penalty: ['a'], Package: ['b'] });
  assert.deepEqual(layerMeetingSays(m), { text: 'Take is refused while Package is up', title: 'Take is refused while Package is up: not in this OBS scene.' });
});

test('in an OBS scene a graphic meets that scene, outside every scene all that is up, as PREVIEW draws', () => {
  assert.equal(meet('Penalty', ['Goal'], { Penalty: ['a'], Goal: ['b'] }), null);
  assert.equal(meet('Penalty', ['Goal'], { Penalty: ['a'] }), null);
  assert.equal(says('Penalty', ['Goal'], { Goal: ['b'] }), 'Goal is up on the same layer');
  assert.equal(says('Penalty', ['Goal'], { Penalty: ['a', 'b'], Goal: ['b'] }), 'Replaces Goal');
});
