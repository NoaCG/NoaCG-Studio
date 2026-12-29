// guards: src/control/sampleName.ts
//
// Our own sample name asks once before viewers see it (#5073): what counts, and what one press does.

import assert from 'node:assert/strict';
import test from 'node:test';

const { createSampleAsks, outEndsAsk, sampleNameOf, sampleStands } = await import('../src/control/sampleName.ts');
const strap = [{ key: 'f0', sample: 'Alexandra Riva' }, { key: 'f1', sample: 'Chief Correspondent' }];
const none = () => false;
const of = (values, follows = none, fields = strap) => sampleNameOf(fields, (key) => values[key], follows);

test('only the design’s own sample of a person counts, untouched', () => {
  assert.equal(of({}), 'Alexandra Riva');
  assert.equal(of({ f0: ' ALEXANDRA RIVA ' }), 'ALEXANDRA RIVA');
  assert.equal(of({ f0: 'Maija Virta' }), null);
  assert.equal(of({ f0: '' }), null);
  // A guest whose name is another design's sample.
  assert.equal(of({ f0: 'Maya Chen' }), null);
  // The user's own default, a score and a clock.
  assert.equal(of({}, none, [{ key: 'f0', sample: 'Maija Virta' }, { key: 'f1', sample: '0' }, { key: 'f2', sample: 45 }, { key: 'f3', sample: null }]), null);
  // The second name of two.
  assert.equal(of({ f0: 'Maija Virta' }, none, [strap[0], { key: 'f1', sample: 'Marcus Chen' }]), 'Marcus Chen');
});

test('a field that follows a source is the user’s data, whatever it says', () => {
  assert.equal(of({ f0: 'Alexandra Riva' }, (key) => key === 'f0'), null);
});

const cue = (id) => ({ kind: 'take', id, cueIds: [id] });
const named = [{ cueId: 'a', name: 'Alexandra Riva' }];
const ask = { ...cue('a'), show: 's', named };

test('the first press asks, and the same press answers once it could be read', () => {
  const asks = createSampleAsks();
  assert.equal(asks.judge(null, cue('a'), [], 0), 'go');
  assert.equal(asks.judge(null, cue('a'), named, 0), 'ask');
  asks.asking();
  assert.equal(asks.judge(ask, cue('a'), named, 5000), 'wait', 'not drawn yet');
  asks.drew(1000);
  asks.drew(1600);
  assert.equal(asks.judge(ask, cue('a'), named, 900), 'wait', 'made before the question was drawn');
  assert.equal(asks.judge(ask, cue('a'), named, 1699), 'wait');
  assert.equal(asks.judge(ask, { ...cue('a'), kind: 'play' }, named, 1700), 'yes');
});

test('another cue, another list or another name asks anew', () => {
  const asks = createSampleAsks();
  asks.asking();
  asks.drew(0);
  assert.equal(asks.judge(ask, cue('b'), [{ cueId: 'b', name: 'Alexandra Riva' }], 9000), 'ask');
  assert.equal(asks.judge(ask, { kind: 'step', id: 'a', cueIds: ['b'] }, [{ cueId: 'b', name: 'Alexandra Riva' }], 9000), 'ask');
  assert.equal(asks.judge(ask, cue('a'), [{ cueId: 'a', name: 'Marcus Chen' }], 9000), 'ask');
  assert.equal(asks.judge(ask, cue('b'), [], 9000), 'go');
});

test('a yes is remembered for that cue and that name', () => {
  const asks = createSampleAsks();
  assert.equal(asks.unanswered('a', 'Alexandra Riva'), true);
  asks.said(ask);
  assert.equal(asks.unanswered('a', 'alexandra riva'), false);
  assert.equal(asks.unanswered('a', 'Marcus Chen'), true);
  assert.equal(asks.unanswered('b', 'Alexandra Riva'), true);
  assert.equal(asks.unanswered('a', null), false);
});

test('an Out of what it asks about ends the question, and a cue that is gone never stops an Out', () => {
  const folder = { kind: 'folder', id: 'f', cueIds: ['a', 'b'], show: 's', named: [named[0], { cueId: 'b', name: 'Marcus Chen' }] };
  const graphicOf = (id) => (id === 'b' ? 'Strap' : null);
  assert.equal(outEndsAsk(folder, { graphic: 'Bug' }, graphicOf), false);
  assert.equal(outEndsAsk(folder, { graphic: 'Strap' }, graphicOf), true);
  assert.equal(outEndsAsk(folder, { cueId: 'a' }, graphicOf), true);
  assert.equal(outEndsAsk(folder, { folderId: 'f' }, graphicOf), true);
  assert.equal(outEndsAsk(ask, { cueId: 'z', graphic: null, folderId: null }, graphicOf), false);
});

test('a question stands for the names that would still air, the first of them first', () => {
  const two = { ...ask, named: [named[0], { cueId: 'b', name: 'Marcus Chen' }] };
  assert.deepEqual(sampleStands(two, [{ cueId: 'b', name: 'marcus chen' }]), [two.named[1]]);
  assert.deepEqual(sampleStands(two, [{ cueId: 'a', name: 'Maija Virta' }]), []);
});
