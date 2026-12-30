// guards: src/export/controllerCards.ts, src/control/liveCard.ts
//
// THE EXPORTED CONTROLLER'S LIVE CARDS (#4685), as the export works them out: which cues a card plays, which
// one its figures are of, and that every control and figure of the graphic is on it once. The same over every
// catalog graphic is scripts/live-controls-catalog.test.mjs; the page's presses are e2e/exported-live-card.spec.ts.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { controllerCard } = await import('../src/export/controllerCards.ts');
const { arrangeControls } = await import('../src/control/controlModel.ts');

const field = (key, label, kind = 'text') => ({ key, label, kind, defaultValue: '' });
const FIELDS = [field('f0', 'Short name 1'), field('f1', 'Score 1', 'number'), field('f2', 'Short name 2'), field('f3', 'Score 2', 'number')];
const BUTTONS = [
  { event: 'goal1', label: 'Goal 1', labelTemplate: 'Goal {f0|1}', section: 'Goals', adjust: { f1: 1 } },
  { event: 'goal2', label: 'Goal 2', labelTemplate: 'Goal {f2|2}', section: 'Goals', adjust: { f3: 1 } },
  { event: 'start', label: 'Start clock', section: 'Clock' },
  { event: 'reset', label: 'Reset clock', section: 'Clock' },
];
const cue = (id, label, more = {}) => ({ id, sourceId: 'g1', label, values: {}, ...more });
const pin = (...ids) => ids.map((id) => ({ kind: 'cue', id }));
const card = (cues, airs, pins, over = {}) =>
  controllerCard({ name: 'Board', buttons: BUTTONS, fields: FIELDS, arranged: arrangeControls(over.buttons ?? BUTTONS, over.arrange), ...over }, cues, new Set(airs), pins);
const events = (c) => [...c.lifted, ...c.sections.flatMap((s) => s.controls), ...c.teams.flatMap((t) => t.sections.flatMap((s) => s.controls)), ...c.more].map((b) => b.event);

test('a card plays its pinned cues in pin order, else its only cue, and says their names where there are several', () => {
  const [a, b, c] = [cue('a', 'First half'), cue('b', 'Second half'), cue('c', 'Overtime')];
  assert.deepEqual(card([a, b, c], ['a', 'b', 'c'], pin('c', 'a')).plays, [{ cue: 'c', name: 'Overtime' }, { cue: 'a', name: 'First half' }]);
  const only = card([cue('a', 'Board')], ['a'], []);
  assert.deepEqual([only.plays, only.meant, only.namesCue, only.shape], [[{ cue: 'a', name: null }], 'a', false, 'band']);
  const none = card([a, b], ['a', 'b'], []);
  assert.deepEqual([none.plays, none.meant, none.noPlay], [[], null, undefined], 'which cue is meant is chosen in the rundown');
  assert.deepEqual([card([], [], []).plays, card([], [], []).noPlay], [[], undefined]);
});

test('a pinned cue the page cannot air never becomes a Play of another cue', () => {
  const [a, live] = [cue('a', 'Prepared'), cue('live', 'Live candidate', { selection: { v: 1 } })];
  const alone = card([a, live], ['a'], pin('live'));
  assert.deepEqual([alone.plays, alone.meant, alone.noPlay], [[], null, true]);
  const both = card([a, live], ['a'], pin('live', 'a'));
  assert.deepEqual([both.plays, both.meant, both.noPlay], [[{ cue: 'a', name: 'Prepared' }], null, undefined], 'two are meant, so no figures are shown as the one');
  assert.deepEqual(card([live], [], []).noPlay, true);
});

test('every control and figure is on the card once, lifted and hidden ones too, and one with nothing has none', () => {
  const one = card([cue('a', 'Board')], ['a'], []);
  assert.deepEqual(events(one).sort(), ['goal1', 'goal2', 'reset', 'start']);
  assert.deepEqual(one.teams.map((t) => [t.nameField, t.numbers.map((n) => n.key), t.sections.flatMap((s) => s.controls.map((c) => [c.words, !!c.raises, !!c.named]))]), [['f0', ['f1'], [['Goal', true, true]]], ['f2', ['f3'], [['Goal', true, true]]]]);
  const arranged = card([cue('a', 'Board')], ['a'], [], { arrange: { start: { pinned: true, name: 'GO' }, reset: { hidden: true } } });
  assert.deepEqual([arranged.lifted.map((c) => c.words), arranged.more.map((c) => c.words)], [['GO'], ['Reset clock']]);
  assert.deepEqual(events(arranged).sort(), ['goal1', 'goal2', 'reset', 'start']);
  assert.equal(card([cue('a', 'Board')], ['a'], pin('a'), { buttons: [], fields: [field('f0', 'Name')] }), null);
});
